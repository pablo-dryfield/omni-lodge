jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
import { z } from 'zod';
import { financeRecurringCapabilities } from '../mcp/financeRecurringCapabilities';
import { callMcpApi } from '../mcp/gateway';

const find = (name: string) => financeRecurringCapabilities.find(c => c.name === name)!;
const draftId = '19dcf322-566d-4c1a-8be3-7ac1e7a2c6e5';
const data = { kind: 'expense', frequency: 'monthly', startDate: '2027-01-01', timezone: 'Europe/Warsaw',
  templateJson: { kind: 'expense', accountId: 1, categoryId: 2, counterpartyId: 3, currency: 'PLN', amountMinor: 12500 } };
const nativePreview = { sourceDigest: 'a'.repeat(64), before: null, prepared: data,
  references: [], effects: ['Creates planned entries only.'], previewOnly: true, persistedRules: false, persistedOccurrences: false };
beforeEach(() => jest.clearAllMocks());

test('recurring contracts retain mode-specific permissions and discoverable schemas', () => {
  expect(financeRecurringCapabilities).toHaveLength(6);
  for (const c of financeRecurringCapabilities) {
    expect(c.roles).toEqual(['admin', 'owner', 'manager', 'assistant-manager']);
    expect(c.pageAnyOf).toEqual(['finance']);
    expect(() => z.toJSONSchema(c.input)).not.toThrow();
    if (c.risk !== 'read') expect(c.recovery).toBe('transactional-database-receipt-v1');
  }
  expect(find('finance.recurring_rules.delete').risk).toBe('destructive');
  expect(find('finance.recurring_rules.create').moduleActions).toEqual([['finance-recurring', 'create']]);
  for (const action of ['post', 'void']) expect(find('finance.recurring_occurrences.' + action).moduleActions)
    .toEqual([['finance-recurring', 'view'], ['finance-recurring', 'update'], ['finance-transactions', 'view'], ['finance-transactions', 'update']]);
  expect(find('finance.recurring_rules.preview').request!({ mode: 'create', data }))
    .toMatchObject({ method: 'POST', path: '/api/finance/recurring-rules/preview', write: false });
});

test('recurring inputs exclude execution state, privileged metadata, invalid precision and empty edits', () => {
  const c = find('finance.recurring_rules.create'), input = { draftId, data, reason: 'Synthetic recurring schedule' };
  expect(c.input.safeParse(input).success).toBe(true);
  for (const extra of [{ createdBy: 1 }, { nextRunDate: '2027-01-01' }, { lastError: null }, { consecutiveFailures: 0 }, { interval: 366 }])
    expect(c.input.safeParse({ ...input, data: { ...data, ...extra } }).success).toBe(false);
  for (const extra of [{ status: 'paid' }, { meta: { source: 'staff-payout-receipt' } }, { approvedBy: 1 }, { amountMinor: 1.5 }, { amountMinor: 0 }, { fxRate: '1.1234567' }])
    expect(c.input.safeParse({ ...input, data: { ...data, templateJson: { ...data.templateJson, ...extra } } }).success).toBe(false);
  const update = find('finance.recurring_rules.update');
  expect(update.input.safeParse({ ruleId: 1, changes: {}, reason: 'Synthetic empty patch' }).success).toBe(false);
  expect(update.input.safeParse({ ruleId: 1, changes: { templateJson: {} }, reason: 'Synthetic empty template' }).success).toBe(false);
  expect(update.input.safeParse({ ruleId: 1, changes: { templateJson: { amountMinor: 100 } }, reason: 'Synthetic partial patch' }).success).toBe(true);
});

test('all reviewed recurring actions compile the native pure preview and bind its exact source', async () => {
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: nativePreview });
  for (const [mode, name, input, method, path] of [
    ['create', 'finance.recurring_rules.create', { draftId, data }, 'POST', '/api/finance/recurring-rules'],
    ['update', 'finance.recurring_rules.update', { ruleId: 4, changes: { status: 'paused' } }, 'PUT', '/api/finance/recurring-rules/4'],
    ['delete', 'finance.recurring_rules.delete', { ruleId: 4 }, 'DELETE', '/api/finance/recurring-rules/4'],
    ['post', 'finance.recurring_occurrences.post', { ruleId: 4, transactionId: 5 }, 'POST', '/api/finance/recurring-rules/4/occurrences/5/post'],
    ['void', 'finance.recurring_occurrences.void', { ruleId: 4, transactionId: 5 }, 'POST', '/api/finance/recurring-rules/4/occurrences/5/void'],
  ] as const) {
    const c = find(name), raw = { ...input, reason: 'Synthetic exact source review' }, preview = await c.preview!('synthetic', raw);
    const { draftId: _draft, ...selection } = input as Record<string, unknown>;
    expect(callMcpApi).toHaveBeenLastCalledWith('synthetic', expect.objectContaining({ method: 'POST', write: false, body: { mode, ...selection } }));
    expect(preview.request).toMatchObject({ method, path, write: true, body: { expectedSourceDigest: nativePreview.sourceDigest, mcpReason: raw.reason } });
    expect(c.intent!(raw, preview)).toEqual({ mode, sourceDigest: nativePreview.sourceDigest });
    expect(c.intent!({ ...raw, reason: 'Different explanation', draftId: 'b5e23f35-5fa9-4bf8-a74b-1e1dc937d134' }, preview)).toEqual(c.intent!(raw, preview));
  }
});

test('native recurring refusals and changed preview response shape cannot become executable actions', async () => {
  const c = find('finance.recurring_rules.create'), input = { draftId, data, reason: 'Synthetic refusal check' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 403, data: null });
  await expect(c.preview!('synthetic', input)).rejects.toMatchObject({ status: 403 });
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { ...nativePreview, persistedRules: true } });
  await expect(c.preview!('synthetic', input)).rejects.toMatchObject({ status: 502 });
});
