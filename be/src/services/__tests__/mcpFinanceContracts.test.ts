import { financeReadCapabilities, financeReportInput, financeReportPath } from '../mcp/financeReadCapabilities';
import { getConfigValue } from '../configService';

jest.mock('../configService', () => ({ getConfigValue: jest.fn(() => 24) }));
jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
const find = (name: string) => financeReadCapabilities.find(capability => capability.name === name)!;

test('finance adapters cannot accept alternate actors, arbitrary routes or write fields', () => {
  for (const capability of financeReadCapabilities) {
    expect(capability.risk).toBe('read');
    expect(capability.pageAnyOf).toEqual(['finance']);
    expect(capability.roles).toEqual(['admin', 'owner', 'manager', 'assistant-manager']);
    const example = capability.name === 'finance.reports' ? { startMonth: '2026-12', endMonth: '2026-12' }
      : capability.name.endsWith('.search') ? { q: 'sample' }
      : capability.input.safeParse({}).success ? {} : { id: 7 };
    for (const injected of [{ actorId: 1 }, { path: '/api/config' }, { approved: true }, { sql: 'SELECT 1' }]) {
      expect(capability.input.safeParse({ ...example, ...injected }).success).toBe(false);
    }
    const request = capability.request!(capability.input.parse(example));
    expect(request.write).toBe(false);
    expect(request.method).toBe('GET');
    expect(request.path).toMatch(/^\/api\/finance\//);
  }
});

test('ledger and occurrence reads retain their exact separate action guards and server pagination', () => {
  expect(find('finance.transactions').moduleAction).toEqual(['finance-transactions', 'view']);
  expect(find('finance.recurring_rules').moduleAction).toEqual(['finance-recurring', 'view']);
  expect(find('finance.recurring_occurrences').moduleActions).toEqual([['finance-recurring', 'view'], ['finance-transactions', 'view']]);
  const c = find('finance.transactions');
  expect(c.request!(c.input.parse({ dateFrom: '2026-12-01', dateTo: '2026-12-31', limit: 1, offset: 2 })).path)
    .toContain('limit=1&offset=2');
  for (const input of [{ dateFrom: '2026-12-31', dateTo: '2026-12-01' }, { status: 'pending' }, { limit: 0 }, { limit: 100000 }, { offset: -1 }]) {
    expect(c.input.safeParse(input).success).toBe(false);
  }
  expect(find('finance.accounts').input.safeParse({ active: false }).success).toBe(false);
  // The old directory API only understands active=true, not inactive-only.
});

test('reports use explicit calendar months with leap days and a refreshed operational range limit', () => {
  expect(financeReportPath({ startMonth: '2024-02', endMonth: '2024-02' }))
    .toBe('/api/finance/reports?startDate=2024-02-01&endDate=2024-02-29');
  expect(financeReportPath({ startMonth: '2026-12', endMonth: '2027-01' }))
    .toBe('/api/finance/reports?startDate=2026-12-01&endDate=2027-01-31');
  for (const input of [{ startMonth: '2026-12-15', endMonth: '2026-12-31' }, { startMonth: '2027-01', endMonth: '2026-12' },
    { startMonth: '2026-00', endMonth: '2026-13' }, { startMonth: 'December', endMonth: 'January' }]) {
    expect(financeReportInput.safeParse(input).success).toBe(false);
  }
  (getConfigValue as jest.Mock).mockReturnValueOnce(1);
  expect(() => financeReportPath({ startMonth: '2026-12', endMonth: '2027-01' })).toThrow('configured MCP report month limit');
});

test('provider refund reads always have an explicit result cap, including defaults', () => {
  const c = find('finance.stripe_refunds');
  expect(c.request!(c.input.parse({})).path).toBe('/api/finance/refunds?maxResults=100&limit=100');
  expect(c.input.safeParse({ maxResults: 0 }).success).toBe(false);
  expect(c.input.safeParse({ maxResults: 100000 }).success).toBe(false);
  expect(c.input.safeParse({ payment_intent: 'pi_safe', accessToken: 'not accepted' }).success).toBe(false);
});
