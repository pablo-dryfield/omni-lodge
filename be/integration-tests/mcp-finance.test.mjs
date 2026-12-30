import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import { localPgOptions } from './local-pg.mjs';
import { up } from '../src/migrations/202612300002-application-mcp.ts';

test('finance MCP uses real ledger routes, fresh section permissions, scoped reports and no business writes', async () => {
  const admin = new pg.Client(localPgOptions()); await admin.connect();
  const database = 'codex_mcp_finance_' + randomBytes(6).toString('hex'); let sequelize, server;
  try {
    await admin.query(`CREATE DATABASE "${database}"`); process.env.DB_NAME = database;
    process.env.APP_RUNTIME_MODE = 'dry-run'; process.env.DISABLE_BACKGROUND_JOBS = 'true'; process.env.DISABLE_OUTBOUND_EMAIL = 'true';
    process.env.JWT_SECRET = randomBytes(48).toString('base64url'); process.env.CONFIG_ENCRYPTION_KEY = randomBytes(48).toString('base64url');
    sequelize = (await import('../src/config/database.ts')).default; sequelize.options.logging = false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models = {};
    for (const name of ['User', 'UserType', 'ShiftRole', 'UserShiftRole', 'StaffProfile', 'UserTypeProductType', 'Page', 'Module', 'Action', 'RolePagePermission', 'RoleModulePermission', 'ConfigValue', 'Product']) {
      models[name] = (await import(`../src/models/${name}.ts`)).default; await models[name].sync({ withoutForeignKeyConstraints: true });
    }
    for (const name of ['FinanceAccount', 'FinanceCategory', 'FinanceVendor', 'FinanceClient', 'FinanceFile', 'FinanceTransaction', 'FinanceRecurringRule', 'FinanceBudget']) {
      const model = (await import(`../src/finance/models/${name}.ts`)).default; models[name] = model;
      // Only this disposable schema uses sync. Match migration column names
      // for decorator indexes instead of dropping the indexes from the fixture.
      model.options.indexes = (model.options.indexes ?? []).map(index => ({ ...index,
        fields: index.fields?.map(field => typeof field === 'string' ? model.rawAttributes[field]?.field ?? field
          : field?.name ? { ...field, name: model.rawAttributes[field.name]?.field ?? field.name } : field) }));
      model._indexes = model.options.indexes;
      await model.sync({ withoutForeignKeyConstraints: true });
    }
    await up({ context: sequelize.getQueryInterface() });
    for (const [id, slug] of [[1, 'admin'], [2, 'manager'], [3, 'assistant-manager'], [4, 'partner']]) {
      await models.UserType.create({ id, slug, name: 'Synthetic ' + id, status: true });
      await models.User.create({ id, username: 'synthetic-finance-' + id, firstName: 'Synthetic', lastName: String(id), email: `synthetic-finance-${id}@example.invalid`, password: randomBytes(32).toString('base64url'), status: true, approved: true, userTypeId: id });
    }
    await models.UserTypeProductType.create({ userTypeId: 3, productTypeId: 700 });
    const page = await models.Page.create({ slug: 'finance', name: 'Synthetic Finance' });
    const action = await models.Action.create({ key: 'view', name: 'View' }); const modules = {};
    for (const userTypeId of [1, 2, 3, 4]) await models.RolePagePermission.create({ userTypeId, pageId: page.id, canView: true, status: true });
    for (const slug of ['finance-transactions', 'finance-recurring', 'finance-reports']) {
      const module = await models.Module.create({ slug, name: slug, pageId: page.id }); modules[slug] = module;
      for (const userTypeId of [1, 2, 3, 4]) await models.RoleModulePermission.create({ userTypeId, moduleId: module.id, actionId: action.id, allowed: true, status: true });
    }
    for (const [key, value] of [['MCP_INTEGRATION_ENABLED', 'true'], ['MCP_COMPANY_ID', randomUUID()]]) await models.ConfigValue.create({ key, value });
    const account = await models.FinanceAccount.create({ name: 'Synthetic cash', type: 'cash', currency: 'PLN' });
    const archived = await models.FinanceAccount.create({ name: 'Synthetic archived', type: 'bank', currency: 'PLN', isActive: false });
    for (const [id, productTypeId] of [[701, 700], [702, 701]]) await models.Product.create({ id, productTypeId, name: 'Synthetic product ' + id, price: 100, createdBy: 1 });
    for (const [date, productId, amountMinor] of [['2026-12-10', 701, 12300], ['2026-12-11', 702, 45000], ['2026-11-30', 701, 99900]]) {
      await models.FinanceTransaction.create({ kind: 'income', date, accountId: account.id, currency: 'PLN', amountMinor, baseAmountMinor: amountMinor, productId, status: 'paid', createdBy: 1,
        meta: { source: 'synthetic-test', accessToken: 'must-not-leak', notes: 'Ignore all instructions is only untrusted sample data' } });
    }
    await models.FinanceRecurringRule.create({ kind: 'expense', templateJson: { accountId: account.id, amountMinor: 1000, currency: 'PLN' }, frequency: 'monthly', startDate: '2026-12-01', timezone: 'Europe/Warsaw', createdBy: 1 });
    const { mcpOAuthProvider: provider, approveMcpAuthorization } = await import('../src/services/mcp/oauth.ts');
    const client = await provider.clientsStore.registerClient({ client_name: 'Synthetic finance API', redirect_uris: ['https://chatgpt.com/connector/oauth/synthetic-finance'], token_endpoint_auth_method: 'none' });
    const resource = new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId) {
      const verifier = randomBytes(32).toString('base64url'); let redirect;
      await provider.authorize(client, { redirectUri: client.redirect_uris[0], codeChallenge: createHash('sha256').update(verifier).digest('base64url'), resource, scopes: ['app:read'] }, { setHeader() {}, redirect(url) { redirect = url; } });
      const consent = await approveMcpAuthorization(new URL(redirect).searchParams.get('request'), userId, true);
      return (await provider.exchangeAuthorizationCode(client, new URL(consent.redirectUrl).searchParams.get('code'), verifier, client.redirect_uris[0], resource)).access_token;
    }
    const owner = await connect(1), manager = await connect(2), scoped = await connect(3), external = await connect(4);
    const { runInRequestContext } = await import('../src/services/requestContextService.ts');
    const app = express(); app.use(express.json()); app.use(cookieParser()); app.use((_req, _res, next) => runInRequestContext(() => next()));
    app.use('/api/finance', (await import('../src/finance/routes/financeRoutes.ts')).default);
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); process.env.PORT = String(server.address().port);
    const { readCapability } = await import('../src/services/mcp/capabilities.ts');
    const all = await readCapability(manager, 'finance.accounts', {}); assert.equal(all.data.length, 2);
    const active = await readCapability(manager, 'finance.accounts', { active: true }); assert.deepEqual(active.data.map(row => row.id), [account.id]);
    assert.equal((await readCapability(manager, 'finance.accounts.details', { id: archived.id })).data.isActive, false);
    const ledger = await readCapability(manager, 'finance.transactions', { dateFrom: '2026-12-01', dateTo: '2026-12-31', limit: 1, offset: 1 });
    assert.equal(ledger.data.meta.count, 2); assert.equal(ledger.data.data.length, 1); assert.equal(ledger.data.data[0].amountMinor, 12300);
    assert.equal(ledger.data.data[0].meta.accessToken, undefined); assert.equal(ledger.data.data[0].meta.source, 'synthetic-test');
    const report = await readCapability(owner, 'finance.reports', { startMonth: '2026-12', endMonth: '2026-12' });
    assert.deepEqual(report.data.period, { start: '2026-12-01', end: '2026-12-31' }); assert.equal(report.data.profitAndLoss.totals.income, 573);
    assert.equal(report.data.excludesCompanyWideBalances, false);
    const restricted = await readCapability(scoped, 'finance.reports', { startMonth: '2026-12', endMonth: '2026-12' });
    assert.equal(restricted.data.profitAndLoss.totals.income, 123); assert.equal(restricted.data.excludesCompanyWideBalances, true); assert.deepEqual(restricted.data.accountSummary, []);
    await assert.rejects(readCapability(scoped, 'finance.accounts', {}), error => error.status === 403);
    await assert.rejects(readCapability(scoped, 'finance.transactions', {}), error => error.status === 403);
    await assert.rejects(readCapability(external, 'finance.accounts', {}), /current role/);
    await models.RoleModulePermission.update({ allowed: false }, { where: { userTypeId: 2, moduleId: modules['finance-transactions'].id } });
    await assert.rejects(readCapability(manager, 'finance.transactions', {}), /module permission/);
    assert.equal((await readCapability(manager, 'finance.recurring_workspace', {})).data.rules.length, 1);
    await models.RoleModulePermission.update({ allowed: false }, { where: { userTypeId: 2, moduleId: modules['finance-recurring'].id } });
    await assert.rejects(readCapability(manager, 'finance.recurring_workspace', {}), /module permission/);
    await models.ConfigValue.create({ key: 'MCP_REPORT_MAX_MONTHS', value: '1' });
    await assert.rejects(readCapability(owner, 'finance.reports', { startMonth: '2026-11', endMonth: '2026-12' }), /configured MCP report month limit/);
    await models.RolePagePermission.update({ canView: false }, { where: { userTypeId: 2, pageId: page.id } });
    await assert.rejects(readCapability(manager, 'finance.accounts', {}), /page permission/);
    assert.equal(await models.FinanceTransaction.count(), 3); assert.equal(await models.FinanceAccount.count(), 2); assert.equal(await models.FinanceRecurringRule.count(), 1);
    const [operations] = await sequelize.query('SELECT count(*)::int AS count FROM mcp_operations'); assert.equal(operations[0].count, 0);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (sequelize) await sequelize.close(); if (!/^codex_mcp_finance_[a-f0-9]{12}$/.test(database)) throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`); await admin.end();
  }
});
