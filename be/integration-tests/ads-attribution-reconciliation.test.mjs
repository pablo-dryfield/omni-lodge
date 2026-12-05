import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import dotenv from 'dotenv';
import fs from 'node:fs';
import { up, down, verify } from '../src/migrations/202612050001-ads-attribution-reconciliation.ts';

test('attribution migration preserves historical bookings and enforces durable single-run/audit constraints', async () => {
  const file = process.env.ATTRIBUTION_TEST_ENV || '.env.dev';
  const env = { ...(fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {}), ...process.env };
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(env.DB_HOST), 'Local PostgreSQL only');
  const client = new pg.Client({ host: env.DB_HOST, port: Number(env.DB_PORT || 5432), database: env.DB_NAME, user: env.DB_USER, password: env.DB_PASSWORD });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA ads_reconciliation_test_${process.pid}; SET LOCAL search_path=ads_reconciliation_test_${process.pid};
      CREATE TABLE bookings (id integer PRIMARY KEY, created_at timestamptz, utm_campaign text);
      INSERT INTO bookings VALUES (1,'2026-11-30','Historical'),(2,'2026-12-05',NULL)`);
    const context = { sequelize: { transaction: async fn => fn({}), query: async sql => { const r = await client.query(sql); return [r.rows, r]; } } };
    const before = (await client.query('SELECT * FROM bookings ORDER BY id')).rows;
    await up({ context }); await up({ context });
    assert.equal((await verify({ context })).ok, true);
    assert.deepEqual((await client.query('SELECT * FROM bookings ORDER BY id')).rows, before, 'no historical backfill during migration');
    const first = await client.query("INSERT INTO ads_attribution_runs (trigger,scheduled_day) VALUES ('scheduled','2026-12-05') ON CONFLICT DO NOTHING RETURNING id");
    assert.equal(first.rows.length, 1);
    assert.equal((await client.query("INSERT INTO ads_attribution_runs (trigger) VALUES ('manual') ON CONFLICT DO NOTHING RETURNING id")).rows.length, 0, 'active worker claim blocks another worker');
    await client.query("UPDATE ads_attribution_runs SET finished_at=now(),status='completed'");
    assert.equal((await client.query("INSERT INTO ads_attribution_runs (trigger,scheduled_day) VALUES ('scheduled','2026-12-05') ON CONFLICT DO NOTHING RETURNING id")).rows.length, 0, 'same scheduled day cannot repeat after restart');
    assert.equal((await client.query("INSERT INTO ads_attribution_runs (trigger) VALUES ('manual') ON CONFLICT DO NOTHING RETURNING id")).rows.length, 1);
    await client.query("INSERT INTO booking_attribution_recoveries (booking_id,run_id,field,recovered_value,evidence) VALUES (2,$1,'utm_campaign','Verified','{\"source\":\"google_ads_exact_click\"}')", [first.rows[0].id]);
    assert.equal((await client.query('SELECT count(*)::int AS n FROM booking_attribution_recoveries')).rows[0].n, 1);
    await down({ context });
    assert.equal((await verify({ context })).ok, false);
  } finally { await client.query('ROLLBACK').catch(() => {}); await client.end(); }
});
