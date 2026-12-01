import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

test('review credit changes keep closed payout reports readable and reconcile without rewriting payments', {
  skip: !process.env.PAYOUT_REPORT_TEST_DATABASE,
}, async () => {
  assert.equal(process.env.DB_NAME, process.env.PAYOUT_REPORT_TEST_DATABASE);
  assert.match(process.env.DB_NAME, /^omnilodge_(ci|payout_[a-z0-9_]+)$/);
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(process.env.DB_HOST), 'A loopback disposable database is required');
  process.env.DISABLE_OUTBOUND_EMAIL = 'true';
  process.env.DISABLE_BACKGROUND_JOBS = 'true';
  process.env.OMNILODGE_WORKSPACE_WORKER = 'true';
  process.env.JWT_SECRET = `synthetic-payout-regression-${randomUUID()}`;
  const db = (await import('../dist/config/database.js')).default;
  (await import('../dist/models/defineAssociations.js')).defineAssociations();
  const model = async name => (await import(`../dist/models/${name}.js`)).default;
  const [User, Profile, Period, Component, Assignment, Rule, Credit, Ledger, Collection, Currency, Audit] = await Promise.all(
    ['User', 'StaffProfile', 'StaffProfileTypePeriod', 'CompensationComponent', 'CompensationComponentAssignment',
      'CompensationSettlementRule', 'ReviewManualCredit', 'StaffPayoutLedger', 'StaffPayoutCollectionLog', 'Currency', 'AuditLog'].map(model));
  const Account = (await import('../dist/finance/models/FinanceAccount.js')).default;
  const Finance = (await import('../dist/finance/models/FinanceTransaction.js')).default;
  const Fund = (await import('../dist/finance/models/VolunteerFund.js')).default;
  const FundEntry = (await import('../dist/finance/models/VolunteerFundEntry.js')).default;
  const { getCommissionByDateRange } = await import('../dist/controllers/reportController.js');
  const { reconcileStaffPayoutLedger } = await import('../dist/controllers/staffPayoutController.js');
  const suffix = randomUUID(), users = [], components = [], accounts = [], transactions = [], funds = [];
  const invoke = async (handler, request, expectedStatus = 200) => {
    let status = 200, body;
    await handler({ ...request, authContext: { id: users[0].id, roleSlug: 'owner' }, staffPayoutAccessScope: 'all' }, {
      status(value) { status = value; return this; }, json(value) { body = value; return this; }, setHeader() {},
    });
    assert.equal(status, expectedStatus, JSON.stringify(body));
    return body;
  };
  const makeUser = async label => {
    const user = await User.create({ username: `payout-${label}-${suffix}`, firstName: 'Payout Fixture', lastName: label,
      email: `${label}-${suffix}@example.invalid`, password: 'synthetic-not-a-login', createdAt: new Date('2026-01-01T12:00Z') });
    users.push(user); await Profile.create({ userId: user.id, staffType: 'volunteer', active: true }); return user;
  };
  try {
    await db.authenticate();
    await Currency.findOrCreate({ where: { code: 'PLN' }, defaults: { name: 'Polish Zloty', exchangeRateToPln: 1 } });
    const actor = await makeUser('actor');
    const account = await Account.create({ name: `Payout fixture ${suffix}`, type: 'cash', currency: 'PLN' }); accounts.push(account.id);
    for (const month of ['2026-09', '2026-10']) {
      const start = `${month}-01`, end = `${month}-${month.endsWith('09') ? '30' : '31'}`;
      const affected = await makeUser(`affected-${month}`), healthy = await makeUser(`healthy-${month}`);
      await Period.bulkCreate([
        { userId: affected.id, staffType: 'volunteer', effectiveStart: start, effectiveEnd: `${month}-07` },
        { userId: affected.id, staffType: 'volunteer', effectiveStart: `${month}-08`, effectiveEnd: null },
        { userId: healthy.id, staffType: 'volunteer', effectiveStart: start, effectiveEnd: null },
      ]);
      const component = await Component.create({ name: `Reviews fixture ${month}`, slug: `review-fixture-${month}-${suffix}`,
        category: 'review', calculationMethod: 'per_unit', config: { reviewPayout: { rate: 10, minReviews: 1, maxReviews: 15 } }, currencyCode: 'PLN' });
      components.push(component.id);
      for (const user of [affected, healthy]) {
        await Assignment.create({ componentId: component.id, targetScope: 'user', userId: user.id });
        await Rule.create({ targetScope: 'user', userId: user.id, matchKind: 'component', componentId: component.id, destination: 'staff_vendor' });
      }
      const early = await Credit.create({ userId: affected.id, category: 'staff', platform: 'manual', date: `${month}-06`, credit: '4.25', createdBy: actor.id });
      const late = await Credit.create({ userId: affected.id, category: 'staff', platform: 'manual', date: `${month}-09`, credit: '10.75', createdBy: actor.id });
      await Credit.create({ userId: healthy.id, category: 'staff', platform: 'manual', date: `${month}-09`, credit: '15', createdBy: actor.id });
      const query = { startDate: start, endDate: end };
      const initial = (await invoke(getCommissionByDateRange, { query }))[0].data.find(s => s.userId === affected.id);
      assert.equal(initial.personalPayableTotal, 150);
      const sources = initial.settlementSources.filter(s => s.componentId === component.id).sort((a,b) => a.earningStart.localeCompare(b.earningStart));
      assert.deepEqual(sources.map(s => s.amount), [42.5, 107.5]);
      for (const source of sources) {
        const finance = await Finance.create({ kind: 'expense', date: end, accountId: account.id, currency: 'PLN',
          amountMinor: Math.round(source.amount * 100), baseAmountMinor: Math.round(source.amount * 100), status: 'paid', createdBy: actor.id,
          description: 'Synthetic review payment', meta: { source: 'staff-payments', sourceKey: 'compensation_component', componentId: component.id,
            segmentKey: source.segmentKey, staffUserId: affected.id, rangeStart: start, rangeEnd: end } });
        transactions.push(finance.id);
        await Collection.create({ staffProfileId: affected.id, direction: 'payable', currencyCode: 'PLN', amountMinor: finance.amountMinor,
          rangeStart: start, rangeEnd: end, financeTransactionId: finance.id, createdBy: actor.id });
      }
      const paidBefore = await Collection.findAll({ where: { staffProfileId: affected.id }, raw: true });
      const financeBefore = await Finance.findAll({ where: { id: transactions }, raw: true });
      await early.update({ credit: '4.75' }); await late.update({ credit: '10.25' });
      const report = (await invoke(getCommissionByDateRange, { query }))[0].data;
      const changed = report.find(s => s.userId === affected.id), other = report.find(s => s.userId === healthy.id);
      assert.equal(changed.paidAmount, 150); assert.equal(changed.personalPayableTotal, 150);
      assert.equal(changed.settlementReconciliationRequired, true);
      assert.equal(other.settlementReconciliationRequired, false); assert.equal(other.personalPayableTotal, 150);
      assert.ok(changed.settlementSources.every(s => s.settlementIntent === null));
      assert.deepEqual(changed.settlementSources.filter(s => s.componentId === component.id).sort((a,b) => a.earningStart.localeCompare(b.earningStart)).map(s=>s.amount), [47.5, 102.5]);
      const ledger = await Ledger.findOne({ where: { staffUserId: affected.id, rangeStart: start, rangeEnd: end } });
      await invoke(reconcileStaffPayoutLedger, { body: { staffUserId: affected.id, ledgerId: ledger.id, rangeStart: start,
        rangeEnd: end, reason: 'Reviewed corrected review credit dates', settlementSources: changed.settlementSources } });
      const reconciled = (await invoke(getCommissionByDateRange, { query }))[0].data.find(s => s.userId === affected.id);
      assert.equal(reconciled.settlementReconciliationRequired, false);
      assert.equal(reconciled.payouts.payableOutstanding, 0);
      assert.ok(reconciled.settlementSources.every(s => !s.settlementIntent));
      assert.deepEqual(await Collection.findAll({ where: { staffProfileId: affected.id }, raw: true }), paidBefore);
      assert.deepEqual(await Finance.findAll({ where: { id: transactions }, raw: true }), financeBefore);
      // An actual reduction still appears as a frozen historical discrepancy,
      // with no authority to make another payment from the affected row.
      await late.update({ credit: '1' });
      const reduced = (await invoke(getCommissionByDateRange, { query }))[0].data.find(s => s.userId === affected.id);
      assert.equal(reduced.settlementReconciliationRequired, true);
      assert.equal(reduced.paidAmount, 150);
      assert.ok(reduced.settlementSources.every(s => !s.settlementIntent));
    }
    const affected = users.find(user => user.lastName === 'affected-2026-10');
    const healthy = users.find(user => user.lastName === 'healthy-2026-10');
    await Credit.update({ credit: '10.25' }, { where: { userId: affected.id, date: '2026-10-09' } });
    const fund = await Fund.create({ name: `Historical fund ${suffix}`, slug: `historical-${suffix}`, currency: 'PLN' });
    funds.push(fund.id);
    const allocationOnly = await makeUser('allocation-only');
    const makeAllocation = async (user, amountMinor) => FundEntry.create({ fundId: fund.id, entryType: 'allocation', amountMinor,
      currency: 'PLN', entryDate: '2026-10-31', periodStart: '2026-10-01', periodEnd: '2026-10-31',
      description: 'Synthetic orphaned guide allocation', attributedStaffUserId: user.id, sourceKind: 'guide_commission', createdBy: actor.id });
    const allocation = await makeAllocation(affected, 40);
    const remainingAllocation = await makeAllocation(affected, 60);
    const otherAllocation = await makeAllocation(allocationOnly, 300);
    const ledgerBefore = (await Ledger.findOne({ where: { staffUserId: affected.id, rangeStart: '2026-10-01', rangeEnd: '2026-10-31' } })).get({ plain: true });
    const entriesBefore = await FundEntry.findAll({ where: { fundId: fund.id }, raw: true });
    const query = { startDate: '2026-10-01', endDate: '2026-10-31' };
    const report = (await invoke(getCommissionByDateRange, { query }))[0].data;
    const blocked = report.find(row => row.userId === affected.id);
    const orphanOnly = report.find(row => row.userId === allocationOnly.id);
    assert.equal(blocked.settlementAllocationReviewRequired, true);
    assert.equal(blocked.settlementReconciliationRequired, true);
    assert.match(blocked.settlementReconciliationMessage, new RegExp(`#${allocation.id}\\b`));
    assert.equal(blocked.volunteerFundAllocatedTotal, 1);
    assert.equal(blocked.volunteerFundOverallocatedTotal, 1);
    assert.ok(blocked.settlementSources.every(source => !source.settlementIntent));
    assert.equal(orphanOnly.settlementAllocationReviewRequired, true);
    assert.equal(orphanOnly.fullName, 'Payout Fixture allocation-only');
    assert.equal(orphanOnly.volunteerFundAllocatedTotal, 3);
    assert.equal(await Ledger.count({ where: { staffUserId: allocationOnly.id } }), 0);
    assert.equal(report.find(row => row.userId === healthy.id).settlementReconciliationRequired, false);
    assert.ok(report.find(row => row.userId === healthy.id).settlementSources.some(source => source.settlementIntent));
    await invoke(reconcileStaffPayoutLedger, { body: { staffUserId: affected.id, ledgerId: ledgerBefore.id,
      rangeStart: '2026-10-01', rangeEnd: '2026-10-31', reason: 'Must not bypass unresolved fund allocations',
      settlementSources: blocked.settlementSources } }, 409);
    await invoke(getCommissionByDateRange, { query });
    assert.deepEqual((await Ledger.findByPk(ledgerBefore.id)).get({ plain: true }), ledgerBefore);
    assert.deepEqual(await FundEntry.findAll({ where: { fundId: fund.id }, raw: true }), entriesBefore);
    const reverse = async (original, amountMinor) => FundEntry.create({ fundId: fund.id, entryType: 'reversal', amountMinor: -amountMinor,
      currency: 'PLN', entryDate: '2026-11-01', description: 'Synthetic reviewed reversal', reversalOfEntryId: original.id, createdBy: actor.id });
    await reverse(allocation, 40);
    const partial = (await invoke(getCommissionByDateRange, { query }))[0].data.find(row => row.userId === affected.id);
    assert.equal(partial.volunteerFundAllocatedTotal, 0.6);
    assert.equal(partial.settlementAllocationReviewRequired, true);
    await reverse(remainingAllocation, 60); await reverse(otherAllocation, 300);
    const repaired = (await invoke(getCommissionByDateRange, { query }))[0].data.find(row => row.userId === affected.id);
    assert.equal(repaired.settlementAllocationReviewRequired, false);
    assert.equal(repaired.settlementReconciliationRequired, false);
    assert.equal(repaired.volunteerFundAllocatedTotal, 0);
    assert.equal(repaired.payouts.payableOutstanding, 0);
    // Existing legacy allocations may legitimately map to one current segment.
    // The mutation guard must preserve that compatibility without allowing a
    // reconciled source to fall below the money already allocated.
    await Rule.update({ destination: 'volunteer_fund', fundId: fund.id }, { where: { userId: healthy.id, componentId: components.at(-1) } });
    await invoke(getCommissionByDateRange, { query });
    const legacy = await FundEntry.create({ fundId: fund.id, entryType: 'allocation', amountMinor: 5000,
      currency: 'PLN', entryDate: '2026-10-31', periodStart: '2026-10-01', periodEnd: '2026-10-31',
      description: 'Synthetic legitimate legacy allocation', attributedStaffUserId: healthy.id,
      sourceKind: 'compensation_component', compensationComponentId: components.at(-1), sourceReference: 'legacy-fixture', createdBy: actor.id });
    const legitimate = (await invoke(getCommissionByDateRange, { query }))[0].data.find(row => row.userId === healthy.id);
    assert.equal(legitimate.settlementAllocationReviewRequired, false);
    assert.equal(legitimate.volunteerFundAllocatedTotal, 50);
    const fundLedger = await Ledger.findOne({ where: { staffUserId: healthy.id, rangeStart: query.startDate, rangeEnd: query.endDate } });
    const request = { staffUserId: healthy.id, ledgerId: fundLedger.id, rangeStart: query.startDate,
      rangeEnd: query.endDate, reason: 'Reviewed valid single-segment legacy allocation', settlementSources: legitimate.settlementSources };
    const legacyBefore = (await FundEntry.findByPk(legacy.id)).get({ plain: true });
    await invoke(reconcileStaffPayoutLedger, { body: request });
    const legitimateSnapshot = (await Ledger.findByPk(fundLedger.id)).get({ plain: true });
    await invoke(reconcileStaffPayoutLedger, { body: { ...request,
      settlementSources: legitimate.settlementSources.map(source => ({ ...source, amount: 40 })) } }, 409);
    assert.deepEqual((await Ledger.findByPk(fundLedger.id)).get({ plain: true }), legitimateSnapshot);
    assert.deepEqual((await FundEntry.findByPk(legacy.id)).get({ plain: true }), legacyBefore);
  } catch (error) {
    console.error('Payout regression assertion failed:', error);
    throw error;
  } finally {
    const ids = users.map(u=>u.id);
    if (ids.length) {
      // The append-only guard stays enabled for every application assertion.
      // Remove only this disposable database's fixture rows in a transaction
      // that restores the guard before commit (and rolls DDL back on failure).
      if (funds.length) await db.transaction(async transaction => {
        await db.query('ALTER TABLE volunteer_fund_entries DISABLE TRIGGER volunteer_fund_entries_append_only_trigger', { transaction });
        await FundEntry.destroy({ where: { fundId: funds, entryType: 'reversal' }, transaction });
        await FundEntry.destroy({ where: { fundId: funds }, transaction });
        await db.query('ALTER TABLE volunteer_fund_entries ENABLE TRIGGER volunteer_fund_entries_append_only_trigger', { transaction });
      });
      const [guardRows] = await db.query("SELECT tgenabled FROM pg_trigger WHERE tgrelid = 'volunteer_fund_entries'::regclass AND tgname = 'volunteer_fund_entries_append_only_trigger'");
      assert.equal(guardRows[0]?.tgenabled, 'O');
      await Audit.destroy({ where: { actorId: ids } });
      await Collection.destroy({ where: { staffProfileId: ids } });
      await Ledger.destroy({ where: { staffUserId: ids } });
      await Credit.destroy({ where: { userId: ids } });
      await Finance.destroy({ where: { id: transactions } });
      await Rule.destroy({ where: { userId: ids } });
      await Fund.destroy({ where: { id: funds } });
      await Assignment.destroy({ where: { userId: ids } });
      await Component.destroy({ where: { id: components } });
      await Period.destroy({ where: { userId: ids } });
      await Profile.destroy({ where: { userId: ids } });
      await Account.destroy({ where: { id: accounts } });
      await User.destroy({ where: { id: ids } });
    }
    await db.close();
  }
});
