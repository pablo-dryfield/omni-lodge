import { partnerReadCapabilities } from '../mcp/partnerReadCapabilities';
import { callMcpApi } from '../mcp/gateway';
jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
const find = (name: string) => partnerReadCapabilities.find(c => c.name === name)!;

test('partner contracts are fixed native GETs with page policy, strict target IDs and no model-selected authority', () => {
  expect(partnerReadCapabilities).toHaveLength(14);
  expect(new Set(partnerReadCapabilities.map(c => c.name)).size).toBe(14);
  for (const c of partnerReadCapabilities) { expect(c.risk).toBe('read'); expect(c.pageAnyOf).toEqual(['partners']); expect(c.backend.startsWith('GET ')).toBe(true); }
  const c = find('partners.booking');
  for (const input of [{ partnerId: '../2', bookingId: 1 }, { partnerId: 1, bookingId: 2, role: 'admin' }, { partnerId: 1, bookingId: 2, url: 'https://other.invalid' }, { partnerId: 1, bookingId: 2, token: 'forbidden' }]) expect(c.input.safeParse(input).success).toBe(false);
  expect(c.request!({ partnerId: 7, bookingId: 19 })).toMatchObject({ method: 'GET', path: '/api/partners/7/bookings/19', write: false });
  expect(callMcpApi).not.toHaveBeenCalled();
});

test('partner previews use the native read-only flags without accepting another actor or API credential', () => {
  const c = find('partners.overview');
  expect(c.input.safeParse({ partnerId: 7, previewUserId: 2 }).success).toBe(false);
  expect(c.request!({ partnerId: 7, previewAsPartner: true, previewUserId: 2 })).toMatchObject({ method: 'GET', path: '/api/partners/7/overview?previewPartner=1&previewUserId=2', write: false });
  const activity = find('partners.activity');
  expect(activity.roles).toEqual(['admin', 'owner', 'manager']);
  expect(activity.input.safeParse({ partnerId: 7, previewAsPartner: true }).success).toBe(false);
});

test('native booking offset limits and combined report table/trend filters stay distinct', () => {
  expect(find('partners.bookings').request!({ partnerId: 7 })).toMatchObject({ path: '/api/partners/7/bookings?limit=25&offset=0' });
  expect(find('partners.statements').request!({ partnerId: 7, offset: 100 })).toMatchObject({ path: '/api/partners/7/statements?offset=100' });
  const report = find('partners.sales_report');
  const r = report.request!({ partnerId: 7, startDate: '2026-12-01', endDate: '2026-12-31', source: 'affiliate', view: 'monthly', sort: 'commission_desc', search: 'name&previewPartner=1', page: 2, limit: 10 });
  const url = new URL(r.path, 'https://example.invalid');
  expect(url.pathname).toBe('/api/partners/7/sales-report'); expect(url.searchParams.get('search')).toBe('name&previewPartner=1');
  expect(url.searchParams.has('previewPartner')).toBe(false); expect(url.searchParams.get('source')).toBe('affiliate'); expect(url.searchParams.get('sort')).toBe('commission_desc');
  for (const overrides of [{ endDate: '2026-11-30' }, { startDate: '2026-02-30' }, { limit: 11 }, { sort: 'password_asc' }, { page: 0 }]) expect(report.input.safeParse({ partnerId: 7, startDate: '2026-12-01', endDate: '2026-12-31', ...overrides }).success).toBe(false);
});

test('payment history requires its native outgoing commission month and keeps incoming scope separate', () => {
  const c = find('partners.payment_history');
  expect(c.input.safeParse({ partnerId: 7 }).success).toBe(false);
  expect(c.input.safeParse({ partnerId: 7, month: '2026-13' }).success).toBe(false);
  expect(c.request!({ partnerId: 7, month: '2026-12' })).toMatchObject({ path: '/api/partners/7/payment-history?direction=outgoing&month=2026-12&page=1', write: false });
  expect(c.request!({ partnerId: 7, direction: 'incoming', currency: 'PLN' })).toMatchObject({ path: '/api/partners/7/payment-history?direction=incoming&page=1&currency=PLN' });
});
