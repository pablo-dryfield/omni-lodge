jest.mock('../../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../../models/User.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../../models/UserType.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({
  PartnerAffiliate: { findOne: jest.fn(), create: jest.fn() },
  PartnerMember: { findOne: jest.fn() }, PartnerProfile: { findByPk: jest.fn() },
}));
jest.mock('../partnerEvents.js', () => ({ partnerEvent: jest.fn() }));
jest.mock('../partnerMutationGuard.js', () => ({ lockPartnerAccountAuthority: jest.fn() }));
jest.mock('../partnerSalesPageSettings.js', () => ({ partnerSettingsSource: jest.fn() }));
jest.mock('../../affiliateLinkService.js', () => ({ getAffiliateLinkChoices: jest.fn(), getAffiliateLinks: jest.fn(), checkAffiliateLink: jest.fn(), saveAffiliateLink: jest.fn() }));
import sequelize from '../../../config/database';
import User from '../../../models/User';
import UserType from '../../../models/UserType';
import { PartnerAffiliate, PartnerMember, PartnerProfile } from '../../../models/Partner';
import { getAffiliateLinkChoices, getAffiliateLinks, checkAffiliateLink, saveAffiliateLink } from '../../affiliateLinkService';
import { partnerEvent } from '../partnerEvents';
import { lockPartnerAccountAuthority } from '../partnerMutationGuard';
import { partnerSettingsSource } from '../partnerSalesPageSettings';
import { enablePartnerTrackingLinks, getPartnerLinkChoices, getPartnerTrackingLinks, checkPartnerTrackingLink, savePartnerTrackingLink } from '../partnerTrackingLinkService';
import type { PartnerContext } from '../partnerAccess';
import { defaultAgreement } from '../partnerPolicy';

const transaction = { LOCK: { UPDATE: 'UPDATE', SHARE: 'SHARE' } };
const partner = { id: 9, name: 'Synthetic partner', status: 'active', version: 3, agreement: { ...defaultAgreement, productIds: [28], commissionPercent: 20 } };
const admin = { partner, admin: true, actorId: 1, role: 'administrator', scopes: null } as PartnerContext;
const external = { ...admin, admin: false, actorId: 7, role: 'owner' };
const input = { userId: 7, version: 3, reason: 'Enable referral sales' };
const form = { userId: 7, label: 'Website', destinationUrl: 'https://krawlthroughkrakow.com/', utmSource: 'partner', utmMedium: 'affiliate', utmCampaign: 'website' };
const link = { userId: 7, partnerId: 9, effectiveAt: new Date('2026-12-15T12:00:00Z') };
beforeEach(() => {
  jest.resetAllMocks();
  (sequelize.transaction as jest.Mock).mockImplementation(callback => callback(transaction));
  (User.findByPk as jest.Mock).mockResolvedValue({ id: 7, firstName: 'Synthetic', lastName: 'login', email: 'synthetic@example.invalid', userTypeId: 4, status: true, approved: true });
  (UserType.findByPk as jest.Mock).mockResolvedValue({ slug: 'partner', status: true });
  (lockPartnerAccountAuthority as jest.Mock).mockResolvedValue([{ id: 1, userTypeId: 1, status: true, approved: true }, { id: 7, userTypeId: 4, status: true, approved: true }]);
  (partnerSettingsSource as jest.Mock).mockResolvedValue({ webhook: { active: false, origin: null }, sourceDigest: 'a'.repeat(64) });
  (PartnerProfile.findByPk as jest.Mock).mockResolvedValue(partner);
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ id: 11, role: 'owner', active: true });
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue(null);
  (getAffiliateLinks as jest.Mock).mockResolvedValue({ currentUserId: 7, links: [{ userId: 7 }] });
  (checkAffiliateLink as jest.Mock).mockResolvedValue({ available: false, conflictCount: 1, conflicts: [{ userId: 99 }] });
});

