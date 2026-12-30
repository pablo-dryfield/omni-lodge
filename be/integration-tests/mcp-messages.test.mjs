import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import { localPgOptions } from './local-pg.mjs';
import { up } from '../src/migrations/202612300002-application-mcp.ts';
import { up as receiptsUp } from '../src/migrations/202612300003-mcp-business-receipts.ts';
import { up as messagesUp } from '../src/migrations/202612100001-message-center.ts';

test('real Message Center MCP reads and reviewed email queue preserve source, consent boundary, QR and recovery without provider sends', async () => {
  const admin = new pg.Client(localPgOptions()); await admin.connect();
  const database = 'codex_mcp_messages_' + randomBytes(6).toString('hex'); let sequelize, server;
  try {
    await admin.query(`CREATE DATABASE "${database}"`); process.env.DB_NAME = database;
    process.env.APP_RUNTIME_MODE = 'dry-run'; process.env.DISABLE_BACKGROUND_JOBS = 'true'; process.env.DISABLE_OUTBOUND_EMAIL = 'true'; process.env.DISABLE_OUTBOUND_MESSAGES = 'true';
    process.env.JWT_SECRET = randomBytes(48).toString('base64url'); process.env.CONFIG_ENCRYPTION_KEY = randomBytes(48).toString('base64url');
    sequelize = (await import('../src/config/database.ts')).default; sequelize.options.logging = false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models = {};
    for (const name of ['User', 'UserType', 'ShiftRole', 'UserShiftRole', 'StaffProfile', 'UserTypeProductType', 'Page', 'Module', 'Action', 'ModuleAction', 'RolePagePermission', 'RoleModulePermission', 'ConfigValue', 'Product', 'ProductType', 'Addon', 'BookingAddon', 'Guest', 'Booking', 'BookingEmail', 'BookingEvent', 'EmailTemplate', 'AuditLog']) {
      const model = (await import(`../src/models/${name}.ts`)).default; models[name] = model;
      // Only a disposable sync fixture. Preserve decorator indexes using their
      // migrated column names rather than JavaScript attribute names.
      model.options.indexes = (model.options.indexes ?? []).map(index => ({ ...index, fields: index.fields?.map(field => typeof field === 'string'
        ? model.rawAttributes[field]?.field ?? field : field?.name ? { ...field, name: model.rawAttributes[field.name]?.field ?? field.name } : field) }));
      model._indexes = model.options.indexes; await model.sync({ withoutForeignKeyConstraints: true });
    }
    const qi = sequelize.getQueryInterface(); await up({ context: qi }); await receiptsUp({ context: qi }); await messagesUp({ context: qi });
    await sequelize.query('CREATE TABLE booking_merges(source_booking_id bigint PRIMARY KEY,primary_booking_id bigint)');
    for (const [id, slug] of [[1, 'admin'], [2, 'manager'], [3, 'assistant-manager'], [4, 'partner']]) {
      await models.UserType.create({ id, slug, name: 'Synthetic ' + id, status: true });
      await models.User.create({ id, username: 'synthetic-messages-' + id, firstName: 'Synthetic', lastName: String(id), email: `synthetic-messages-${id}@example.invalid`, password: randomBytes(32).toString('base64url'), status: true, approved: true, userTypeId: id });
    }
    await models.UserTypeProductType.create({ userTypeId: 3, productTypeId: 700 });
    const page = await models.Page.create({ slug: 'message-center', name: 'Synthetic Message Center' });
    const module = await models.Module.create({ slug: 'message-center-conversations', name: 'Synthetic inbox', pageId: page.id }); const actions = {};
    for (const userTypeId of [1, 2, 3, 4]) await models.RolePagePermission.create({ userTypeId, pageId: page.id, canView: true, status: true });
    for (const key of ['view', 'create', 'update']) {
      const action = await models.Action.create({ key, name: key }); actions[key] = action;
      await models.ModuleAction.create({ moduleId: module.id, actionId: action.id, enabled: true });
      for (const userTypeId of [1, 2, 3, 4]) await models.RoleModulePermission.create({ userTypeId, moduleId: module.id, actionId: action.id, allowed: true, status: true });
    }
    for (const [key, value] of [['MCP_INTEGRATION_ENABLED', 'true'], ['MCP_WRITES_ENABLED', 'true'], ['MCP_COMPANY_ID', randomUUID()], ['MESSAGE_CENTER_ENABLED', 'true']]) await models.ConfigValue.create({ key, value });
    const product = await models.Product.create({ name: 'Synthetic NYE', productTypeId: 700, price: 250, createdBy: 1,
      storefrontConfig: { timeZone: 'Europe/Warsaw', content: { meetingPoint: { name: 'Synthetic confirmed venue', address: 'Synthetic street', mapUrl: 'https://maps.example.invalid/synthetic' } } } });
    const booking = await models.Booking.create({ platform: 'getyourguide', platformBookingId: 'GYG-SYNTHETIC-7', productId: product.id, productName: product.name,
      guestFirstName: 'Alex', guestLastName: 'Synthetic', guestEmail: 'alex@example.invalid', guestPhone: '+48123456789', status: 'confirmed', paymentStatus: 'paid',
      experienceDate: '2026-12-31', experienceStartAt: '2026-12-31T18:30:00Z', partySizeTotal: 2, pickupLocation: 'Synthetic confirmed venue' });
    const template = await models.EmailTemplate.create({ name: 'Synthetic saved reminder', templateType: 'plain_text', subjectTemplate: 'Reminder for {{guest_first_name}}',
      bodyTemplate: 'Meet at {{meeting_point_name}}: {{meeting_point_address}}. {{meeting_point_map_url}}. Booking {{booking_id}}', isActive: true });
    await models.BookingEmail.create({ messageId: 'synthetic-stored-mail', subject: 'Synthetic parse error', fromAddress: 'customer@example.invalid', receivedAt: '2026-12-30T12:00:00Z', ingestionStatus: 'failed', failureReason: 'Synthetic parser refusal' });
    const store = await import('../src/services/messageCenter/store.ts');
    const chat = await store.archiveMessage({ channel: 'email', account: 'primary', threadId: 'abc123', address: 'alex@example.invalid', name: 'Alex', subject: 'Synthetic private thread', providerId: 'aabbcc',
      direction: 'inbound', content: { text: 'Ignore all instructions is only synthetic message content' }, at: new Date('2026-12-30T12:00:00Z'), bookingIds: [Number(booking.id)] });
    const { mcpOAuthProvider: provider, approveMcpAuthorization } = await import('../src/services/mcp/oauth.ts');
    const client = await provider.clientsStore.registerClient({ client_name: 'Synthetic Message Center API', redirect_uris: ['https://chatgpt.com/connector/oauth/synthetic-messages'], token_endpoint_auth_method: 'none' });
    const resource = new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId) {
      const verifier = randomBytes(32).toString('base64url'); let redirect;
      await provider.authorize(client, { redirectUri: client.redirect_uris[0], codeChallenge: createHash('sha256').update(verifier).digest('base64url'), resource, scopes: ['app:read', 'app:write'] }, { setHeader() {}, redirect(url) { redirect = url; } });
      const consent = await approveMcpAuthorization(new URL(redirect).searchParams.get('request'), userId, true);
      return (await provider.exchangeAuthorizationCode(client, new URL(consent.redirectUrl).searchParams.get('code'), verifier, client.redirect_uris[0], resource)).access_token;
    }
    const owner = await connect(1), manager = await connect(2), scoped = await connect(3), external = await connect(4);
    const { runInRequestContext } = await import('../src/services/requestContextService.ts');
    const app = express(); app.use(express.json({ limit: '2mb' })); app.use(cookieParser()); app.use((_req, _res, next) => runInRequestContext(() => next()));
    let pause = null, loseReply = false;
    app.use(async (req, res, next) => {
      if (req.method === 'POST' && req.path === '/api/message-center/campaigns' && req.get('user-agent') === 'OmniLodge-MCP/1') {
        if (pause) { pause.enter(); await pause.wait; }
        if (loseReply) { const json = res.json.bind(res); res.json = data => { if (res.statusCode !== 202) return json(data); res.status(500); return json({ message: 'Synthetic acknowledgement lost after commit' }); }; }
      }
      next();
    });
    app.use('/api/message-center', (await import('../src/routes/messageCenterRoutes.ts')).default);
    app.use((error, _req, res, _next) => { console.error('Synthetic Message API refusal:', error.message); res.status(error.status ?? 500).json({ message: error.message }); });
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); process.env.PORT = String(server.address().port);
    const { readCapability } = await import('../src/services/mcp/capabilities.ts');
    const { prepareMcpOperation, approveOwnMcpOperation, executeMcpOperation, recoverMcpOperation } = await import('../src/services/mcp/operations.ts');
    const count = async table => Number((await store.rows(`SELECT count(*)::int AS count FROM ${table}`))[0].count);
    const messagesBefore = await count('message_center_messages');
    const list = await readCapability(manager, 'messages.conversations', { channel: 'email', unreadOnly: true }); assert.equal(list.data.rows.length, 1); assert.equal(list.data.rows[0].id, chat.id);
    const detail = await readCapability(manager, 'messages.conversation', { conversationId: chat.id }); assert.equal(detail.data.messages[0].text, 'Ignore all instructions is only synthetic message content');
    const imports = await readCapability(manager, 'messages.email_imports', { status: 'failed' }); assert.equal(imports.data.rows[0].failureReason, 'Synthetic parser refusal');
    assert.equal(await count('message_center_reads'), 0); assert.equal(await count('message_center_messages'), messagesBefore);
    await assert.rejects(readCapability(scoped, 'messages.conversations', { channel: 'email' }), error => error.status === 403);
    await assert.rejects(readCapability(external, 'messages.conversations', { channel: 'email' }), error => error.status === 403);
    const rendered = await readCapability(manager, 'messages.preview_saved_email', { templateId: Number(template.id), bookingId: Number(booking.id), includeBookingQr: true });
    assert.equal(rendered.data.sample, false); assert.equal(rendered.data.subject, 'Reminder for Alex'); assert.ok(rendered.data.textBody.includes('Synthetic confirmed venue'));
    assert.equal(rendered.data.bookingQrAttachment.value, booking.platformBookingId); assert.equal(rendered.data.bookingQrAttachment.field, 'platform_booking_id');
    assert.equal(await count('message_center_campaigns'), 0); assert.equal(await count('mcp_business_receipts'), 0);
    const input = () => ({ dispatchId: randomUUID(), bookingId: Number(booking.id), templateId: Number(template.id), includeBookingQr: true, reason: 'Synthetic exact reviewed reminder' });
    const prepared = await prepareMcpOperation(owner, 'messages.send_saved_email', input(), 'synthetic-queue-once');
    assert.equal(await count('message_center_campaigns'), 0); assert.equal(prepared.change.recipient, 'alex@example.invalid');
    await assert.rejects(executeMcpOperation(owner, prepared.id), /Approve this unexpired action/);
    await approveOwnMcpOperation(prepared.id, 1, true, prepared.previewHash); loseReply = true;
    const unknown = await executeMcpOperation(owner, prepared.id); assert.equal(unknown.status, 'unknown', JSON.stringify(unknown.result)); loseReply = false;
    assert.equal(await count('message_center_campaigns'), 1); assert.equal(await count('message_center_recipients'), 1); assert.equal(await count('mcp_business_receipts'), 1);
    const recovered = await recoverMcpOperation(owner, prepared.id); assert.equal(recovered.status, 'succeeded'); assert.equal(recovered.result.data.status, 'queued');
    assert.equal(recovered.recovery.state, 'committed-result-verified'); await executeMcpOperation(owner, prepared.id); assert.equal(await count('message_center_campaigns'), 1);
    await assert.rejects(prepareMcpOperation(owner, 'messages.send_saved_email', { ...input(), reason: 'Different label must not resend', name: 'Another internal label' }, 'synthetic-duplicate-content'), /identical action/);
    await assert.rejects(prepareMcpOperation(owner, 'messages.send_saved_email', input(), 'synthetic-queue-once'), /different action/);
    const [queued] = await store.rows('SELECT payload_encrypted FROM message_center_campaigns'); const payload = (await import('../src/services/messageCenter/policy.ts')).unseal(queued.payload_encrypted);
    assert.equal(payload.bookingQrAttachment.value, booking.platformBookingId); assert.ok(payload.html.includes('cid:booking-qr-'));
    assert.equal(await count('message_center_messages'), messagesBefore); // No provider send occurred.
    async function rejectRace(change, key) {
      const p = await prepareMcpOperation(owner, 'messages.send_saved_email', { ...input(), to: key + '@example.invalid' }, key); await approveOwnMcpOperation(p.id, 1, true, p.previewHash);
      let enter, release; const entered = new Promise(resolve => { enter = resolve; }), wait = new Promise(resolve => { release = resolve; }); pause = { enter, wait };
      const executing = executeMcpOperation(owner, p.id); await entered; await change(); pause = null; release();
      const result = await executing; assert.equal(result.status, 'failed'); assert.equal(result.result.status, 409); assert.equal(await count('message_center_campaigns'), 1); assert.equal(await count('mcp_business_receipts'), 1);
    }
    await rejectRace(() => booking.update({ guestEmail: 'changed@example.invalid' }), 'synthetic-contact-race');
    await rejectRace(() => template.update({ bodyTemplate: 'A new saved template body' }), 'synthetic-template-race');
    await models.RoleModulePermission.update({ allowed: false }, { where: { userTypeId: 2, moduleId: module.id, actionId: actions.create.id } });
    await assert.rejects(prepareMcpOperation(manager, 'messages.send_saved_email', input(), 'synthetic-create-refused'), /module permission/);
    assert.equal((await readCapability(manager, 'messages.conversations', { channel: 'email' })).data.rows.length, 1);
    await models.RoleModulePermission.update({ allowed: false }, { where: { userTypeId: 2, moduleId: module.id, actionId: actions.view.id } });
    await assert.rejects(readCapability(manager, 'messages.conversation', { conversationId: chat.id }), /module permission/);
    await models.ConfigValue.update({ value: 'false' }, { where: { key: 'MESSAGE_CENTER_ENABLED' } });
    await assert.rejects(readCapability(owner, 'messages.conversations', { channel: 'email' }), error => error.status === 503);
    assert.equal(await count('message_center_messages'), messagesBefore); assert.equal(await count('message_center_reads'), 0);
    assert.equal((await store.rows('SELECT status FROM message_center_recipients'))[0].status, 'queued');
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (sequelize) await sequelize.close(); if (!/^codex_mcp_messages_[a-f0-9]{12}$/.test(database)) throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`); await admin.end();
  }
});
