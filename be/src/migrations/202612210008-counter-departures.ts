import type { QueryInterface, Transaction } from 'sequelize';

const fields = {
  id: 'id', platform: 'platform', channelId: 'channel_id', status: 'status',
  experienceDate: 'experience_date', experienceStartAt: 'experience_start_at', productId: 'product_id', sourceReceivedAt: 'source_received_at',
  partySizeTotal: 'party_size_total', partySizeAdults: 'party_size_adults', partySizeChildren: 'party_size_children',
  addonsSnapshot: 'addons_snapshot', attendedTotal: 'attended_total', attendedAddonsSnapshot: 'attended_addons_snapshot',
  addonRefundActions: 'addon_refund_actions', attendanceStatus: 'attendance_status',
  guestEmail: 'guest_email', guestFirstName: 'guest_first_name', guestLastName: 'guest_last_name',
};

async function updateCapture(q: QueryInterface, transaction: Transaction, includeTime: boolean) {
  const [schemas] = await q.sequelize.query("SELECT n.nspname AS name FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE c.oid=to_regclass('bookings')", { transaction });
  const name = (schemas as Array<{ name: string }>)[0]?.name;
  if (!name) throw new Error('Booking schema is missing.');
  const schema = '"' + name.replace(/"/g, '""') + '"';
  const snapshot = Object.entries(fields).filter(([key]) => includeTime || key !== 'experienceStartAt');
  await q.sequelize.query(`CREATE OR REPLACE FUNCTION ${schema}.capture_booking_counter_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog AS $$
    DECLARE previous jsonb;
    BEGIN
      IF TG_OP='UPDATE' AND ROW(${snapshot.map(([,f]) => `OLD.${f}`).join(',')})
        IS NOT DISTINCT FROM ROW(${snapshot.map(([,f]) => `NEW.${f}`).join(',')}) THEN RETURN NULL; END IF;
      IF TG_OP <> 'INSERT' THEN
        previous := jsonb_build_object(${snapshot.map(([key,f]) => `'${key}', OLD.${f}`).join(',')});
        PERFORM ${schema}.enqueue_booking_counter_sync(OLD.experience_date, OLD.product_id, OLD.id, previous);
      END IF;
      IF TG_OP='INSERT' THEN
        PERFORM ${schema}.enqueue_booking_counter_sync(NEW.experience_date, NEW.product_id, NEW.id, NULL);
      ELSIF TG_OP='UPDATE' AND (OLD.experience_date,OLD.product_id) IS DISTINCT FROM (NEW.experience_date,NEW.product_id) THEN
        PERFORM ${schema}.enqueue_booking_counter_sync(NEW.experience_date,NEW.product_id,NEW.id,NULL);
      END IF;
      RETURN NULL;
    END $$;
    REVOKE ALL ON FUNCTION ${schema}.capture_booking_counter_change() FROM PUBLIC;`, { transaction });
  // Preserve the installed merge trigger's definer, search path, ACL and all existing behavior.
  const [functions] = await q.sequelize.query("SELECT pg_get_functiondef(to_regprocedure('queue_booking_merge_change()')) AS definition", { transaction });
  const definition = (functions as Array<{ definition: string }>)[0]?.definition;
  if (!definition) throw new Error('Booking merge capture is missing.');
  const old = "'experienceDate',b.experience_date,";
  const extended = old + "'experienceStartAt',b.experience_start_at,";
  if (includeTime && !definition.includes(extended) && !definition.includes(old)) throw new Error('Unrecognized booking merge snapshot.');
  await q.sequelize.query(includeTime ? definition.replace(old, extended) : definition.replace(extended, old), { transaction });
}

/** Legacy daily counters remain NULL-time records. No attendance or financial history is split. */
export async function up({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query(`ALTER TABLE counters
      ADD COLUMN departure_time varchar(5),
      ADD COLUMN departure_time_zone varchar(64),
      ADD CONSTRAINT counters_departure_valid CHECK (
        (departure_time IS NULL AND departure_time_zone IS NULL) OR
        (departure_time IS NOT NULL AND departure_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND departure_time_zone IS NOT NULL AND product_id IS NOT NULL)
      )`, { transaction });
    const [indexes] = await q.sequelize.query(`SELECT idx.relname AS name, con.conname AS constraint_name,
      array_agg(a.attname::text ORDER BY k.ordinality) AS columns
      FROM pg_index i JOIN pg_class idx ON idx.oid=i.indexrelid
      JOIN LATERAL unnest(i.indkey) WITH ORDINALITY AS k(attnum,ordinality) ON true
      JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.attnum
      LEFT JOIN pg_constraint con ON con.conindid=i.indexrelid
      WHERE i.indrelid=to_regclass('counters') AND i.indisunique AND NOT i.indisprimary
      GROUP BY idx.relname,con.conname`, { transaction });
    const quote = (name: string) => '"' + name.replace(/"/g, '""') + '"';
    for (const index of indexes as Array<{ name: string; constraint_name: string | null; columns: string[] }>) {
      if (!index.columns.includes('date') || index.columns.some(c => !['date', 'product_id'].includes(c))) continue;
      await q.sequelize.query(index.constraint_name
        ? `ALTER TABLE counters DROP CONSTRAINT ${quote(index.constraint_name)}`
        : `DROP INDEX ${quote(index.name)}`, { transaction });
    }
    // Built-in range GiST operators require no extension. A legacy daily range covers
    // every minute, so it cannot coexist with timed counters for the same date/product.
    const minute = `(split_part(departure_time,':',1)::int*60+split_part(departure_time,':',2)::int)`;
    await q.sequelize.query(`ALTER TABLE counters ADD CONSTRAINT counters_departure_no_overlap
      EXCLUDE USING gist (
        (int8range(COALESCE(product_id,0)::bigint,COALESCE(product_id,0)::bigint+1,'[)')) WITH &&,
        (daterange(date,date+1,'[)')) WITH &&,
        (int4range(CASE WHEN departure_time IS NULL THEN 0 ELSE ${minute} END,
          CASE WHEN departure_time IS NULL THEN 1440 ELSE ${minute}+1 END,'[)')) WITH &&
      )`, { transaction });
    await updateCapture(q, transaction, true);
  });
}

export async function down({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query(`LOCK TABLE counters IN ACCESS EXCLUSIVE MODE;
      DO $$ BEGIN IF EXISTS(SELECT 1 FROM counters WHERE departure_time IS NOT NULL)
      THEN RAISE EXCEPTION 'Departure counters contain operational history; preserve them before rollback.'; END IF; END $$;
      ALTER TABLE counters DROP CONSTRAINT counters_departure_no_overlap;
      ALTER TABLE counters DROP CONSTRAINT counters_departure_valid;
      ALTER TABLE counters DROP COLUMN departure_time, DROP COLUMN departure_time_zone;
      CREATE UNIQUE INDEX counters_date_product_unique ON counters(date,COALESCE(product_id,0));`, { transaction });
    await updateCapture(q, transaction, false);
  });
}
