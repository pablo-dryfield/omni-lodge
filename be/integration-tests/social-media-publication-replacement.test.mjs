/** Actual publication services and PostgreSQL. Synthetic customers; no transports. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import dotenv from 'dotenv';
import pg from 'pg';

test('publication replacement preserves one completion, rollback and concurrency', async t => {
  const file = process.env.SOCIAL_PUBLICATION_TEST_ENV_FILE || '.env.dev';
  const env = { ...(fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {}), ...process.env };
  const url = env.WORKSPACE_TEST_ADMIN_URL ? new URL(env.WORKSPACE_TEST_ADMIN_URL) : null;
  const connection = url ? { host: url.hostname, port: Number(url.port || 5432),
    user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }
    : { host: env.DB_HOST === 'localhost' ? '127.0.0.1' : env.DB_HOST,
      port: Number(env.DB_PORT || 5432), user: env.DB_USER, password: env.DB_PASSWORD };
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(connection.host), 'Loopback test PostgreSQL only');
  const name = 'omni_social_replacement_' + randomBytes(8).toString('hex');
  const admin = new pg.Client({ ...connection, database: 'postgres', ssl: false });
  let db, created = false;
  try {
    await admin.connect(); await admin.query(`CREATE DATABASE "${name}"`); created = true;
    Object.assign(process.env, { DB_HOST: connection.host, DB_PORT: String(connection.port),
      DB_USER: connection.user, DB_PASSWORD: connection.password, DB_NAME: name, NODE_ENV: 'test',
      OMNILODGE_WORKSPACE_WORKER: 'true', DISABLE_OUTBOUND_MESSAGES: 'true',
      DISABLE_OUTBOUND_EMAIL: 'true', DISABLE_BACKGROUND_JOBS: 'true' });
    db = (await import('../src/config/database.ts')).default; await db.authenticate();
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const Content = (await import('../src/models/SocialMediaContent.ts')).default;
    const Log = (await import('../src/models/AssistantManagerTaskLog.ts')).default;
    const Template = (await import('../src/models/AssistantManagerTaskTemplate.ts')).default;
    const Audit = (await import('../src/models/AuditLog.ts')).default;
    const service = await import('../src/services/socialMediaPublishTaskService.ts');
    await db.query(`CREATE TABLE users(id integer PRIMARY KEY); INSERT INTO users VALUES(7),(8);
      CREATE TABLE am_task_assignments(id integer PRIMARY KEY);
      CREATE TABLE staff_payout_ledgers(id serial PRIMARY KEY,staff_user_id integer,paid_amount_minor integer,range_end date);
      CREATE TABLE staff_payout_collection_logs(id serial PRIMARY KEY,staff_profile_id integer,direction text,amount_minor integer,range_start date,range_end date,note text);
      CREATE TABLE volunteer_fund_entries(id serial PRIMARY KEY,attributed_staff_user_id integer,entry_type text,amount_minor bigint,period_start date,period_end date,reversal_of_entry_id bigint);`);
    await Template.sync(); await Log.sync(); await Content.sync(); await Audit.sync();
    await t.test('migration adds withdrawal history without altering publications and retains it on rollback', async () => {
      await db.getQueryInterface().removeColumn('social_media_contents', 'publication_withdrawal');
      await db.query("INSERT INTO social_media_contents(title,idea,created_at,updated_at) VALUES('Existing post','Synthetic only',now(),now())");
      const migration = await import('../src/migrations/202612190002-social-publication-withdrawal.ts');
      await migration.up({ context: db.getQueryInterface() });
      const [rows] = await db.query('SELECT title,publication_withdrawal FROM social_media_contents');
      assert.deepEqual(rows, [{ title: 'Existing post', publication_withdrawal: null }]);
      const history = { taskLogId: 71, replacementContentId: 302, reason: 'Synthetic withdrawal history',
        withdrawnAt: '2026-12-19T18:00:00.000Z', withdrawnBy: 7 };
      await db.query('UPDATE social_media_contents SET publication_withdrawal=CAST(:history AS jsonb)', { replacements: { history: JSON.stringify(history) } });
      await migration.down({ context: db.getQueryInterface() });
      assert.ok((await db.getQueryInterface().describeTable('social_media_contents')).publication_withdrawal);
      assert.deepEqual((await db.query('SELECT publication_withdrawal FROM social_media_contents'))[0][0].publication_withdrawal, history);
    });
    await db.query(`CREATE UNIQUE INDEX social_media_contents_published_task_log_id_uq ON social_media_contents(published_task_log_id);
      CREATE UNIQUE INDEX am_task_logs_unique_per_user ON am_task_logs(template_id,user_id,task_date)`);
    const oldAt = new Date('2026-12-19T17:00:00.000Z'), now = new Date('2026-12-19T18:00:00.000Z');
    const links = { instagram: 'https://instagram.com/p/synthetic', tiktok: 'https://tiktok.com/@synthetic/video/2' };
    const fixture = async (reopened = false) => {
      await db.query('TRUNCATE social_media_contents,am_task_logs,am_task_templates,audit_logs,staff_payout_ledgers RESTART IDENTITY CASCADE');
      const template = await Template.create({ name: 'Publish synthetic post', scheduleConfig: { completeOnSocialMediaPublish: true } });
      const log = await Log.create({ templateId: template.id, userId: 7, taskDate: '2026-12-19', meta: { completeOnSocialMediaPublish: true, points: 2 } });
      const previous = await Content.create({ title: 'Withdrawn synthetic video', idea: 'Synthetic only', status: 'ready', createdBy: 7 });
      const content = await Content.create({ title: 'Synthetic replacement', idea: 'Synthetic only', status: 'ready', createdBy: 7 });
      await db.transaction(async transaction => {
        await service.completeTaskForSocialMediaPublication({ content: previous, actorId: 7, publishedAt: oldAt, platformLinks: links, transaction });
        await previous.update({ status: 'archived', publishedTaskLogId: log.id, publishedAt: oldAt, publishedBy: 7, platformLinks: links }, { transaction });
      });
      if (reopened) {
        await log.reload(); await log.update({ status: 'pending', completedAt: null, meta: { ...log.meta, socialMediaContentId: content.id } });
      }
      return { log, previous, content };
    };
    const replace = async (f, target = f.content, fail = false) => db.transaction(async transaction => {
      const content = await Content.findByPk(target.id, { transaction, lock: transaction.LOCK.UPDATE });
      const previousContent = await Content.findByPk(f.previous.id, { transaction, lock: transaction.LOCK.UPDATE });
      const completion = await service.replaceWithdrawnSocialMediaPublication({ content, previousContent, actorId: 7,
        publishedAt: now, platformLinks: links, expectedPublishedAt: oldAt.toISOString(),
        reason: 'Manager requested removal of unsuitable clips.', transaction });
      await content.update({ status: 'published', publishedAt: now, publishedBy: 7, platformLinks: links, publishedTaskLogId: completion.taskLogId }, { transaction });
      if (fail) throw new Error('synthetic downstream failure');
      return completion;
    });
    await t.test('ordinary reuse returns an actionable conflict', async () => {
      const f = await fixture(true);
      await assert.rejects(db.transaction(transaction => service.completeTaskForSocialMediaPublication({
        content: f.content, actorId: 7, publishedAt: now, platformLinks: links, transaction })), /Replace a withdrawn post/);
      assert.equal((await Content.findByPk(f.previous.id)).publishedTaskLogId, f.log.id);
    });
    await t.test('downstream failure rolls back withdrawal, evidence and audit', async () => {
      const f = await fixture(true);
      await assert.rejects(replace(f, f.content, true), /synthetic downstream failure/);
      const previous = await Content.findByPk(f.previous.id);
      assert.equal(previous.publicationWithdrawal, null); assert.equal(previous.publishedTaskLogId, f.log.id);
      assert.equal((await Content.findByPk(f.content.id)).status, 'ready');
      assert.equal((await Log.findByPk(f.log.id)).meta.socialMediaPublicationSnapshot.contentId, f.previous.id);
      assert.equal(await Audit.count(), 0);
    });
    await t.test('repairs reopened tasks while preserving one credit and original history', async () => {
      const f = await fixture(true), result = await replace(f);
      const previous = await Content.findByPk(f.previous.id), log = await Log.findByPk(f.log.id);
      assert.equal(result.taskLogId, f.log.id); assert.equal(previous.publishedTaskLogId, null);
      assert.equal(previous.publishedAt.toISOString(), oldAt.toISOString()); assert.deepEqual(previous.platformLinks, links);
      assert.equal(previous.publicationWithdrawal.replacementContentId, f.content.id);
      assert.equal(await Log.count({ where: { status: 'completed' } }), 1); assert.equal(log.meta.points, 2);
      assert.equal(log.meta.socialMediaPublicationSnapshot.contentId, f.content.id);
      assert.equal(log.meta.socialMediaWithdrawnPublications[0].contentId, f.previous.id);
      assert.equal(await Audit.count(), 1);
      await assert.rejects(replace(f), /cannot be replaced/); assert.equal(await Audit.count(), 1);
    });
    await t.test('competing replacements produce exactly one winner', async () => {
      const f = await fixture();
      const other = await Content.create({ title: 'Competing replacement', idea: 'Synthetic only', status: 'ready', createdBy: 7 });
      const results = await Promise.allSettled([replace(f), replace(f, other)]);
      assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
      assert.equal(results.filter(r => r.status === 'rejected').length, 1);
      assert.equal(await Log.count({ where: { status: 'completed' } }), 1);
      assert.equal(await Content.count({ where: { publishedTaskLogId: f.log.id } }), 1); assert.equal(await Audit.count(), 1);
    });
    await t.test('settled payout sources are protected', async () => {
      const f = await fixture();
      await db.query("INSERT INTO staff_payout_ledgers(staff_user_id,paid_amount_minor,range_end) VALUES(7,200,'2026-12-31')");
      await assert.rejects(replace(f), /already settled payout/);
      assert.equal((await Content.findByPk(f.previous.id)).publishedTaskLogId, f.log.id); assert.equal(await Audit.count(), 0);
    });
  } finally {
    await db?.close();
    if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
