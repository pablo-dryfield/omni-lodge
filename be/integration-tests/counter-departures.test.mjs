import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import { up as syncUp } from '../src/migrations/202611300002-booking-counter-reconciliation.ts';
import { up, down } from '../src/migrations/202612210008-counter-departures.ts';

test('departure constraints, trigger snapshots, concurrent creation and protected historical rollback', async () => {
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST), 'Disposable local PostgreSQL only');
  const options = { host: process.env.DB_HOST, port: Number(process.env.DB_PORT), database: process.env.DB_NAME,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD };
  const client = new pg.Client(options); await client.connect();
  const schema = `counter_departures_test_${process.pid}`;
  const context = { sequelize: { transaction: async fn => {
    await client.query('BEGIN');
    try { const result = await fn({}); await client.query('COMMIT'); return result; }
    catch (e) { await client.query('ROLLBACK'); throw e; }
  }, query: async sql => { const r = await client.query(sql); return [r.rows, r]; } } };
  const reject = async (sql, code) => assert.rejects(client.query(sql), e => e.code === code);
  try {
    await client.query(`CREATE SCHEMA "${schema}"; SET search_path = "${schema}";
      CREATE TABLE counters(id serial PRIMARY KEY, date date NOT NULL, product_id int, notes text);
      CREATE UNIQUE INDEX counters_date_product_unique ON counters(date,COALESCE(product_id,0));
      INSERT INTO counters(date,product_id,notes) VALUES('2025-12-31',32,'preserve historical counts');
      CREATE TABLE bookings (id bigint PRIMARY KEY, platform text, channel_id int, status text,
        experience_date date, experience_start_at timestamptz, product_id int, source_received_at timestamptz,
        party_size_total int, party_size_adults int, party_size_children int, addons_snapshot jsonb,
        attended_total int, attended_addons_snapshot jsonb, addon_refund_actions jsonb, attendance_status text,
        guest_email text, guest_first_name text, guest_last_name text);
      CREATE FUNCTION queue_booking_merge_change() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER
        SET search_path=pg_catalog AS $$ DECLARE b record; baseline jsonb; BEGIN
        baseline := jsonb_build_object('experienceDate',b.experience_date,'productId',b.product_id); RETURN NEW; END $$;
      REVOKE ALL ON FUNCTION queue_booking_merge_change() FROM PUBLIC;`);
    await syncUp({ context });
    await up({ context });
    const historical = (await client.query('SELECT * FROM counters WHERE id=1')).rows[0];
    assert.equal(historical.departure_time, null); assert.equal(historical.notes, 'preserve historical counts');
    const insert = (time, date = '2026-12-31', product = 32) => `INSERT INTO counters(date,product_id,departure_time,departure_time_zone)
      VALUES('${date}',${product},${time ? `'${time}'` : 'NULL'},${time ? "'Europe/Warsaw'" : 'NULL'})`;
    await client.query(insert('17:00')); await client.query(insert('19:30'));
    await reject(insert('17:00'), '23P01'); await reject(insert(null), '23P01');
    await reject(insert('17:00', '2025-12-31'), '23P01');
    await reject(insert('25:00'), '23514');
    await reject("INSERT INTO counters(date,product_id,departure_time_zone) VALUES('2027-01-02',32,'Europe/Warsaw')", '23514');
    await client.query(insert('17:00', '2026-12-31', 28));
    const merge = (await client.query("SELECT pg_get_functiondef('queue_booking_merge_change()'::regprocedure) AS d")).rows[0].d;
    assert.ok(merge.includes("'experienceStartAt',b.experience_start_at"));
    await client.query(`INSERT INTO bookings(id,experience_date,experience_start_at,product_id,status,party_size_total)
      VALUES(9,'2026-12-31','2026-12-31T16:00:00Z',32,'confirmed',2);
      UPDATE booking_counter_sync_queue SET processed_revision=revision,baseline_bookings='{}';
      UPDATE bookings SET experience_start_at='2026-12-31T18:30:00Z' WHERE id=9;`);
    const queue = (await client.query('SELECT * FROM booking_counter_sync_queue')).rows[0];
    assert.ok(queue.revision !== queue.processed_revision);
    assert.equal(new Date(queue.baseline_bookings['9'].experienceStartAt).toISOString(), '2026-12-31T16:00:00.000Z');
    const before = (await client.query('SELECT count(*) FROM counters')).rows[0].count;
    await assert.rejects(down({ context }), /operational history/);
    assert.equal((await client.query('SELECT count(*) FROM counters')).rows[0].count, before);
    // Two simultaneous requests cannot both create the same departure.
    const rival = new pg.Client(options); await rival.connect();
    try {
      await rival.query(`SET search_path="${schema}"; SET lock_timeout='3s'`);
      await client.query('BEGIN'); await client.query(insert('17:00', '2027-01-01'));
      const competing = assert.rejects(rival.query(insert('17:00', '2027-01-01')), e => e.code === '23P01');
      await client.query('COMMIT'); await competing;
    } finally { await rival.end(); }
    await client.query('DELETE FROM counters WHERE departure_time IS NOT NULL');
    await down({ context });
    assert.equal((await client.query('SELECT notes FROM counters')).rows[0].notes, historical.notes);
  } finally { await client.query('ROLLBACK'); await client.query(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); await client.end(); }
});
