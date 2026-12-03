import type { QueryInterface } from 'sequelize';

export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
    const [schemas] = await qi.sequelize.query('SELECT current_schema() AS name', { transaction });
    const schema = '"' + String((schemas[0] as { name: string }).name).replace(/"/g, '""') + '"';
    await qi.sequelize.query([
      'CREATE TABLE task_automation_items (',
      'id BIGSERIAL PRIMARY KEY, rule_id VARCHAR(64) NOT NULL, kind VARCHAR(32) NOT NULL,',
      'subject_key VARCHAR(160) NOT NULL, booking_id BIGINT REFERENCES bookings(id) ON DELETE SET NULL,',
      'subject_user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,',
      'title VARCHAR(700) NOT NULL, task_date DATE NOT NULL, product_id INTEGER REFERENCES products(id) ON DELETE SET NULL,',
      'template_id INTEGER REFERENCES am_task_templates(id) ON DELETE SET NULL,',
      "status VARCHAR(16) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','waived')),",
      'owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL, shift_assignment_id INTEGER REFERENCES shift_assignments(id) ON DELETE SET NULL,',
      "meta JSONB NOT NULL DEFAULT '{}'::jsonb,",
      'completed_at TIMESTAMPTZ, completed_by INTEGER REFERENCES users(id) ON DELETE SET NULL,',
      'created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),',
      'UNIQUE(rule_id,subject_key));',
      'CREATE INDEX task_automation_items_date ON task_automation_items(task_date, status);',
      'CREATE INDEX task_automation_items_booking ON task_automation_items(booking_id);',
      'CREATE TABLE task_automation_queue (kind VARCHAR(20) NOT NULL, entity_id BIGINT NOT NULL,',
      'revision BIGINT NOT NULL DEFAULT 1, attempts INTEGER NOT NULL DEFAULT 0, error TEXT,',
      'updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(), PRIMARY KEY(kind,entity_id));',
      'CREATE TABLE task_automation_state (id INTEGER PRIMARY KEY CHECK(id=1), rules_hash TEXT);',
      'INSERT INTO task_automation_state(id) VALUES(1);',
      'CREATE TABLE task_automation_approvals(id BIGSERIAL PRIMARY KEY,user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,',
      "approved_at TIMESTAMPTZ NOT NULL,arrival_date DATE,staff_type VARCHAR(64),source VARCHAR(32) NOT NULL DEFAULT 'approval_event',UNIQUE(user_id,approved_at));",
      "INSERT INTO task_automation_approvals(user_id,approved_at,arrival_date,staff_type,source) SELECT u.id,u.approved_at,u.arrival_date,p.staff_type::text,'current_user_snapshot' FROM users u LEFT JOIN staff_profiles p ON p.user_id=u.id WHERE u.approved=true AND u.approved_at IS NOT NULL;",
    ].join('\n'), { transaction });
    await qi.sequelize.query([
      'CREATE FUNCTION queue_task_automation() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,' + schema + ',pg_temp AS $$',
      'DECLARE source JSONB; subject_id BIGINT; fresh_fields JSONB; old_fields JSONB;',
      "BEGIN source := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;",
      "IF TG_OP='UPDATE' AND TG_NARGS>2 THEN",
      "SELECT jsonb_object_agg(k,source->k) INTO fresh_fields FROM unnest(string_to_array(TG_ARGV[2],',')) k;",
      "SELECT jsonb_object_agg(k,to_jsonb(OLD)->k) INTO old_fields FROM unnest(string_to_array(TG_ARGV[2],',')) k;",
      'IF fresh_fields IS NOT DISTINCT FROM old_fields THEN RETURN NEW; END IF; END IF;',
      "subject_id := CASE WHEN TG_ARGV[0] IN ('schedule','templates') THEN 0 ELSE (source ->> TG_ARGV[1])::bigint END;",
      'INSERT INTO task_automation_queue(kind,entity_id) VALUES(TG_ARGV[0],subject_id)',
      'ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1, attempts=0, error=NULL, updated_at=NOW();',
      "IF TG_TABLE_NAME='users' THEN INSERT INTO task_automation_queue(kind,entity_id) VALUES('schedule',0) ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,attempts=0,error=NULL; END IF;",
      "IF TG_TABLE_NAME='users' AND TG_OP<>'DELETE' AND COALESCE((source->>'approved')::boolean,false) AND (TG_OP='INSERT' OR NOT COALESCE((to_jsonb(OLD)->>'approved')::boolean,false)) THEN",
      "INSERT INTO task_automation_approvals(user_id,approved_at,arrival_date,staff_type) VALUES(subject_id,COALESCE((source->>'approved_at')::timestamptz,clock_timestamp()),(source->>'arrival_date')::date,(SELECT staff_type::text FROM staff_profiles WHERE user_id=subject_id)) ON CONFLICT(user_id,approved_at) DO NOTHING; END IF;",
      "IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END $$;",
      "CREATE TRIGGER task_automation_booking AFTER INSERT OR UPDATE OR DELETE ON bookings FOR EACH ROW EXECUTE FUNCTION queue_task_automation('booking','id','platform,product_id,experience_date,status,attendance_status,attended_total,guest_phone');",
      "CREATE TRIGGER task_automation_user AFTER INSERT OR UPDATE OR DELETE ON users FOR EACH ROW EXECUTE FUNCTION queue_task_automation('staff','id','approved,approved_at,arrival_date,status,firstName,lastName');",
      "CREATE TRIGGER task_automation_staff AFTER INSERT OR UPDATE OR DELETE ON staff_profiles FOR EACH ROW EXECUTE FUNCTION queue_task_automation('staff','user_id','staff_type,active');",
      "CREATE TRIGGER task_automation_schedule AFTER INSERT OR UPDATE OR DELETE ON shift_assignments FOR EACH ROW EXECUTE FUNCTION queue_task_automation('schedule','id','user_id,shift_instance_id,shift_role_id,role_in_shift');",
      "CREATE TRIGGER task_automation_instances AFTER UPDATE OR DELETE ON shift_instances FOR EACH ROW EXECUTE FUNCTION queue_task_automation('schedule','id','date,shift_template_id,schedule_week_id');",
      "CREATE TRIGGER task_automation_role AFTER UPDATE ON shift_roles FOR EACH ROW EXECUTE FUNCTION queue_task_automation('schedule','id','slug');",
      "CREATE TRIGGER task_automation_week AFTER UPDATE ON schedule_weeks FOR EACH ROW EXECUTE FUNCTION queue_task_automation('schedule','id','state');",
      "CREATE TRIGGER task_automation_templates AFTER UPDATE OR DELETE ON am_task_templates FOR EACH ROW EXECUTE FUNCTION queue_task_automation('templates','id','name,description,is_active,schedule_config');",
      'REVOKE ALL ON FUNCTION queue_task_automation() FROM PUBLIC;',
      'CREATE FUNCTION queue_task_automation_report() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,' + schema + ',pg_temp AS $$',
      'DECLARE source JSONB; previous JSONB;',
      "BEGIN source := CASE WHEN TG_OP='DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;",
      "previous := CASE WHEN TG_OP='INSERT' THEN '{}'::jsonb ELSE to_jsonb(OLD) END;",
      "INSERT INTO task_automation_queue(kind,entity_id) SELECT 'booking',b.id FROM bookings b",
      "WHERE b.experience_date IN ((source->>'activity_date')::date,(previous->>'activity_date')::date)",
      "AND b.product_id IN (SELECT product_id FROM counters WHERE id IN ((source->>'counter_id')::integer,(previous->>'counter_id')::integer))",
      'ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,attempts=0,error=NULL,updated_at=NOW();',
      "IF TG_OP='DELETE' THEN RETURN OLD; ELSE RETURN NEW; END IF; END $$;",
      'CREATE TRIGGER task_automation_report AFTER INSERT OR UPDATE OR DELETE ON night_reports FOR EACH ROW EXECUTE FUNCTION queue_task_automation_report();',
      'REVOKE ALL ON FUNCTION queue_task_automation_report() FROM PUBLIC;',
    ].join('\n'), { transaction });
  });
}
export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
    const [items] = await qi.sequelize.query('SELECT id FROM task_automation_items LIMIT 1', { transaction });
    if (items.length) throw new Error('Task automation has recorded work. Preserve its history before rolling back.');
    for (const [trigger, table] of [['booking','bookings'], ['user','users'], ['staff','staff_profiles'], ['schedule','shift_assignments'], ['instances','shift_instances'], ['role','shift_roles'], ['week','schedule_weeks'], ['templates','am_task_templates']]) {
      await qi.sequelize.query('DROP TRIGGER IF EXISTS task_automation_' + trigger + ' ON ' + table, { transaction });
    }
    await qi.sequelize.query('DROP TRIGGER IF EXISTS task_automation_report ON night_reports; DROP FUNCTION IF EXISTS queue_task_automation_report(); DROP FUNCTION IF EXISTS queue_task_automation(); DROP TABLE task_automation_state; DROP TABLE task_automation_queue; DROP TABLE task_automation_items; DROP TABLE task_automation_approvals;', { transaction });
  });
}

export async function verify({ context: qi }: { context: QueryInterface }): Promise<{ ok: boolean; details: { missing: string[] } }> {
  const [rows] = await qi.sequelize.query(`
    SELECT name FROM unnest(ARRAY['task_automation_items','task_automation_queue','task_automation_state','task_automation_approvals']) AS name
    WHERE to_regclass(quote_ident(current_schema()) || '.' || quote_ident(name)) IS NULL
    UNION ALL
    SELECT expected FROM unnest(ARRAY['task_automation_booking','task_automation_user','task_automation_staff',
      'task_automation_schedule','task_automation_instances','task_automation_role','task_automation_week',
      'task_automation_templates','task_automation_report']) AS expected
    WHERE NOT EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname=current_schema() AND t.tgname=expected AND t.tgenabled<>'D')
  `);
  const missing = (rows as { name: string }[]).map(row => row.name);
  return { ok: missing.length === 0, details: { missing } };
}
