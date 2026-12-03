import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import dotenv from 'dotenv';
import fs from 'node:fs';
import { up, down, verify } from '../src/migrations/202612030003-booking-ad-attribution.ts';

test('ad attribution backfill uses exact immutable order links and preserves existing values', async () => {
  const file = process.env.ATTRIBUTION_TEST_ENV || '.env.dev';
  const env = { ...(fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {}), ...process.env };
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(env.DB_HOST), 'Local test PostgreSQL only');
  const client = new pg.Client({ host: env.DB_HOST, port: Number(env.DB_PORT || 5432), database: env.DB_NAME, user: env.DB_USER, password: env.DB_PASSWORD });
  await client.connect();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA ad_attribution_test_${process.pid}; SET LOCAL search_path = ad_attribution_test_${process.pid}`);
    await client.query(`CREATE TABLE bookings (id int PRIMARY KEY, platform text, platform_order_id text, utm_source text);
      CREATE TABLE storefront_orders (public_id uuid PRIMARY KEY, attribution jsonb);
      INSERT INTO storefront_orders VALUES ('00000000-0000-0000-0000-000000000001', '{"utm_source":"Google Ads","utm_term":" pub crawl ","utm_content":"9876543210123456789"}'),
      ('00000000-0000-0000-0000-000000000002', '{"utm_term":"{keyword}","utm_content":{"invalid":true}}');
      INSERT INTO bookings (id, platform, platform_order_id) VALUES (1,'omnilodge','00000000-0000-0000-0000-000000000001'),
      (2,'direct','00000000-0000-0000-0000-000000000001'), (3,'omnilodge','00000000-0000-0000-0000-000000000002'), (4,'omnilodge','missing')`);
    const context = { sequelize: { transaction: async fn => fn({}), query: async sql => { const r = await client.query(sql); return [r.rows, r]; } } };
    await up({ context });
    assert.equal((await verify({ context })).ok, true);
    const rows = (await client.query('SELECT id,utm_term,utm_content,google_ads_ad_id FROM bookings ORDER BY id')).rows;
    assert.deepEqual(rows[0], { id: 1, utm_term: 'pub crawl', utm_content: '9876543210123456789', google_ads_ad_id: '9876543210123456789' });
    for (const row of rows.slice(1)) assert.deepEqual([row.utm_term, row.utm_content], [null, null]);
    await client.query("UPDATE bookings SET utm_term='saved keyword' WHERE id=1");
    await up({ context });
    assert.equal((await client.query('SELECT utm_term FROM bookings WHERE id=1')).rows[0].utm_term, 'saved keyword');
    await down({ context });
    assert.equal((await verify({ context })).ok, false);
  } finally { await client.query('ROLLBACK').catch(() => {}); await client.end(); }
});
