import { partnerSettingsCapabilities } from '../mcp/partnerSettingsCapabilities';
import { callMcpApi } from '../mcp/gateway';
import { mcpSalesLinkIdentity } from '../partners/partnerSalesPageSettings';
import { emptyPartnerBilling } from '../partners/partnerBillingService';
jest.mock('../../config/database.js', () => ({ __esModule: true, default: {} }));
jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
const find = (name: string) => partnerSettingsCapabilities.find(c => c.name === name)!;
beforeEach(() => jest.clearAllMocks());

test('partner settings accept fixed reviewed operations and reject authority, provider and arbitrary field injection', () => {
  expect(partnerSettingsCapabilities).toHaveLength(3);
  for (const c of partnerSettingsCapabilities) {
    expect(c.pageAnyOf).toEqual(['partners']); expect(c.risk).toBe('high-impact'); expect(c.recovery).toBe('transactional-database-receipt-v1'); expect(c.backend.startsWith('PUT /api/partners/:partnerId/')).toBe(true);
    expect(typeof c.authorizeStored).toBe('function');
    const base = { partnerId: 7, reason: 'Reviewed change', ...(c.name === 'partners.save_sales_page' ? { defaults: { title: 'Reviewed title' } } : { changes: c.name === 'partners.update_notifications' ? { trackingBookings: true } : { companyName: 'Reviewed company' } }) };
    expect(c.input.safeParse(base).success).toBe(true);
    for (const extra of [{ actorId: 1 }, { previewAsPartner: true }, { url: '/api/other' }, { accessToken: 'forbidden' }]) expect(c.input.safeParse({ ...base, ...extra }).success).toBe(false);
  }
  expect(find('partners.update_payment_details').input.safeParse({ partnerId: 7, changes: { commission: 90 }, reason: 'Reviewed change' }).success).toBe(false);
  expect(find('partners.save_sales_page').input.safeParse({ partnerId: 7, defaults: { javascript: 'forbidden' }, reason: 'Reviewed change' }).success).toBe(false);
  expect(callMcpApi).not.toHaveBeenCalled();
});

test('notification review binds the native per-user queue source and exact destination without sending', async () => {
  const c = find('partners.update_notifications'), digest = 'a'.repeat(64);
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { userId: 9, recipient: { name: 'Synthetic', email: 'account@example.invalid' }, preferences: { version: 3, secondaryEmail: '', trackingBookings: true, integrationBookings: false, paymentsReceived: true }, pendingCounts: { trackingBookings: 2, paymentsReceived: 1 }, sourceDigest: digest } });
  const preview = await c.preview!('not-a-real-token', { partnerId: 7, changes: { trackingBookings: false }, reason: 'Reviewed change' });
  expect(preview.request).toMatchObject({ method: 'PUT', path: '/api/partners/7/notifications', body: { userId: 9, version: 3, expectedSourceDigest: digest, secondaryEmail: '', trackingBookings: false }, write: true });
  expect(preview.change).toMatchObject({ deliveryEmail: 'account@example.invalid' }); expect(preview.effects.some(text => text.startsWith('2 currently pending'))).toBe(true);
  expect(callMcpApi).toHaveBeenCalledTimes(1); expect((callMcpApi as jest.Mock).mock.calls[0][1].method).toBe('GET');
  expect(c.intent!({ partnerId: 7, changes: { trackingBookings: false }, reason: 'One reason' }, preview)).toEqual(c.intent!({ partnerId: 7, changes: { trackingBookings: false }, reason: 'Different reason' }, preview));
});

test('payment changes preserve unsupplied identity fields and the native details revision', async () => {
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { details: { ...emptyPartnerBilling(), version: 6, companyName: 'Existing company' }, vatPercent: 23 } });
  const preview = await find('partners.update_payment_details').preview!('not-a-real-token', { partnerId: 7, changes: { bankAddress: 'Updated address' }, reason: 'Reviewed change' });
  expect(preview.request).toMatchObject({ method: 'PUT', path: '/api/partners/7/company-details', body: { version: 6, companyName: 'Existing company', bankAddress: 'Updated address' } });
  expect(preview.effects.some(text => text.includes('included in the agreed gross'))).toBe(true);
});

test('new sales links have stable native-length public codes and no model-selected existing code', async () => {
  const draftId = 'c074b9c9-a266-4da0-8e74-a3829fd3e73b';
  expect(mcpSalesLinkIdentity({ draftId })).toEqual(mcpSalesLinkIdentity({ draftId })); expect(mcpSalesLinkIdentity({ draftId }).code).toMatch(/^[A-Za-z0-9_-]{43}$/);
  const c = find('partners.save_sales_page'), input = { partnerId: 7, links: [{ draftId, name: 'Synthetic', active: true, overrides: {} }], reason: 'Reviewed change' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { version: 1, sourceDigest: 'a'.repeat(64), approvedProductIds: [17], defaults: {}, links: [], url: 'https://example.invalid/sales/synthetic', webhook: { active: false, origin: null } } });
  const first = await c.preview!('not-a-real-token', input), second = await c.preview!('not-a-real-token', input);
  expect(first).toEqual(second); expect(first.request.body).toMatchObject({ version: 1, links: input.links });
  expect(c.input.safeParse({ ...input, links: [{ ...input.links[0], code: 'forged' }] }).success).toBe(false);
  expect(c.input.safeParse({ ...input, links: [{ ...input.links[0], id: draftId }] }).success).toBe(false);
});

test('a complete native settings replacement cannot copy credential masking markers into saved values', async () => {
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { details: { ...emptyPartnerBilling(), version: 6, individualAddress: '[credential removed]' }, vatPercent: 23 } });
  await expect(find('partners.update_payment_details').preview!('not-a-real-token', { partnerId: 7, changes: { bankAddress: 'Updated address' }, reason: 'Reviewed change' })).rejects.toMatchObject({ status: 409 });
  expect(callMcpApi).toHaveBeenCalledTimes(1); expect((callMcpApi as jest.Mock).mock.calls[0][1].method).toBe('GET');
});
