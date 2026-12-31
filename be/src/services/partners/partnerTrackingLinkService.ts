import type { Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import User from '../../models/User.js';
import UserType from '../../models/UserType.js';
import { PartnerAffiliate, PartnerMember, PartnerProfile } from '../../models/Partner.js';
import { checkAffiliateLink, getAffiliateLinkChoices, getAffiliateLinks, previewAffiliateLink, saveAffiliateLink, type AffiliateLinkInput } from '../affiliateLinkService.js';
import type { PartnerContext } from './partnerAccess.js';
import { partnerEvent } from './partnerEvents.js';
import { positiveId } from './partnerPolicy.js';
import { lockPartnerAccountAuthority, lockedPartnerMutation, partnerMutationReason } from './partnerMutationGuard.js';
import { partnerSettingsSource } from './partnerSalesPageSettings.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../mcp/businessReceipts.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import { resultDigest } from '../mcp/canonicalJson.js';
import { withSystemManagementConfigLock } from '../configService.js';

const activationAdmin = (ctx: PartnerContext) => {
  if (!ctx.admin || ctx.preview || ctx.scopes || !ctx.actorId) throw new HttpError(403, 'Only company-wide administrators can enable tracking links.');
};
export async function previewPartnerTrackingActivation(ctx: PartnerContext, input: Record<string, unknown>, transaction?: Transaction) {
  activationAdmin(ctx);
  const userId = positiveId(input.userId);
  const user = await User.findByPk(userId, { attributes: ['id', 'firstName', 'lastName', 'email', 'userTypeId', 'status', 'approved'], transaction });
  const role = user ? await UserType.findByPk(user.userTypeId, { attributes: ['id', 'slug', 'status'], transaction }) : null;
  if (!user || !user.status || !user.approved || !role?.status || !['affiliate', 'partner'].includes(role.slug ?? ''))
    throw new HttpError(400, 'Choose an active, approved Partner or Affiliate login.');
  if (ctx.partner.status !== 'active') throw new HttpError(400, 'Tracking links require an active partner company.');
  const locking = transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
  const member = await PartnerMember.findOne({ where: { partnerId: ctx.partner.id, userId, active: true }, ...locking });
  if (!member || !['owner', 'agent'].includes(member.role)) throw new HttpError(400, 'Choose an active owner or agent from this partner team.');
  const prior = await PartnerAffiliate.findOne({ where: { userId }, ...locking });
  if (prior && prior.partnerId !== ctx.partner.id) throw new HttpError(409, 'This login already has tracking links with another partner. Its existing attribution cannot be transferred.');
  const config = await partnerSettingsSource(ctx.partner, transaction);
  const before = { partner: { id: Number(ctx.partner.id), name: ctx.partner.name, status: ctx.partner.status, version: ctx.partner.version, agreement: ctx.partner.agreement },
    user: { id: user.id, name: [user.firstName, user.lastName].filter(Boolean).join(' '), email: user.email, userTypeId: user.userTypeId, role: role.slug },
    member: { id: member.id, role: member.role, active: member.active },
    association: prior ? { partnerId: Number(prior.partnerId), effectiveAt: prior.effectiveAt.toISOString() } : null, webhook: config.webhook };
  return { before, sourceDigest: resultDigest({ before, configurationRevision: config.sourceDigest }), alreadyEnabled: Boolean(prior), proposed: { partnerId: Number(ctx.partner.id), userId } };
}

/** Enabling referral attribution reuses the partner's existing login and
 * commission agreement. The durable association also preserves payout history. */
export async function enablePartnerTrackingLinks(ctx: PartnerContext, input: Record<string, unknown>, context?: VerifiedMcpWriteContext) {
  activationAdmin(ctx);
  const userId = positiveId(input.userId);
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason || reason.length > 1000) throw new HttpError(400, 'Record a reason for enabling tracking links.');
  return sequelize.transaction(async transaction => {
    if (context) await beginMcpBusinessMutation(context, transaction);
    // Freeze both identities before the partner, matching native upgrades and
    // payouts. Acquire the target role before the parent too: another owner may
    // hold that role while waiting to save this same partner's settings.
    const users = await lockPartnerAccountAuthority(ctx, transaction, context, [userId]);
    const user = users.find(row => row.id === userId);
    const role = user ? await UserType.findByPk(user.userTypeId, { transaction, lock: transaction.LOCK.SHARE }) : null;
    if (!user || !user.status || !user.approved || !role?.status || !['affiliate', 'partner'].includes(role.slug ?? '')) {
      throw new HttpError(400, 'Choose an active, approved Partner or Affiliate login.');
    }
    const partner = await PartnerProfile.findByPk(ctx.partner.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!partner || partner.status !== 'active') throw new HttpError(400, 'Tracking links require an active partner company.');
    if (Number(input.version) !== partner.version) throw new HttpError(409, 'The partner agreement changed. Reload it before enabling tracking links.');
    const state = await previewPartnerTrackingActivation({ ...ctx, partner }, { userId }, transaction);
    if (context && state.sourceDigest !== input.expectedSourceDigest) throw new HttpError(409, 'The login, membership, agreement or webhook changed. Review tracking activation again.');
    if (state.before.association) {
      if (context) throw new HttpError(409, 'Tracking links are already enabled. Recover the existing operation instead of repeating it.');
      return { userId, partnerId: partner.id, effectiveAt: state.before.association.effectiveAt, alreadyEnabled: true };
    }
    const effectiveAt = new Date();
    await PartnerAffiliate.create({ userId, partnerId: partner.id, effectiveAt, createdBy: ctx.actorId }, { transaction });
    await partnerEvent(partner.id, 'tracking_links.enabled', { userId, role: state.before.member.role, effectiveAt: effectiveAt.toISOString(), agreement: partner.agreement, reason }, ctx.actorId, null, transaction);
    const result = { userId, partnerId: partner.id, effectiveAt: effectiveAt.toISOString(), alreadyEnabled: false };
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
    return result;
  });
}

