import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import dotenv from 'dotenv';
import fs from 'node:fs';
import { up, down, verify } from '../src/migrations/202611300002-booking-counter-reconciliation.ts';

test('booking metric changes are captured atomically with the earliest baseline and both amendment scopes', async () => {
  const envFile = process.env.RECONCILIATION_TEST_ENV || '.env.dev';
  const local = fs.existsSync(envFile) ? dotenv.parse(fs.readFileSync(envFile)) : {};
  const env = { ...local, ...process.env };
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(env.DB_HOST), 'Local test PostgreSQL only');
  const client = new pg.Client({ host: env.DB_HOST, port: Number(env.DB_PORT || 5432), database: env.DB_NAME,
    user: env.DB_USER, password: env.DB_PASSWORD });
  await client.connect();
  try {
    await client.query('BEGIN');
    const schema = `counter_sync_test_${process.pid}`;
    await client.query(`CREATE SCHEMA "${schema}"; SET LOCAL search_path = "${schema}"`);
    await client.query(`CREATE TABLE bookings (id bigint PRIMARY KEY, platform text, channel_id int, status text,
      experience_date date, product_id int, source_received_at timestamptz, party_size_total int,
      party_size_adults int, party_size_children int, addons_snapshot jsonb, attended_total int,
      attended_addons_snapshot jsonb, addon_refund_actions jsonb, attendance_status text,
      guest_email text, guest_first_name text, guest_last_name text, payment_status text)`);
    const context = { sequelize: { transaction: async fn => fn({}), query: async sql => {
      const r = await client.query(sql); return [r.rows, r];
    } } };
    await up({ context });
    assert.equal((await verify({ context })).ok, true);
    await client.query(`INSERT INTO bookings (id,experience_date,product_id,status,party_size_total)
      VALUES (1,'2026-11-21',28,'confirmed',2)`);
    const read = async () => (await client.query('SELECT *, scope_date::text AS day FROM booking_counter_sync_queue ORDER BY scope_date,product_id')).rows;
    let rows = await read();
    assert.deepEqual(rows[0].baseline_bookings, { '1': null });
    assert.equal(rows[0].revision, '1');
    await client.query(`UPDATE bookings SET payment_status='paid' WHERE id=1`);
    assert.equal((await read())[0].revision, '1', 'irrelevant payment edit does not queue metrics');
    await client.query(`UPDATE booking_counter_sync_queue SET processed_revision=revision,baseline_bookings='{}'`);
    await client.query(`UPDATE bookings SET party_size_total=3 WHERE id=1`);
    await client.query(`UPDATE bookings SET party_size_total=4 WHERE id=1`);
    rows = await read();
    assert.equal(rows[0].baseline_bookings['1'].partySizeTotal, 2, 'first pre-change snapshot survives subsequent changes');
    assert.equal(rows[0].revision, '3');
    await client.query(`UPDATE bookings SET experience_date='2026-11-22',product_id=29 WHERE id=1`);
    rows = await read();
    assert.equal(rows.length, 2);
    assert.equal(rows[0].day, '2026-11-21');
    assert.equal(rows[0].baseline_bookings['1'].partySizeTotal, 2);
    assert.deepEqual(rows[1].baseline_bookings, { '1': null });
    await client.query(`UPDATE booking_counter_sync_queue SET processed_revision=revision,baseline_bookings='{}'`);
    await client.query(`DELETE FROM bookings WHERE id=1`);
    rows = await read();
    assert.equal(rows[1].baseline_bookings['1'].partySizeTotal, 4, 'deletion preserves the deleted source for baseline verification');
    await client.query('SAVEPOINT source_rollback');
    await client.query(`INSERT INTO bookings (id,experience_date,product_id,status) VALUES (2,'2026-11-23',28,'confirmed')`);
    await client.query('ROLLBACK TO SAVEPOINT source_rollback');
    assert.equal((await read()).length, 2, 'rolled-back bookings do not leave orphan queue changes');
    const writer = `${schema}_writer`;
    await client.query(`CREATE ROLE "${writer}" NOLOGIN;
      GRANT USAGE ON SCHEMA "${schema}" TO "${writer}";
      GRANT SELECT, INSERT, UPDATE ON bookings TO "${writer}";
      SET LOCAL ROLE "${writer}";
      CREATE TEMP TABLE booking_counter_sync_queue (untrusted_data text);
      INSERT INTO bookings (id,experience_date,product_id,status,party_size_total)
        VALUES (3,'2026-11-25',28,'confirmed',2);
      UPDATE bookings SET party_size_total=3 WHERE id=3`);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM pg_temp.booking_counter_sync_queue')).rows[0].n, 0,
      'temporary objects cannot redirect privileged source capture');
    await client.query('DROP TABLE pg_temp.booking_counter_sync_queue; RESET ROLE');
    assert.ok((await read()).some(row => row.day === '2026-11-25'), 'restricted booking writes still capture source changes');
    const privileges = (await client.query(`SELECT
      has_table_privilege($1, 'booking_counter_sync_queue', 'INSERT') AS queue_insert,
      has_function_privilege($1, $2, 'EXECUTE') AS capture_execute,
      has_function_privilege($1, $3, 'EXECUTE') AS enqueue_execute`,
    [writer, `${schema}.capture_booking_counter_change()`, `${schema}.enqueue_booking_counter_sync(date,integer,bigint,jsonb)`])).rows[0];
    assert.deepEqual(privileges, { queue_insert: false, capture_execute: false, enqueue_execute: false },
      'source writers cannot forge queue entries or directly call privileged capture functions');
    await client.query('SAVEPOINT rollback_guard');
    await assert.rejects(down({ context }), /source changes are pending/);
    await client.query('ROLLBACK TO SAVEPOINT rollback_guard');
    await client.query(`UPDATE booking_counter_sync_queue SET processed_revision=revision,baseline_bookings='{}'`);
    await down({ context });
    assert.equal((await client.query(`SELECT to_regclass('booking_counter_sync_queue') AS name`)).rows[0].name, null);
  } finally { await client.query('ROLLBACK').catch(() => {}); await client.end(); }
});