it('enables referral attribution on the existing Partner login and snapshots its agreement', async () => {
  const result = await enablePartnerTrackingLinks(admin, input);
  expect(result).toMatchObject({ userId: 7, partnerId: 9, alreadyEnabled: false });
  expect(PartnerAffiliate.create).toHaveBeenCalledWith({ userId: 7, partnerId: 9, effectiveAt: expect.any(Date), createdBy: 1 }, { transaction });
  expect(partnerEvent).toHaveBeenCalledWith(9, 'tracking_links.enabled', expect.objectContaining({ userId: 7, agreement: partner.agreement, reason: input.reason }), 1, null, transaction);
  expect(lockPartnerAccountAuthority).toHaveBeenCalledWith(admin, transaction, undefined, [7]);
  expect(UserType.findByPk).toHaveBeenCalledWith(4, { transaction, lock: transaction.LOCK.SHARE });
});
it('reuses an existing attribution identity without duplicating history', async () => {
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue(link);
  expect(await enablePartnerTrackingLinks(admin, input)).toMatchObject({ alreadyEnabled: true, effectiveAt: link.effectiveAt.toISOString() });
  expect(PartnerAffiliate.create).not.toHaveBeenCalled();
  expect(partnerEvent).not.toHaveBeenCalled();
});
it('does not transfer an existing identity from another partner', async () => {
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue({ ...link, partnerId: 10 });
  await expect(enablePartnerTrackingLinks(admin, input)).rejects.toMatchObject({ status: 409 });
  expect(PartnerAffiliate.create).not.toHaveBeenCalled();
});
it.each([
  { ...admin, admin: false }, { ...admin, scopes: ['admin'] },
  { ...admin, preview: { userId: 7, name: 'Owner', role: 'owner' } },
])('rejects external, token and preview attempts to enable access', async ctx => {
  await expect(enablePartnerTrackingLinks(ctx, input)).rejects.toMatchObject({ status: 403 });
  expect(sequelize.transaction).not.toHaveBeenCalled();
});
it('rejects stale configuration and ineligible member roles', async () => {
  await expect(enablePartnerTrackingLinks(admin, { ...input, version: 2 })).rejects.toMatchObject({ status: 409 });
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ role: 'developer' });
  await expect(enablePartnerTrackingLinks(admin, input)).rejects.toMatchObject({ status: 400 });
  (UserType.findByPk as jest.Mock).mockResolvedValue({ slug: 'manager', status: true });
  await expect(enablePartnerTrackingLinks(admin, input)).rejects.toMatchObject({ status: 400 });
  expect(PartnerAffiliate.create).not.toHaveBeenCalled();
});
it('requires enabled attribution before exposing any link or hint data', async () => {
  await expect(getPartnerTrackingLinks(external)).rejects.toMatchObject({ status: 403 });
  expect(getAffiliateLinks).not.toHaveBeenCalled();
});
it('scopes destination choices to the enabled login and approved products for owners, previews and admins', async () => {
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue(link);
  const choices = { products: [{ id: 28, label: 'Pub Crawl', url: form.destinationUrl }], pages: [] };
  (getAffiliateLinkChoices as jest.Mock).mockResolvedValue(choices);
  const preview = { ...external, preview: { userId: 7, name: 'Owner', role: 'owner' } };
  for (const ctx of [external, preview, admin]) {
    expect(await getPartnerLinkChoices(ctx, ctx.admin ? 7 : undefined)).toEqual(choices);
    expect(PartnerAffiliate.findOne).toHaveBeenLastCalledWith({ where: { partnerId: 9, userId: 7 } });
    expect(getAffiliateLinkChoices).toHaveBeenLastCalledWith({ id: 7, roleSlug: 'affiliate' }, [28]);
  }
  expect(getAffiliateLinkChoices).toHaveBeenCalledTimes(3);
});
it('rejects unauthorized partner destination lookups before reading the catalogue', async () => {
  await expect(getPartnerLinkChoices(external)).rejects.toMatchObject({ status: 403 });
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue(link);
  await expect(getPartnerLinkChoices(external, 8)).rejects.toMatchObject({ status: 403 });
  await expect(getPartnerLinkChoices({ ...external, scopes: ['read'] })).rejects.toMatchObject({ status: 403 });
  (PartnerMember.findOne as jest.Mock).mockResolvedValue(null);
  await expect(getPartnerLinkChoices(external)).rejects.toMatchObject({ status: 403 });
  expect(getAffiliateLinkChoices).not.toHaveBeenCalled();
});
it('uses the owner-only projection for native partners and company administrators', async () => {
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue(link);
  await getPartnerTrackingLinks(external);
  await getPartnerTrackingLinks(admin, 7);
  expect(getAffiliateLinks).toHaveBeenCalledTimes(2);
  expect(getAffiliateLinks).toHaveBeenNthCalledWith(2, { id: 7, roleSlug: 'affiliate' }, 7);
  await expect(getPartnerTrackingLinks(external, 8)).rejects.toMatchObject({ status: 403 });
});
it('preserves the real audit actor while returning only the selected account', async () => {
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue(link);
  const result = await savePartnerTrackingLink(admin, form);
  expect(saveAffiliateLink).toHaveBeenCalledWith({ id: 1, roleSlug: 'admin' }, form);
  expect(result.links).toEqual([{ userId: 7 }]);
  await savePartnerTrackingLink(external, form);
  expect(saveAffiliateLink).toHaveBeenLastCalledWith({ id: 7, roleSlug: 'affiliate' }, form);
});
it('keeps other-company conflict identities private', async () => {
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue(link);
  expect(await checkPartnerTrackingLink(external, form)).toEqual({ available: false, conflictCount: 1, conflicts: [] });
});
it('blocks edits after membership removal, suspension, or in read-only preview', async () => {
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue(link);
  (PartnerMember.findOne as jest.Mock).mockResolvedValue(null);
  await expect(savePartnerTrackingLink(external, form)).rejects.toMatchObject({ status: 403 });
  await expect(savePartnerTrackingLink({ ...external, partner: { ...partner, status: 'suspended' } } as PartnerContext, form)).rejects.toMatchObject({ status: 403 });
  await expect(savePartnerTrackingLink({ ...external, preview: { userId: 7, name: 'Owner', role: 'owner' } }, form)).rejects.toMatchObject({ status: 403 });
  expect(saveAffiliateLink).not.toHaveBeenCalled();
});