export async function trackingOwner(ctx: PartnerContext, requested: unknown, writing = false, transaction?: Transaction): Promise<number> {
  if (ctx.scopes || !ctx.actorId || (writing && ctx.preview)) throw new HttpError(403, 'Tracking links require an interactive partner account. Preview is read-only.');
  const userId = positiveId(requested ?? ctx.actorId);
  if (!ctx.admin && userId !== ctx.actorId) throw new HttpError(403, 'You can only manage your own tracking links.');
  const locking = transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
  const link = await PartnerAffiliate.findOne({ where: { partnerId: ctx.partner.id, userId }, ...locking });
  if (!link) throw new HttpError(403, 'Tracking links have not been enabled for this partner login.');
  if (!ctx.admin || writing) {
    if (ctx.partner.status !== 'active') throw new HttpError(403, 'This partner account is suspended.');
    const member = await PartnerMember.findOne({ where: { partnerId: ctx.partner.id, userId, active: true }, ...locking });
    const user = await User.findByPk(userId, { attributes: ['id', 'status', 'approved'], transaction });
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

export type PartnerTrackingLinkInput = AffiliateLinkInput & { draftId?: string; expectedSourceDigest?: string; reason?: string };

export async function previewPartnerTrackingLink(ctx: PartnerContext, input: PartnerTrackingLinkInput, transaction?: Transaction) {
  const userId = await trackingOwner(ctx, input.userId, true, transaction);
  if (!input.id && !input.draftId) throw new HttpError(400, 'New links require a stable UUID draft ID.');
  const actor = { id: ctx.actorId!, roleSlug: ctx.admin ? 'admin' : 'affiliate' };
  const link = await previewAffiliateLink(actor, { ...input, userId }, input.draftId);
  const settings = await partnerSettingsSource(ctx.partner, transaction);
  const member = await PartnerMember.findOne({ where: { partnerId: ctx.partner.id, userId, active: true }, transaction });
  return { before: link.before, proposed: link.proposed, userId, partnerId: Number(ctx.partner.id), partnerName: ctx.partner.name,
    webhook: settings.webhook, linkSourceDigest: link.sourceDigest,
    sourceDigest: resultDigest({ link: link.sourceDigest, partner: settings.sourceDigest, agreement: ctx.partner.agreement, status: ctx.partner.status,
      association: { userId, partnerId: ctx.partner.id }, member: member ? { id: member.id, role: member.role, active: member.active } : null }) };
}

export async function savePartnerTrackingLink(ctx: PartnerContext, input: PartnerTrackingLinkInput, context?: VerifiedMcpWriteContext) {
  if (context) {
    const requested = positiveId(input.userId ?? ctx.actorId), reason = partnerMutationReason(input, context)!;
    // Share native config serialization, then operation -> users -> partner ->
    // membership/webhooks. No uncommitted global config projection is loaded.
    return withSystemManagementConfigLock(async transaction => {
      const current = await lockedPartnerMutation(ctx, transaction, context, 'read', [requested]);
      const state = await previewPartnerTrackingLink(current, input, transaction);
      if (state.sourceDigest !== input.expectedSourceDigest) throw new HttpError(409, 'The link, attribution, membership, agreement or webhook changed. Review it again.');
      const result = await saveAffiliateLink({ id: current.actorId!, roleSlug: current.admin ? 'admin' : 'affiliate' }, { ...input, userId: state.userId },
        { draftId: input.draftId, expectedSourceDigest: state.linkSourceDigest, savedLinkOnly: true });
      await partnerEvent(current.partner.id, 'tracking_link.saved', { before: state.before, after: result, reason }, current.actorId, null, transaction);
      await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
      return result;
    });
  }
  const userId = await trackingOwner(ctx, input.userId, true);
  // Preserve the real administrator/member as the configuration audit actor.
  await saveAffiliateLink({ id: ctx.actorId!, roleSlug: ctx.admin ? 'admin' : 'affiliate' }, { ...input, userId });
  return getPartnerTrackingLinks(ctx, userId);
}
