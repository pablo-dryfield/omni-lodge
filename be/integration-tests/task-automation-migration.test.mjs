import { test } from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import dotenv from 'dotenv';
import fs from 'node:fs';
import { up, down, verify } from '../src/migrations/202612030001-task-automation.ts';
import { up as dashboardUp, down as dashboardDown, verify as dashboardVerify } from '../src/migrations/202612030002-task-automation-dashboard.ts';

test('approval events and booking/schedule/report changes are captured transactionally without duplicate work items', async () => {
  const file = process.env.TASK_AUTOMATION_TEST_ENV || '.env.dev';
  const env = { ...(fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {}), ...process.env };
  assert.ok(['localhost','127.0.0.1','::1'].includes(env.DB_HOST), 'Local PostgreSQL only');
  const client = new pg.Client({ host: env.DB_HOST, port: Number(env.DB_PORT || 5432), database: env.DB_NAME, user: env.DB_USER, password: env.DB_PASSWORD });
  await client.connect();
  try {
    await client.query('BEGIN');
    const schema = 'task_automation_test_' + process.pid;
    await client.query('CREATE SCHEMA "' + schema + '"; SET LOCAL search_path="' + schema + '"');
    await client.query([
      'CREATE TABLE users(id INTEGER PRIMARY KEY, approved BOOLEAN DEFAULT false,approved_at TIMESTAMPTZ,arrival_date DATE);',
      'CREATE TABLE products(id INTEGER PRIMARY KEY); CREATE TABLE am_task_templates(id INTEGER PRIMARY KEY);',
      'CREATE TABLE bookings(id BIGINT PRIMARY KEY,product_id INTEGER,experience_date DATE,status TEXT);',
      'CREATE TABLE staff_profiles(user_id INTEGER PRIMARY KEY,staff_type TEXT);',
      'CREATE TABLE shift_assignments(id INTEGER PRIMARY KEY,user_id INTEGER);',
      'CREATE TABLE shift_instances(id INTEGER PRIMARY KEY,date DATE); CREATE TABLE shift_roles(id INTEGER PRIMARY KEY,slug TEXT);',
      'CREATE TABLE schedule_weeks(id INTEGER PRIMARY KEY,state TEXT);',
      'CREATE TABLE counters(id INTEGER PRIMARY KEY,product_id INTEGER);',
      'CREATE TABLE night_reports(id INTEGER PRIMARY KEY,counter_id INTEGER,activity_date DATE,notes TEXT);',
    ].join('\n'));
    const context = { sequelize: { transaction: async run => run({}), query: async sql => {
      const result = await client.query(sql); return [result.rows, result];
    } } };
    await up({ context });
    assert.deepEqual(await verify({ context }), { ok: true, details: { missing: [] } });
    await client.query('ALTER TABLE bookings DISABLE TRIGGER task_automation_booking');
    assert.deepEqual((await verify({ context })).details.missing, ['task_automation_booking']);
    await client.query('ALTER TABLE bookings ENABLE TRIGGER task_automation_booking');
    await client.query("INSERT INTO users(id,arrival_date) VALUES(1,'2026-12-01'); INSERT INTO products VALUES(28); INSERT INTO am_task_templates VALUES(10),(11);");
    const approvals = async () => (await client.query('SELECT * FROM task_automation_approvals ORDER BY id')).rows;
    assert.equal((await approvals()).length, 0, 'Unapproved users create no approval event');
    await client.query("INSERT INTO staff_profiles VALUES(1,'volunteer'); UPDATE users SET approved=true,approved_at='2026-12-03T11:00:00Z' WHERE id=1");
    const first = (await approvals())[0];
    await client.query("UPDATE staff_profiles SET staff_type='long_term' WHERE user_id=1");
    assert.equal((await approvals())[0].staff_type, 'volunteer', 'The approval keeps its original staff profile type');
    await client.query("UPDATE users SET arrival_date='2026-12-02' WHERE id=1");
    assert.equal((await approvals()).length, 1, 'Profile edits do not create another approval');
    await client.query("UPDATE users SET approved=false WHERE id=1; UPDATE users SET approved=true,approved_at='2026-12-04T11:00:00Z' WHERE id=1");
    assert.equal((await approvals()).length, 2, 'A genuine reapproval has a separate durable source event');
    await client.query('SAVEPOINT cancelled_approval');
    await client.query("INSERT INTO users(id,approved,approved_at) VALUES(2,true,'2026-12-05T11:00:00Z')");
    await client.query('ROLLBACK TO SAVEPOINT cancelled_approval');
    assert.equal((await approvals()).length, 2, 'Rolled-back approval creates no orphan event');
    await client.query("INSERT INTO bookings VALUES(42,28,'2026-12-06','confirmed'); UPDATE bookings SET status='cancelled' WHERE id=42");
    assert.equal((await client.query("SELECT revision FROM task_automation_queue WHERE kind='booking' AND entity_id=42")).rows[0].revision, '2');
    await client.query("INSERT INTO counters VALUES(3,28); INSERT INTO night_reports VALUES(4,3,'2026-12-06','The activity didn''t operate.')");
    assert.equal((await client.query("SELECT revision FROM task_automation_queue WHERE kind='booking' AND entity_id=42")).rows[0].revision, '3');
    await client.query("INSERT INTO shift_assignments VALUES(51,1); UPDATE shift_assignments SET user_id=2 WHERE id=51");
    assert.ok((await client.query("SELECT 1 FROM task_automation_queue WHERE kind='schedule'")).rowCount);
    const create = async template => client.query("INSERT INTO task_automation_items(rule_id,kind,subject_key,subject_user_id,template_id,title,task_date) VALUES('staff','staff_approval',$1,1,$2,'Person — task','2026-12-05') ON CONFLICT(rule_id,subject_key) DO NOTHING",
      ['staff:1:approval:' + first.id + ':template:' + template, template]);
    await create(10); await create(10); await create(11);
    assert.equal((await client.query('SELECT COUNT(*)::int AS n FROM task_automation_items')).rows[0].n, 2, 'One work item per approval and selected template');
    await client.query(`
      ALTER TABLE am_task_templates ALTER COLUMN id ADD GENERATED BY DEFAULT AS IDENTITY;
      ALTER TABLE am_task_templates ADD COLUMN name TEXT,ADD COLUMN description TEXT,ADD COLUMN category TEXT,ADD COLUMN subgroup TEXT,
        ADD COLUMN cadence TEXT,ADD COLUMN schedule_config JSONB DEFAULT '{}',ADD COLUMN is_active BOOLEAN,
        ADD COLUMN created_at TIMESTAMPTZ,ADD COLUMN updated_at TIMESTAMPTZ;
      CREATE TABLE am_task_assignments(id SERIAL PRIMARY KEY,template_id INTEGER);
      CREATE TABLE am_task_logs(id SERIAL PRIMARY KEY,template_id INTEGER REFERENCES am_task_templates(id),user_id INTEGER REFERENCES users(id),task_date DATE,meta JSONB DEFAULT '{}');
      CREATE UNIQUE INDEX am_task_logs_unique_per_user ON am_task_logs(template_id,user_id,task_date);
    `);
    await client.query("INSERT INTO task_automation_items(rule_id,kind,subject_key,booking_id,title,task_date,status) VALUES('phone','booking_phone','booking:42',42,'Already saved phone','2026-12-06','completed')");
    await dashboardUp({ context });
    assert.equal((await dashboardVerify({ context })).ok, true);
    assert.equal((await client.query("SELECT meta->>'dashboardAwaitingOwner' AS waiting FROM task_automation_items WHERE rule_id='phone'")).rows[0].waiting, 'true',
      'An automatically satisfied phone task waits for its first published owner before joining their dashboard');
    await client.query(`INSERT INTO am_task_logs(template_id,user_id,task_date,meta) VALUES
      (10,1,'2026-12-05','{}'),(10,1,'2026-12-05','{"automationItemId":"90","points":3}'),
      (10,1,'2026-12-05','{"automationItemId":"91","points":3}');`);
    assert.equal((await client.query('SELECT COUNT(*)::int AS n FROM am_task_logs')).rows[0].n, 3,
      'Different booking/staff subjects coexist with a recurring task of the same template, owner and date');
    for (const meta of ['{}', '{"automationItemId":"90"}']) {
      await client.query('SAVEPOINT duplicate_log');
      await assert.rejects(client.query("INSERT INTO am_task_logs(template_id,user_id,task_date,meta) VALUES(10,1,'2026-12-05',$1::jsonb)", [meta]), /duplicate key/);
      await client.query('ROLLBACK TO SAVEPOINT duplicate_log');
    }
    await client.query('SAVEPOINT dashboard_history');
    await assert.rejects(dashboardDown({ context }), /Preserve it/);
    await client.query('ROLLBACK TO SAVEPOINT dashboard_history');
    await client.query("DELETE FROM am_task_logs WHERE meta ? 'automationItemId'");
    await dashboardDown({ context });
    // Older production databases can lack the original recurring index and
    // contain duplicate history. Preserve every record and its evidence while
    // enforcing uniqueness for subsequent recurring work.
    await client.query(`DROP INDEX am_task_logs_unique_per_user;
      INSERT INTO am_task_logs(template_id,user_id,task_date,meta)
      VALUES(10,1,'2026-12-05','{"evidenceUrl":"https://example.test/retained-proof"}');`);
    await dashboardUp({ context });
    assert.equal((await dashboardVerify({ context })).ok, true);
    const legacy = (await client.query('SELECT id,meta FROM am_task_logs ORDER BY id')).rows;
    assert.equal(legacy.length, 2, 'Legacy duplicate records are preserved');
    assert.equal(legacy[0].meta.legacyRecurringDuplicateOf, undefined, 'The original task keeps its recurring identity');
    assert.equal(legacy[1].meta.legacyRecurringDuplicateOf, legacy[0].id, 'Duplicate history records its canonical task');
    assert.equal(legacy[1].meta.evidenceUrl, 'https://example.test/retained-proof', 'Duplicate evidence remains unchanged');
    await client.query('SAVEPOINT duplicate_after_legacy_upgrade');
    await assert.rejects(client.query("INSERT INTO am_task_logs(template_id,user_id,task_date,meta) VALUES(10,1,'2026-12-05','{}')"), /duplicate key/);
    await client.query('ROLLBACK TO SAVEPOINT duplicate_after_legacy_upgrade');
    await client.query('SAVEPOINT preserve_legacy_history');
    await assert.rejects(dashboardDown({ context }), /Preserve it/);
    await client.query('ROLLBACK TO SAVEPOINT preserve_legacy_history');
    await client.query("DELETE FROM am_task_logs WHERE meta ? 'legacyRecurringDuplicateOf'");
    await dashboardDown({ context });
    await client.query('SAVEPOINT preserve_history');
    await assert.rejects(down({ context }), /Preserve its history/);
    await client.query('ROLLBACK TO SAVEPOINT preserve_history');
    await client.query('DELETE FROM task_automation_items');
    await down({ context });
    assert.equal((await client.query("SELECT to_regclass('task_automation_items') AS table_name")).rows[0].table_name, null);
  } finally { await client.query('ROLLBACK').catch(() => {}); await client.end(); }
});
