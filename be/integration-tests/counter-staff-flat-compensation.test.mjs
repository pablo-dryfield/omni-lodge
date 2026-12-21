import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

test('dated counter flat earnings replace the old pool, route volunteers, and preserve last year', {
  skip: !process.env.PAYOUT_REPORT_TEST_DATABASE,
}, async () => {
  assert.equal(process.env.DB_NAME, process.env.PAYOUT_REPORT_TEST_DATABASE);
  assert.match(process.env.DB_NAME, /^omnilodge_(ci|payout_[a-z0-9_]+)$/);
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST));
  Object.assign(process.env, { DISABLE_OUTBOUND_EMAIL: 'true', DISABLE_OUTBOUND_MESSAGES: 'true',
    DISABLE_BACKGROUND_JOBS: 'true', OMNILODGE_WORKSPACE_WORKER: 'true', JWT_SECRET: `synthetic-flat-${randomUUID()}` });
  const db = (await import('../dist/config/database.js')).default;
  (await import('../dist/models/defineAssociations.js')).defineAssociations();
  const model = async name => (await import(`../dist/models/${name}.js`)).default;
  const [User, Profile, Period, Component, Assignment, Rule, Ledger, Currency, Product, ProductType,
    Counter, CounterUser, Metric, Channel, Method] = await Promise.all(['User', 'StaffProfile',
    'StaffProfileTypePeriod', 'CompensationComponent', 'CompensationComponentAssignment',
    'CompensationSettlementRule', 'StaffPayoutLedger', 'Currency', 'Product', 'ProductType',
    'Counter', 'CounterUser', 'CounterChannelMetric', 'Channel', 'PaymentMethod'].map(model));
  const Fund = (await import('../dist/finance/models/VolunteerFund.js')).default;
  const { getCommissionByDateRange } = await import('../dist/controllers/reportController.js');
  const suffix = randomUUID(), users = [], components = [], counters = [];
  let fund, product, productType, method, channel;
  const makeUser = async (label, staffType) => {
    const user = await User.create({ username: `flat-${label}-${suffix}`, firstName: 'Flat fixture', lastName: label,
      email: `flat-${label}-${suffix}@example.invalid`, password: 'synthetic-not-a-login',
      createdAt: new Date('2025-01-01T12:00Z') });
    users.push(user);
    await Profile.create({ userId: user.id, staffType, active: true });
    await Period.create({ userId: user.id, staffType, effectiveStart: '2025-01-01' });
    return user;
  };
  const makeComponent = async (label, config, category = 'commission', calculationMethod = 'flat') => {
    const c = await Component.create({ name: `Flat fixture ${label} ${suffix}`, slug: `flat-${label}-${suffix}`,
      category, calculationMethod, currencyCode: 'PLN', config }); components.push(c); return c;
  };
  const report = async date => {
    let status = 200, body;
    await getCommissionByDateRange({ query: { startDate: date, endDate: date },
      authContext: { id: users[0].id, roleSlug: 'owner' }, staffPayoutAccessScope: 'all' }, {
      status(value) { status = value; return this; }, json(value) { body = value; return this; }, setHeader() {},
    });
    assert.equal(status, 200, JSON.stringify(body));
    return new Map(body[0].data.filter(s => users.some(u => u.id === s.userId)).map(s => [s.userId, s]));
  };
  try {
    await db.authenticate();
    await Currency.findOrCreate({ where: { code: 'PLN' }, defaults: { name: 'Polish Zloty', exchangeRateToPln: 1 } });
    const actor = await makeUser('managing', 'manager');
    const guide = await makeUser('guide', 'long_term');
    const volunteer = await makeUser('volunteer', 'volunteer');
    const leader = await makeUser('leading', 'assistant_manager');
    fund = await Fund.create({ name: `Flat fixture fund ${suffix}`, slug: `flat-fixture-${suffix}`,
      currency: 'PLN', isActive: true });
    for (const user of users) await Rule.create({ targetScope: 'user', userId: user.id, matchKind: 'default',
      destination: user.id === volunteer.id ? 'volunteer_fund' : 'staff_vendor',
      fundId: user.id === volunteer.id ? fund.id : null });
    productType = await ProductType.create({ name: `Flat fixture type ${suffix}`, createdBy: actor.id });
    product = await Product.create({ name: `Flat fixture NYE ${suffix}`, productTypeId: productType.id,
      price: 500, createdBy: actor.id });
    method = await Method.create({ name: `Flat fixture method ${suffix}` });
    channel = await Channel.create({ name: `Flat fixture channel ${suffix}`, description: 'Synthetic',
      apiKey: 'synthetic', apiSecret: 'synthetic', paymentMethodId: method.id, createdBy: actor.id });
    await makeComponent('legacy', { guideCommission: { products: [{ productId: product.id, rate: 17.86 }] } }, 'commission', 'per_unit');
    const guiding = await makeComponent('guiding', { counterStaffFlat: { productIds: [product.id],
      roles: ['guide'], excludedUserIds: [actor.id], excludedRoles: ['assistant_manager'], replaceGuideCommission: true } });
    const leading = await makeComponent('leading', { counterStaffFlat: { productIds: [product.id],
      roles: ['assistant_manager'], excludedUserIds: [actor.id] } }, 'incentive');
    const managing = await makeComponent('managing', {}, 'base');
    for (const [component, amount] of [[guiding, 400], [leading, 200]]) await Assignment.create({
      componentId: component.id, targetScope: 'global', effectiveStart: '2026-12-31',
      effectiveEnd: '2026-12-31', baseAmount: amount, unitAmount: 0 });
    await Assignment.create({ componentId: managing.id, targetScope: 'user', userId: actor.id,
      effectiveStart: '2026-12-31', effectiveEnd: '2026-12-31', baseAmount: 1700 });
    for (const date of ['2025-12-31', '2026-12-31']) {
      const counter = await Counter.create({ date, productId: product.id, userId: actor.id,
        status: 'final', createdBy: actor.id }); counters.push(counter);
      await CounterUser.bulkCreate([guide, volunteer].map(u => ({ counterId: counter.id,
        userId: u.id, role: 'guide', createdBy: actor.id })).concat([leader, actor].map(u => ({
        counterId: counter.id, userId: u.id, role: 'assistant_manager', createdBy: actor.id }))));
      await Metric.bulkCreate(['booked', 'attended'].map(tallyType => ({ counterId: counter.id,
        channelId: channel.id, kind: 'people', tallyType, qty: 100 })));
    }
    const previous = await report('2025-12-31');
    for (const user of users) {
      assert.equal(previous.get(user.id).totalCommission, 446.5);
      assert.equal(previous.get(user.id).componentTotals.some(c => [guiding.id, leading.id, managing.id].includes(c.componentId)), false);
    }
    const current = await report('2026-12-31');
    for (const user of users) assert.equal(current.get(user.id).totalCommission, 0);
    assert.equal(current.get(guide.id).personalPayableTotal, 400);
    assert.equal(current.get(volunteer.id).personalPayableTotal, 0);
    assert.equal(current.get(volunteer.id).volunteerFundAllocationTotal, 400);
    assert.equal(current.get(leader.id).personalPayableTotal, 200);
    assert.equal(current.get(actor.id).personalPayableTotal, 1700);
    for (const user of [guide, volunteer]) {
      const row = current.get(user.id);
      assert.equal(row.productTotals.find(p => p.productId === product.id).componentTotals.find(c => c.componentId === guiding.id).amount, 400);
      assert.deepEqual(row.componentTotals.find(c => c.componentId === guiding.id).earningBreakdown,
        [{ date: '2026-12-31', amount: 400 }]);
    }
    // Guest changes do not change a flat daily entitlement.
    await Metric.update({ qty: 3 }, { where: { counterId: counters[1].id } });
    const amended = await report('2026-12-31');
    assert.equal(amended.get(guide.id).personalPayableTotal, 400);
    assert.equal(amended.get(leader.id).personalPayableTotal, 200);
    assert.equal(amended.get(volunteer.id).volunteerFundAllocationTotal, 400);
  } finally {
    const ids = users.map(u => u.id), componentIds = components.map(c => c.id), counterIds = counters.map(c => c.id);
    if (counterIds.length) { await Metric.destroy({ where: { counterId: counterIds } });
      await CounterUser.destroy({ where: { counterId: counterIds } }); await Counter.destroy({ where: { id: counterIds } }); }
    if (componentIds.length) { await Assignment.destroy({ where: { componentId: componentIds } });
      await Component.destroy({ where: { id: componentIds } }); }
    if (ids.length) { await Ledger.destroy({ where: { staffUserId: ids } }); await Rule.destroy({ where: { userId: ids } });
      await Period.destroy({ where: { userId: ids } }); await Profile.destroy({ where: { userId: ids } }); }
    if (channel) await channel.destroy(); if (method) await method.destroy();
    if (product) await product.destroy(); if (productType) await productType.destroy();
    if (fund) await fund.destroy(); if (ids.length) await User.destroy({ where: { id: ids } });
    await db.close();
  }
});
