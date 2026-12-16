import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import User from '../../models/User.js';
import UserType from '../../models/UserType.js';
import { PartnerAffiliate, PartnerMember, PartnerProfile } from '../../models/Partner.js';
import { checkAffiliateLink, getAffiliateLinkChoices, getAffiliateLinks, saveAffiliateLink, type AffiliateLinkInput } from '../affiliateLinkService.js';
import type { PartnerContext } from './partnerAccess.js';
import { partnerEvent } from './partnerEvents.js';
import { positiveId } from './partnerPolicy.js';

/** Enabling referral attribution reuses the partner's existing login and
 * commission agreement. The durable association also preserves payout history. */
export async function enablePartnerTrackingLinks(ctx: PartnerContext, input: Record<string, unknown>) {
  if (!ctx.admin || ctx.preview || ctx.scopes || !ctx.actorId) throw new HttpError(403, 'Only company-wide administrators can enable tracking links.');
  const userId = positiveId(input.userId);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason || reason.length > 1000) throw new HttpError(400, 'Record a reason for enabling tracking links.');
  return sequelize.transaction(async transaction => {
    // Keep the same user -> partner lock order as affiliate upgrades/payouts.
    const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    const role = user ? await UserType.findByPk(user.userTypeId, { transaction }) : null;
    if (!user || !user.status || !user.approved || !['affiliate', 'partner'].includes(role?.slug ?? '')) {
      throw new HttpError(400, 'Choose an active, approved Partner or Affiliate login.');
    }
    const partner = await PartnerProfile.findByPk(ctx.partner.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!partner || partner.status !== 'active') throw new HttpError(400, 'Tracking links require an active partner company.');
    if (Number(input.version) !== partner.version) throw new HttpError(409, 'The partner agreement changed. Reload it before enabling tracking links.');
    const member = await PartnerMember.findOne({ where: { partnerId: partner.id, userId, active: true }, transaction, lock: transaction.LOCK.UPDATE });
    if (!member || !['owner', 'agent'].includes(member.role)) throw new HttpError(400, 'Choose an active owner or agent from this partner team.');
    const prior = await PartnerAffiliate.findOne({ where: { userId }, transaction });
    if (prior) {
      if (prior.partnerId !== partner.id) throw new HttpError(409, 'This login already has tracking links with another partner. Its existing attribution cannot be transferred.');
      return { userId, partnerId: partner.id, effectiveAt: prior.effectiveAt.toISOString(), alreadyEnabled: true };
    }
    const effectiveAt = new Date();
    await PartnerAffiliate.create({ userId, partnerId: partner.id, effectiveAt, createdBy: ctx.actorId }, { transaction });
    await partnerEvent(partner.id, 'tracking_links.enabled', { userId, role: member.role, effectiveAt: effectiveAt.toISOString(), agreement: partner.agreement, reason }, ctx.actorId, null, transaction);
    return { userId, partnerId: partner.id, effectiveAt: effectiveAt.toISOString(), alreadyEnabled: false };
  });
}

async function trackingOwner(ctx: PartnerContext, requested: unknown, writing = false): Promise<number> {
  if (ctx.scopes || !ctx.actorId || (writing && ctx.preview)) throw new HttpError(403, 'Tracking links require an interactive partner account. Preview is read-only.');
  const userId = positiveId(requested ?? ctx.actorId);
  if (!ctx.admin && userId !== ctx.actorId) throw new HttpError(403, 'You can only manage your own tracking links.');
  const link = await PartnerAffiliate.findOne({ where: { partnerId: ctx.partner.id, userId } });
  if (!link) throw new HttpError(403, 'Tracking links have not been enabled for this partner login.');
  if (!ctx.admin || writing) {
    if (ctx.partner.status !== 'active') throw new HttpError(403, 'This partner account is suspended.');
    const member = await PartnerMember.findOne({ where: { partnerId: ctx.partner.id, userId, active: true } });
    const user = await User.findByPk(userId, { attributes: ['id', 'status', 'approved'] });
    if (!member || !['owner', 'agent'].includes(member.role) || !user?.status || !user.approved) throw new HttpError(403, 'Active partner owner or agent access is required.');
  }
  return userId;
}

export async function getPartnerLinkChoices(ctx: PartnerContext, requested?: unknown) {
  const userId = await trackingOwner(ctx, requested);
  return getAffiliateLinkChoices({ id: userId, roleSlug: 'affiliate' }, ctx.partner.agreement.productIds ?? []);
}

export async function getPartnerTrackingLinks(ctx: PartnerContext, requested?: unknown) {
  const userId = await trackingOwner(ctx, requested);
  // Use the existing owner projection even for internal administrators. The
  // partner page never receives another company's links or user directory.
  return getAffiliateLinks({ id: userId, roleSlug: 'affiliate' }, userId);
}

export async function checkPartnerTrackingLink(ctx: PartnerContext, input: AffiliateLinkInput) {
  const userId = await trackingOwner(ctx, input.userId, true);
  const result = await checkAffiliateLink({ id: ctx.actorId!, roleSlug: ctx.admin ? 'admin' : 'affiliate' }, { ...input, userId });
  return { ...result, conflicts: [] };
}

export async function savePartnerTrackingLink(ctx: PartnerContext, input: AffiliateLinkInput) {
  const userId = await trackingOwner(ctx, input.userId, true);
  // Preserve the real administrator/member as the configuration audit actor.
  await saveAffiliateLink({ id: ctx.actorId!, roleSlug: ctx.admin ? 'admin' : 'affiliate' }, { ...input, userId });
  return getPartnerTrackingLinks(ctx, userId);
}
