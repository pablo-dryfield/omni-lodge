import type { QueryInterface } from 'sequelize';

type Params = { context: QueryInterface };

// Store only the fields needed to reproduce counter metrics, never payment credentials.
const fields = {
  id: 'id', platform: 'platform', channelId: 'channel_id', status: 'status',
  experienceDate: 'experience_date', productId: 'product_id', sourceReceivedAt: 'source_received_at',
  partySizeTotal: 'party_size_total', partySizeAdults: 'party_size_adults', partySizeChildren: 'party_size_children',
  addonsSnapshot: 'addons_snapshot', attendedTotal: 'attended_total', attendedAddonsSnapshot: 'attended_addons_snapshot',
  addonRefundActions: 'addon_refund_actions', attendanceStatus: 'attendance_status',
  guestEmail: 'guest_email', guestFirstName: 'guest_first_name', guestLastName: 'guest_last_name',
};

export async function up({ context }: Params): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    const [schemas] = await context.sequelize.query("SELECT n.nspname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.oid=to_regclass('bookings')", { transaction });
    const name = (schemas as Array<{ name: string | null }>)[0]?.name;
    if (!name) throw new Error('Counter synchronization requires the bookings table schema.');
    const schema = `"${name.replace(/"/g, '""')}"`;
    await context.sequelize.query(`
      CREATE TABLE ${schema}.booking_counter_sync_queue (
        scope_date date NOT NULL, product_id integer NOT NULL,
        revision bigint NOT NULL DEFAULT 1, processed_revision bigint NOT NULL DEFAULT 0,
        baseline_bookings jsonb NOT NULL DEFAULT '{}', requested_at timestamptz NOT NULL DEFAULT now(),
        processed_at timestamptz, last_attempt_at timestamptz, attempts integer NOT NULL DEFAULT 0,
        last_error text, PRIMARY KEY (scope_date, product_id)
      );
      CREATE INDEX booking_counter_sync_pending ON ${schema}.booking_counter_sync_queue (requested_at)
        WHERE revision > processed_revision;
      CREATE FUNCTION ${schema}.enqueue_booking_counter_sync(d date, p integer, bid bigint, baseline jsonb)
      RETURNS void LANGUAGE plpgsql SET search_path = pg_catalog AS $$ BEGIN
        IF d IS NULL OR p IS NULL THEN RETURN; END IF;
        INSERT INTO ${schema}.booking_counter_sync_queue (scope_date, product_id, baseline_bookings)
          VALUES (d, p, jsonb_build_object(bid::text, baseline))
        ON CONFLICT (scope_date, product_id) DO UPDATE SET
          baseline_bookings = CASE
            WHEN booking_counter_sync_queue.processed_revision = booking_counter_sync_queue.revision
              THEN EXCLUDED.baseline_bookings
            ELSE EXCLUDED.baseline_bookings || booking_counter_sync_queue.baseline_bookings END,
          revision = booking_counter_sync_queue.revision + 1, requested_at = clock_timestamp(),
          attempts = 0, last_error = NULL;
      END $$;
      -- A restricted Database Workspace writer may update bookings without
      -- owning or writing this internal queue. Only the installed trigger uses
      -- definer authority; ordinary SQL cannot call either helper directly.
      CREATE FUNCTION ${schema}.capture_booking_counter_change() RETURNS trigger
      LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
      DECLARE previous jsonb;
      BEGIN
        IF TG_OP = 'UPDATE' AND ROW(${Object.values(fields).map(f => `OLD.${f}`).join(',')})
          IS NOT DISTINCT FROM ROW(${Object.values(fields).map(f => `NEW.${f}`).join(',')}) THEN RETURN NULL; END IF;
        IF TG_OP <> 'INSERT' THEN
          previous := jsonb_build_object(${Object.entries(fields).map(([key, f]) => `'${key}', OLD.${f}`).join(',')});
          PERFORM ${schema}.enqueue_booking_counter_sync(OLD.experience_date, OLD.product_id, OLD.id, previous);
        END IF;
        IF TG_OP = 'INSERT' THEN
          PERFORM ${schema}.enqueue_booking_counter_sync(NEW.experience_date, NEW.product_id, NEW.id, NULL);
        ELSIF TG_OP = 'UPDATE' AND (OLD.experience_date, OLD.product_id) IS DISTINCT FROM (NEW.experience_date, NEW.product_id) THEN
          PERFORM ${schema}.enqueue_booking_counter_sync(NEW.experience_date, NEW.product_id, NEW.id, NULL);
        END IF;
        RETURN NULL;
      END $$;
      REVOKE ALL ON FUNCTION ${schema}.capture_booking_counter_change() FROM PUBLIC;
      REVOKE ALL ON FUNCTION ${schema}.enqueue_booking_counter_sync(date, integer, bigint, jsonb) FROM PUBLIC;
      CREATE TRIGGER booking_counter_source_changed AFTER INSERT OR UPDATE OR DELETE ON ${schema}.bookings
        FOR EACH ROW EXECUTE FUNCTION ${schema}.capture_booking_counter_change();
    `, { transaction });
  });
}

export async function down({ context }: Params): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    await context.sequelize.query(`
      LOCK TABLE bookings IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE booking_counter_sync_queue IN ACCESS EXCLUSIVE MODE;
      DO $$ BEGIN IF EXISTS (SELECT 1 FROM booking_counter_sync_queue WHERE revision > processed_revision)
        THEN RAISE EXCEPTION 'Cannot remove counter synchronization while source changes are pending.'; END IF; END $$;
      DROP TRIGGER booking_counter_source_changed ON bookings;
      DROP FUNCTION capture_booking_counter_change();
      DROP FUNCTION enqueue_booking_counter_sync(date, integer, bigint, jsonb);
      DROP TABLE booking_counter_sync_queue;
    `, { transaction });
  });
}

export async function verify({ context }: Params): Promise<{ ok: boolean; details: unknown }> {
  const [rows] = await context.sequelize.query(`SELECT
    to_regclass('booking_counter_sync_queue') IS NOT NULL AS queue_exists,
    EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = 'bookings'::regclass
      AND tgname = 'booking_counter_source_changed' AND tgenabled = 'O') AS capture_enabled,
    EXISTS (SELECT 1 FROM pg_proc WHERE oid = to_regprocedure('capture_booking_counter_change()')
      AND prosecdef AND proconfig @> ARRAY['search_path=pg_catalog']) AS restricted_capture,
    NOT EXISTS (SELECT 1 FROM pg_proc p,
      LATERAL aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
      WHERE p.oid IN (to_regprocedure('capture_booking_counter_change()'),
        to_regprocedure('enqueue_booking_counter_sync(date,integer,bigint,jsonb)'))
      AND a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS helpers_private`);
  const state = (rows as Array<{ queue_exists: boolean; capture_enabled: boolean; restricted_capture: boolean; helpers_private: boolean }>)[0];
  return { ok: Boolean(state?.queue_exists && state?.capture_enabled && state?.restricted_capture && state?.helpers_private), details: state };
}
