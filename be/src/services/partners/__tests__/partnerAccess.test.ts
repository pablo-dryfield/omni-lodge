jest.mock('../../../models/User.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({ PartnerProfile: { findByPk: jest.fn() }, PartnerMember: { findOne: jest.fn(), findAll: jest.fn() }, PartnerCredential: { findOne: jest.fn() } }));
import { PartnerProfile, PartnerMember, PartnerCredential } from '../../../models/Partner';
import User from '../../../models/User';
import { resolvePartner } from '../partnerAccess';
import type { AuthenticatedRequest } from '../../../types/AuthenticatedRequest';

const req = (role: string, id = 3) => ({ params: { partnerId: '9' }, headers: {}, authContext: { id, roleSlug: role }, productTypeScope: null } as unknown as AuthenticatedRequest);
beforeEach(() => {
  jest.resetAllMocks();
  (PartnerProfile.findByPk as jest.Mock).mockResolvedValue({ id: 9, status: 'active', agreement: { allowBookingCreation: true, allowIntegrations: true, allowPackages: true } });
  (PartnerMember.findOne as jest.Mock).mockResolvedValue(null);
});
it('does not grant company management from a product-scoped owner slug', async () => {
  const request = req('owner'); request.productTypeScope = [3];
  await expect(resolvePartner(request, 'admin')).rejects.toThrow(/access/);
});
it('denies a login without exact partner membership even when it has another privileged role', async () => {
  await expect(resolvePartner(req('assistant-manager'))).rejects.toThrow(/access/);
  expect(PartnerMember.findOne).toHaveBeenCalledWith({ where: { partnerId: 9, userId: 3, active: true } });
});
it('grants management only to a company-wide owner', async () => {
  expect((await resolvePartner(req('owner'), 'admin')).admin).toBe(true);
});
it('blocks direct booking and integration routes for a restricted partner owner', async () => {
  (PartnerProfile.findByPk as jest.Mock).mockResolvedValue({ id: 9, status: 'active', agreement: {} });
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ role: 'owner' });
  await expect(resolvePartner(req('partner'), 'book')).rejects.toThrow(/Booking creation is not enabled/);
  await expect(resolvePartner(req('partner'), 'integrations')).rejects.toThrow(/Integrations is not enabled/);
  expect((await resolvePartner(req('partner'))).role).toBe('owner');
});
it('does not let a partner owner grant their own access permissions', async () => {
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ role: 'owner' });
  await expect(resolvePartner(req('partner'), 'admin')).rejects.toThrow(/Company-wide management/);
});

it('blocks an existing API credential after integration access is removed', async () => {
  const request = req('partner'); request.authContext = undefined;
  request.headers.authorization = `Bearer olp_${'c'.repeat(43)}`;
  (PartnerProfile.findByPk as jest.Mock).mockResolvedValue({ id: 9, status: 'active', agreement: { allowIntegrations: false } });
  const update = jest.fn();
  (PartnerCredential.findOne as jest.Mock).mockResolvedValue({ expiresAt: new Date(Date.now() + 60000), scopes: ['read', 'book'], update });
  await expect(resolvePartner(request)).rejects.toThrow(/Integrations is not enabled/);
  expect(update).not.toHaveBeenCalled();
});
it('blocks suspended companies and removed members on every operation', async () => {
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ role: 'owner' });
  (PartnerProfile.findByPk as jest.Mock).mockResolvedValue({ id: 9, status: 'suspended' });
  await expect(resolvePartner(req('partner'), 'book')).rejects.toThrow(/suspended/);
});
it.each([['agent', 'integrations'], ['developer', 'book'], ['developer', 'cancel']])('enforces %s restrictions for %s', async (role, scope) => {
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ role });
  await expect(resolvePartner(req('partner'), scope)).rejects.toThrow(/role/);
});
it.each(['team', 'activity'])('does not allow partner API tokens to access %s, even with that scope', async scope => {
  const request = req('partner'); request.authContext = undefined;
  request.headers.authorization = `Bearer olp_${'a'.repeat(43)}`;
  const update = jest.fn();
  (PartnerCredential.findOne as jest.Mock).mockResolvedValue({ expiresAt: new Date(Date.now() + 60000), scopes: ['read', 'book', 'team', 'activity'], update });
  await expect(resolvePartner(request, scope)).rejects.toThrow(/Company-wide management/);
  expect(PartnerCredential.findOne).not.toHaveBeenCalled();
  expect(update).not.toHaveBeenCalled();
});
it.each(['owner', 'agent', 'developer'])('restricts team and activity for an external partner %s', async role => {
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ role });
  await expect(resolvePartner(req('partner'), 'team')).rejects.toThrow(/Company-wide management/);
  await expect(resolvePartner(req('partner'), 'activity')).rejects.toThrow(/Company-wide management/);
});
it.each(['admin', 'administrator', 'owner', 'manager'])('retains team and activity for a company-wide %s', async role => {
  expect((await resolvePartner(req(role), 'team')).admin).toBe(true);
  expect((await resolvePartner(req(role), 'activity')).admin).toBe(true);
});
it('rejects an expired credential before updating last-used time', async () => {
  const request = req('partner'); request.authContext = undefined;
  request.headers.authorization = `Bearer olp_${'b'.repeat(43)}`;
  const update = jest.fn();
  (PartnerCredential.findOne as jest.Mock).mockResolvedValue({ expiresAt: new Date(0), scopes: ['read'], update });
  await expect(resolvePartner(request)).rejects.toThrow(/expired/);
  expect(update).not.toHaveBeenCalled();
});

it('previews an active partner owner with external visibility instead of administrator access', async () => {
  const request = req('admin'); request.method = 'GET'; request.query = { previewPartner: '1' };
  (PartnerMember.findAll as jest.Mock).mockResolvedValue([{ userId: 7, role: 'owner' }]);
  (User.findAll as jest.Mock).mockResolvedValue([{ id: 7, firstName: 'Partner', lastName: 'Demo' }]);
  const context = await resolvePartner(request);
  expect(context).toMatchObject({ admin: false, actorId: 7, role: 'owner', preview: { userId: 7, name: 'Partner Demo' } });
  expect(request.authContext?.id).toBe(3);
});
it.each(['POST', 'PUT', 'DELETE'])('blocks %s operations in partner preview before resolving a member', async method => {
  const request = req('admin'); request.method = method; request.query = { previewPartner: '1' };
  await expect(resolvePartner(request, 'book')).rejects.toThrow(/read-only/);
  expect(PartnerMember.findAll).not.toHaveBeenCalled();
});
it('does not let external accounts or product-scoped managers activate preview mode', async () => {
  const request = req('partner'); request.method = 'GET'; request.query = { previewPartner: '1' };
  await expect(resolvePartner(request)).rejects.toThrow(/administrators/);
  request.authContext!.roleSlug = 'manager'; request.productTypeScope = [1];
  await expect(resolvePartner(request)).rejects.toThrow(/administrators/);
});
it('rejects a preview identity outside the selected partner company', async () => {
  const request = req('admin'); request.method = 'GET'; request.query = { previewPartner: '1', previewUserId: '999' };
  (PartnerMember.findAll as jest.Mock).mockResolvedValue([{ userId: 7, role: 'owner' }]);
  (User.findAll as jest.Mock).mockResolvedValue([{ id: 7, firstName: 'Partner', lastName: 'Demo' }]);
  await expect(resolvePartner(request)).rejects.toThrow(/active member/);
});
