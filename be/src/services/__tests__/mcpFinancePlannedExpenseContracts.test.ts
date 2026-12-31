jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
import { z } from 'zod';
import { financePlannedExpenseCapabilities } from '../mcp/financePlannedExpenseCapabilities';
import { callMcpApi } from '../mcp/gateway';
const find = (name: string) => financePlannedExpenseCapabilities.find(c => c.name === name)!;
const quoted = { sourceDigest: 'a'.repeat(64), sourceKind: 'manual', before: { id: 8, status: 'planned' }, prepared: { status: 'paid' }, references: [],
  paymentDate: '2026-12-31', timestampsGeneratedAtSave: true, previewOnly: true, persistedLedger: false, effects: ['Bookkeeping only.'] };
beforeEach(() => jest.clearAllMocks());

test('planned-expense contracts preserve the native conditional recurring-update boundary', () => {
  expect(financePlannedExpenseCapabilities).toHaveLength(3);
  for (const c of financePlannedExpenseCapabilities) {
    expect(c.roles).toEqual(['admin','owner','manager','assistant-manager']); expect(c.pageAnyOf).toEqual(['finance']);
    expect(() => z.toJSONSchema(c.input)).not.toThrow();
  }
  expect(find('finance.planned_expenses.manual_action').moduleActions).toEqual([['finance-transactions','view'],['finance-transactions','update']]);
  expect(find('finance.planned_expenses.recurring_action').moduleActions).toEqual([['finance-transactions','view'],['finance-transactions','update'],['finance-recurring','update']]);
  expect(find('finance.planned_expenses.preview').request!({ sourceKind: 'manual', transactionId: 8, data: { action: 'pay' } })).toMatchObject({ method: 'POST', write: false });
});

test('typed actions do not accept system metadata, bypass flags or an ambiguous staff payer', () => {
  const c = find('finance.planned_expenses.manual_action'), input = { transactionId: 8, data: { action: 'pay' }, reason: 'Synthetic expense action' };
  expect(c.input.safeParse(input).success).toBe(true);
  for (const extra of [{ paidByUserId: 2 }, { meta: {} }, { approvedBy: 1 }, { allowRecurringUpdate: true }, { allowStaffPayoutReceiptFlow: true }, { action: 'void' }, { paymentDate: '2026-02-30' }])
    expect(c.input.safeParse({ ...input, data: { ...input.data, ...extra } }).success).toBe(false);
  expect(c.input.safeParse({ ...input, data: { action: 'staff_paid' } }).success).toBe(false);
  expect(c.input.safeParse({ ...input, data: { action: 'staff_paid', paidByUserId: 2 } }).success).toBe(true);
});

test('review binds the native default date explicitly without exposing action timestamps or permission options', async () => {
  for (const kind of ['manual','recurring']) {
    (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { ...quoted, sourceKind: kind } });
    const c = find('finance.planned_expenses.'+kind+'_action'), input = { transactionId: 8, data: { action: 'pay' }, reason: 'Synthetic reviewed payment date' };
    const preview = await c.preview!('synthetic', input);
    expect(callMcpApi).toHaveBeenLastCalledWith('synthetic', expect.objectContaining({ write: false, body: { sourceKind: kind, transactionId: 8, data: input.data } }));
    expect(preview.request).toMatchObject({ method: 'POST', path: '/api/finance/transactions/8/planned-expense-action', write: true,
      body: { action: 'pay', paymentDate: '2026-12-31', expectedSourceDigest: quoted.sourceDigest, mcpReason: input.reason } });
    expect(preview.request.body).not.toHaveProperty('allowRecurringUpdate');
    expect(c.recovery).toBe('transactional-database-receipt-v1');
    expect(c.intent!(input, preview)).toEqual(c.intent!({ ...input, reason: 'A new explanation cannot replay this' }, preview));
  }
});

test('native refusals, incorrect provenance and changed side-effect flags never compile a write', async () => {
  const c = find('finance.planned_expenses.manual_action'), input = { transactionId: 8, data: { action: 'pay' }, reason: 'Synthetic failure preview' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 409, data: null });
  await expect(c.preview!('synthetic', input)).rejects.toMatchObject({ status: 409 });
  for (const changes of [{ sourceKind: 'recurring' }, { persistedLedger: true }]) {
    (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { ...quoted, ...changes } });
    await expect(c.preview!('synthetic', input)).rejects.toMatchObject({ status: 502 });
  }
});
