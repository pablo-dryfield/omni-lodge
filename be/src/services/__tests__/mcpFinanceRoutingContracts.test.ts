jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
import { z } from 'zod';
import { financeRoutingCapabilities } from '../mcp/financeRoutingCapabilities';
import { callMcpApi } from '../mcp/gateway';
const find = (name: string) => financeRoutingCapabilities.find(c => c.name === name)!;
const draftId = '19dcf322-566d-4c1a-8be3-7ac1e7a2c6e5';
const data = { targetScope: 'staff_type', staffType: 'volunteer', matchKind: 'default', destination: 'staff_vendor', effectiveStart: '2027-02-01' };
const result = { sourceDigest: 'a'.repeat(64), before: null, prepared: [data], references: [], effects: ['Future routing only.'], previewOnly: true, persistedRules: false, persistedPayments: false };
beforeEach(() => jest.clearAllMocks());

test('routing contracts preserve native administrator/owner authority and pure preview transport', () => {
  expect(financeRoutingCapabilities).toHaveLength(5);
  for (const c of financeRoutingCapabilities) {
    expect(c.roles).toEqual(['admin','owner']); expect(c.pageAnyOf).toEqual(['finance']);
    expect(() => z.toJSONSchema(c.input)).not.toThrow();
    if (c.risk !== 'read') expect(c.recovery).toBe('transactional-database-receipt-v1');
  }
  expect(find('finance.settlement_rules.preview').request!({ mode: 'create', data })).toMatchObject({ method: 'POST', write: false, path: '/api/finance/settlement-rules/preview' });
  expect(find('finance.settlement_rules.deactivate').description).toContain('retains the record');
});

test('routing inputs refuse actor/system fields, invalid dates and duplicate or oversized batches', () => {
  const c = find('finance.settlement_rules.create'), input = { draftId, data, reason: 'Synthetic future routing' };
  expect(c.input.safeParse(input).success).toBe(true);
  for (const extra of [{ createdBy: 1 }, { id: 2 }, { approvedBy: 1 }, { effectiveStart: '2027-02-30' }, { destination: 'bank_transfer' }])
    expect(c.input.safeParse({ ...input, data: { ...data, ...extra } }).success).toBe(false);
  const b = find('finance.settlement_rules.bulk_update'), bulk = { ruleIds: [1,2], changes: { isActive: false }, reason: 'Synthetic batch' };
  expect(b.input.safeParse(bulk).success).toBe(true);
  for (const ruleIds of [[], [1,1], Array.from({ length: 201 }, (_,i) => i+1)]) expect(b.input.safeParse({ ...bulk, ruleIds }).success).toBe(false);
  expect(b.input.safeParse({ ...bulk, changes: {} }).success).toBe(false);
});

test('routing review binds native source, creation identity and sequential bulk body exactly', async () => {
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: result });
  for (const [mode, input, method, path] of [
    ['create', { draftId, data }, 'POST', '/api/finance/settlement-rules'],
    ['update', { ruleId: 2, changes: { isActive: false } }, 'PUT', '/api/finance/settlement-rules/2'],
    ['deactivate', { ruleId: 2 }, 'DELETE', '/api/finance/settlement-rules/2'],
    ['bulk_update', { ruleIds: [2,3], changes: { isActive: false } }, 'PUT', '/api/finance/settlement-rules/bulk'],
  ] as const) {
    const c = find('finance.settlement_rules.'+mode), raw = { ...input, reason: 'Synthetic native routing review' }, preview = await c.preview!('synthetic', raw);
    const { draftId: _draft, ...selection } = input as Record<string, unknown>;
    expect(callMcpApi).toHaveBeenLastCalledWith('synthetic', expect.objectContaining({ method: 'POST', write: false, body: { mode, ...selection } }));
    expect(preview.request).toMatchObject({ method, path, write: true, body: { expectedSourceDigest: result.sourceDigest, mcpReason: raw.reason } });
    if (mode === 'bulk_update') { expect(preview.request.body).toMatchObject({ ruleIds: [2,3], changes: { isActive: false } }); expect(preview.request.body).not.toHaveProperty('isActive'); }
    expect(c.intent!(raw, preview)).toEqual({ mode, sourceDigest: result.sourceDigest });
    expect(c.intent!({ ...raw, reason: 'Another reason', draftId: 'b5e23f35-5fa9-4bf8-a74b-1e1dc937d134' }, preview)).toEqual(c.intent!(raw, preview));
  }
});

test('native history refusals and changed preview response shape never compile a write', async () => {
  const c = find('finance.settlement_rules.create'), input = { draftId, data, reason: 'Synthetic failure review' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 409, data: null });
  await expect(c.preview!('synthetic', input)).rejects.toMatchObject({ status: 409 });
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { ...result, persistedPayments: true } });
  await expect(c.preview!('synthetic', input)).rejects.toMatchObject({ status: 502 });
});
