import { partnerPackageCapabilities } from '../mcp/partnerPackageCapabilities';
import { callMcpApi } from '../mcp/gateway';
jest.mock('../../config/database.js', () => ({ __esModule: true, default: {} }));
jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
const find = (name: string) => partnerPackageCapabilities.find(c => c.name === name)!;
const target = { type: 'new', draftId: '00000000-0000-4000-8000-000000000001' };
const data = { name: 'Approved experiences', active: true, items: [{ productId: 7, quantity: 1 }] };
beforeEach(() => jest.clearAllMocks());

test('package contracts accept approved configuration and refuse arbitrary authority, price and voucher fields', () => {
  expect(partnerPackageCapabilities).toHaveLength(2);
  const c = find('partners.save_package');
  expect(c.recovery).toBe('transactional-database-receipt-v1'); expect(typeof c.authorizeStored).toBe('function');
  const input = { partnerId: 3, target, data, reason: 'Reviewed package setup' };
  expect(c.input.safeParse(input).success).toBe(true);
  for (const extra of [{ actorId: 1 }, { previewAsPartner: true }, { code: 'voucher-code' }, { url: '/api/arbitrary' }, { accessToken: 'forbidden' }]) expect(c.input.safeParse({ ...input, ...extra }).success).toBe(false);
  for (const extra of [{ price: 99 }, { kind: 'voucher' }, { discountCode: 'CODE' }]) expect(c.input.safeParse({ ...input, data: { ...data, ...extra } }).success).toBe(false);
  expect(callMcpApi).not.toHaveBeenCalled();
});

test('package mutation binds the normalized native preview and stable draft code without creating business records', async () => {
  const c = find('partners.save_package'), digest = 'a'.repeat(64);
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { partnerId: 3, partnerName: 'Synthetic partner', partnerRevision: digest, operationCode: 'pkg_00000000000040008000000000000001', offering: null,
    proposed: data, unchanged: false, sourceDigest: digest, webhook: { active: true, origin: null, detailsHidden: true } } });
  const preview = await c.preview!('not-a-real-token', { partnerId: 3, target, data, reason: 'Reviewed package setup' });
  expect(callMcpApi).toHaveBeenCalledTimes(1); expect((callMcpApi as jest.Mock).mock.calls[0][1]).toMatchObject({ method: 'POST', path: '/api/partners/3/package-preview', write: false });
  expect(preview.request).toMatchObject({ method: 'POST', path: '/api/partners/3/offerings', write: true, body: { kind: 'package', ...data, mcpTarget: target, expectedSourceDigest: digest } });
  expect(preview.effects.some(text => text.includes('destination requires integration access'))).toBe(true);
});
