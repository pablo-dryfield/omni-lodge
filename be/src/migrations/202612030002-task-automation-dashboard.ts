import type { QueryInterface } from 'sequelize';

export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
    await qi.sequelize.query(`
      ALTER TABLE task_automation_items ADD COLUMN task_log_id INTEGER UNIQUE REFERENCES am_task_logs(id) ON DELETE SET NULL;
      UPDATE task_automation_items SET meta=meta || '{"dashboardAwaitingOwner":true}'::jsonb
        WHERE kind='booking_phone' AND status='completed' AND owner_id IS NULL AND completed_by IS NULL;
      DROP INDEX IF EXISTS am_task_logs_unique_per_user;
      WITH recurring_history AS (
        SELECT id,MIN(id) OVER(PARTITION BY template_id,user_id,task_date) AS canonical_id
        FROM am_task_logs
        WHERE template_id IS NOT NULL AND user_id IS NOT NULL AND task_date IS NOT NULL
          AND NOT (meta ? 'automationItemId')
      )
      UPDATE am_task_logs AS log SET meta=log.meta || jsonb_build_object('legacyRecurringDuplicateOf',history.canonical_id)
        FROM recurring_history AS history WHERE log.id=history.id AND history.id<>history.canonical_id;
      CREATE UNIQUE INDEX am_task_logs_unique_per_user ON am_task_logs(template_id,user_id,task_date)
        WHERE NOT (meta ? 'automationItemId') AND NOT (meta ? 'legacyRecurringDuplicateOf');
      CREATE UNIQUE INDEX am_task_logs_automation_item ON am_task_logs((meta->>'automationItemId'))
        WHERE meta ? 'automationItemId';
      INSERT INTO am_task_templates(name,description,category,subgroup,cadence,schedule_config,is_active,created_at,updated_at)
      VALUES ('Collect customer phone number','Save the customer phone number before platform access expires.','Booking follow-ups','Contact details','daily',
        '{"automationKind":"booking_phone","points":1,"requireShift":false}'::jsonb,true,NOW(),NOW()),
        ('Request customer feedback','Invite honest feedback from attending customers.','Booking follow-ups','Customer feedback','daily',
        '{"automationKind":"booking_review","points":1,"requireShift":false}'::jsonb,true,NOW(),NOW());
      UPDATE task_automation_state SET rules_hash=NULL WHERE id=1;
      INSERT INTO task_automation_queue(kind,entity_id) VALUES('schedule',0)
        ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,attempts=0,error=NULL;
    `, { transaction });
  });
}

export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
    const [rows] = await qi.sequelize.query("SELECT id FROM am_task_logs WHERE meta ? 'automationItemId' OR meta ? 'legacyRecurringDuplicateOf' LIMIT 1", { transaction });
    if (rows.length) throw new Error('Stationary tasks or legacy duplicates have dashboard history. Preserve it before rolling back.');
    await qi.sequelize.query(`
      ALTER TABLE task_automation_items DROP COLUMN task_log_id;
      DROP INDEX am_task_logs_automation_item;
      DROP INDEX am_task_logs_unique_per_user;
      CREATE UNIQUE INDEX am_task_logs_unique_per_user ON am_task_logs(template_id,user_id,task_date);
      DELETE FROM am_task_templates t WHERE schedule_config->>'automationKind' IN ('booking_phone','booking_review')
        AND NOT EXISTS(SELECT 1 FROM am_task_logs l WHERE l.template_id=t.id)
        AND NOT EXISTS(SELECT 1 FROM am_task_assignments a WHERE a.template_id=t.id);
    `, { transaction });
  });
}

export async function verify({ context: qi }: { context: QueryInterface }) {
  const [rows] = await qi.sequelize.query(`
    SELECT column_name FROM information_schema.columns WHERE table_schema=current_schema()
      AND table_name='task_automation_items' AND column_name='task_log_id'
    UNION ALL SELECT indexname FROM pg_indexes WHERE schemaname=current_schema()
      AND indexname='am_task_logs_automation_item'
  `);
  return { ok: rows.length === 2, details: { found: rows.length } };
}
