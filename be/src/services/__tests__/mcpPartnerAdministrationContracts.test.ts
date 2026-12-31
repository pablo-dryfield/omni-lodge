import { partnerAdministrationCapabilities } from '../mcp/partnerAdministrationCapabilities';
import { callMcpApi } from '../mcp/gateway';
import { defaultAgreement } from '../partners/partnerPolicy';
jest.mock('../../config/database.js', () => ({ __esModule: true, default: {} }));
jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
const find = (name: string) => partnerAdministrationCapabilities.find(c => c.name === name)!;
const reason = 'Reviewed native administration change', revision = 'a'.repeat(64), sourceDigest = 'b'.repeat(64);
const before = { partner: { id: 7, channelId: 11, name: 'Synthetic partner', status: 'active', version: 3, agreement: defaultAgreement }, webhook: { active: false, origin: null }, revision };
beforeEach(() => jest.clearAllMocks());

test('all native administration paths are fixed and company-wide, with strict caller fields', () => {
  expect(partnerAdministrationCapabilities).toHaveLength(6);
  const cases: Array<[string, Record<string, unknown>]> = [
    ['partners.create_company', { channelId: 11, draftId: '680cd442-8ac4-45de-af8d-22d1b19dd665', agreement: {}, reason }],
    ['partners.update_agreement', { partnerId: 7, changes: { allowPackages: true }, reason }],
    ['partners.save_member', { partnerId: 7, target: { type: 'userId', userId: 9 }, role: 'owner', active: true, reason }],
  ];
  for (const [name, input] of cases) {
    const c = find(name); expect(c.input.safeParse(input).success).toBe(true); expect(c.risk).toBe('high-impact');
    expect(c.recovery).toBe('transactional-database-receipt-v1'); expect(typeof c.authorizeStored).toBe('function');
    expect(c.roles).toEqual(['admin', 'administrator', 'owner', 'manager']);
    for (const extra of [{ actorId: 1 }, { createdBy: 1 }, { publicCode: 'forged' }, { accessToken: 'forbidden' }, { url: '/api/other' }, { previewPartner: true }]) expect(c.input.safeParse({ ...input, ...extra }).success).toBe(false);
  }
  expect(find('partners.update_agreement').input.safeParse({ partnerId: 7, reason }).success).toBe(false);
  expect(find('partners.update_agreement').input.safeParse({ partnerId: 7, changes: {}, reason }).success).toBe(false);
  expect(find('partners.save_member').input.safeParse({ partnerId: 7, target: { type: 'email', email: 'a@example.invalid\r\nBcc:b@example.invalid' }, role: 'owner', active: true, reason }).success).toBe(false);
  expect(callMcpApi).not.toHaveBeenCalled();
});

test('creation compiles the native normalized agreement and immutable draft/source, without caller identity', async () => {
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { channel: { id: 11, name: 'Synthetic channel', paymentMethodId: 2 }, products: [], proposed: { agreement: defaultAgreement, name: 'Synthetic channel', status: 'active', version: 1 }, publicCode: 'a'.repeat(43), sourceDigest } });
  const c = find('partners.create_company'), input = { channelId: 11, draftId: '680cd442-8ac4-45de-af8d-22d1b19dd665', agreement: {}, reason };
  const p = await c.preview!('not-a-real-token', input);
  expect((callMcpApi as jest.Mock).mock.calls[0][1]).toMatchObject({ method: 'POST', path: '/api/partners/creation-preview', write: false });
  expect(p.request).toMatchObject({ method: 'POST', path: '/api/partners', write: true, body: { channelId: 11, draftId: input.draftId, agreement: defaultAgreement, expectedSourceDigest: sourceDigest } });
  expect(p.request.body).not.toHaveProperty('createdBy'); expect(p.request.body).not.toHaveProperty('publicCode');
  expect(c.intent!(input, p)).toEqual(c.intent!({ ...input, draftId: 'a35ebd09-7280-49f4-8e92-f1324ef5b787', reason: 'Different reason' }, p));
});

test('agreement changes bind current version, native commission fields and configured event origin', async () => {
  const proposed = { agreement: { ...defaultAgreement, commissionRule: { type: 'fixed', basis: 'person', value: 25 }, allowPackages: true }, status: 'suspended' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before: { ...before, webhook: { active: true, origin: 'https://partner.example.invalid' } }, products: [], proposed, sourceDigest, unchanged: false } });
  const p = await find('partners.update_agreement').preview!('not-a-real-token', { partnerId: 7, changes: { allowPackages: true, commissionRule: proposed.agreement.commissionRule }, status: 'suspended', reason });
  expect(p.request).toMatchObject({ method: 'PUT', path: '/api/partners/7/agreement', write: true, body: { version: 3, agreement: proposed.agreement, status: 'suspended', expectedSourceDigest: sourceDigest } });
  expect(p.effects.some(x => x.includes('https://partner.example.invalid'))).toBe(true); expect(p.effects.some(x => x.includes('affiliate effective-history'))).toBe(true);
});

test('member changes resolve an exact email to a frozen user ID, preserving account approval and role boundaries', async () => {
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before: { ...before, user: { id: 9, name: 'Synthetic login', email: 'target@example.invalid', approved: false }, member: null }, proposed: { userId: 9, role: 'developer', active: true }, sourceDigest, unchanged: false } });
  const p = await find('partners.save_member').preview!('not-a-real-token', { partnerId: 7, target: { type: 'email', email: 'target@example.invalid' }, role: 'developer', active: true, reason });
  expect(p.request).toMatchObject({ method: 'POST', path: '/api/partners/7/members', body: { userId: 9, role: 'developer', active: true, expectedSourceDigest: sourceDigest }, write: true });
  expect(p.request.body).not.toHaveProperty('email'); expect(p.effects.some(x => x.includes('not approved'))).toBe(true);
});

test('unchanged native agreement and member proposals refuse duplicate mutation events', async () => {
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before, products: [], proposed: { agreement: defaultAgreement, status: 'active' }, sourceDigest, unchanged: true } });
  await expect(find('partners.update_agreement').preview!('not-a-real-token', { partnerId: 7, status: 'active', reason })).rejects.toMatchObject({ status: 409 });
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before: { ...before, user: { id: 9, name: 'Synthetic', email: 'target@example.invalid', approved: true }, member: { id: 1 } }, proposed: { userId: 9, role: 'owner', active: true }, sourceDigest, unchanged: true } });
  await expect(find('partners.save_member').preview!('not-a-real-token', { partnerId: 7, target: { type: 'userId', userId: 9 }, role: 'owner', active: true, reason })).rejects.toMatchObject({ status: 409 });
});
