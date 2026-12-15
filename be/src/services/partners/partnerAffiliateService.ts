import { Op, col, fn, where, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import Channel from '../../models/Channel.js';
import PaymentMethod from '../../models/PaymentMethod.js';
import Product from '../../models/Product.js';
import User from '../../models/User.js';
import UserType from '../../models/UserType.js';
import { PartnerAffiliate, PartnerEvent, PartnerMember, PartnerProfile } from '../../models/Partner.js';
import HttpError from '../../errors/HttpError.js';
import { opaqueToken, parseAgreement, positiveId, type PartnerAgreement } from './partnerPolicy.js';
import { partnerEvent } from './partnerEvents.js';

export type AffiliatePartnerLink = {
  partnerId: number; name: string; status: string; effectiveAt: string;
  userId: number; agreement: PartnerAgreement;
  history?: Array<{ effectiveAt: string; agreement: PartnerAgreement; status: string }>;
};

export async function affiliatePartnerLinks(userIds: number[], transaction?: Transaction, includeHistory = false): Promise<Map<number, AffiliatePartnerLink>> {
  if (!userIds.length) return new Map();
  const links = await PartnerAffiliate.findAll({ where: { userId: { [Op.in]: userIds } }, transaction });
  const partners = links.length ? await PartnerProfile.findAll({ where: { id: { [Op.in]: links.map(link => link.partnerId) } }, transaction }) : [];
  const byId = new Map(partners.map(partner => [partner.id, partner]));
  const events = includeHistory && partners.length ? await PartnerEvent.findAll({ where: { partnerId: { [Op.in]: partners.map(partner => partner.id) },
    type: { [Op.in]: ['affiliate.upgraded', 'tracking_links.enabled', 'agreement.updated'] } }, order: [['createdAt', 'ASC'], ['id', 'ASC']], transaction }) : [];
  return new Map(links.flatMap(link => {
    const partner = byId.get(link.partnerId);
    const upgrade = events.find(event => event.partnerId === link.partnerId && ['affiliate.upgraded', 'tracking_links.enabled'].includes(event.type) && Number(event.data.userId) === link.userId);
    const history = includeHistory ? [
      { effectiveAt: link.effectiveAt.toISOString(), agreement: (upgrade?.data.agreement as PartnerAgreement | undefined) ?? partner?.agreement!, status: 'active' },
      ...events.filter(event => event.partnerId === link.partnerId && event.type === 'agreement.updated' && event.createdAt >= link.effectiveAt)
        .map(event => ({ effectiveAt: event.createdAt.toISOString(), agreement: event.data.after as PartnerAgreement, status: String(event.data.status ?? 'active') })),
    ] : undefined;
    return partner ? [[link.userId, { partnerId: partner.id, name: partner.name, status: partner.status,
      effectiveAt: link.effectiveAt.toISOString(), userId: link.userId, agreement: partner.agreement, history }] as const] : [];
  }));
}

export async function currentAffiliatePartner(userId: number): Promise<{ partnerId: number; name: string } | null> {
  const link = (await affiliatePartnerLinks([userId])).get(userId);
  // The upgrade remains the account's destination even if a company is
  // suspended or membership is removed. Partner routes enforce live access;
  // suspension must not silently restore the standalone affiliate portal.
  return link ? { partnerId: link.partnerId, name: link.name } : null;
}

/** Company administrators explicitly link an affiliate identity to one agreement.
 * The affiliate login and its existing attribution/payout records remain intact.
 */
export async function upgradeAffiliateToPartner(actorId: number, input: Record<string, unknown>) {
  const userId = positiveId(input.userId);
  const role = input.role ?? 'owner';
  if (!['owner', 'agent'].includes(String(role))) throw new HttpError(400, 'Choose an owner or agent role.');
  const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
  if (!reason || reason.length > 1000) throw new HttpError(400, 'Record a reason for enabling partner access.');
  const existingPartnerId = input.partnerId == null ? null : positiveId(input.partnerId);
  const agreement = existingPartnerId ? null : parseAgreement(input.agreement);
  if (agreement && (!agreement.productIds.length || await Product.count({ where: { id: { [Op.in]: agreement.productIds }, status: true } }) !== agreement.productIds.length)) {
    throw new HttpError(400, 'Select at least one active approved experience.');
  }
  return sequelize.transaction(async transaction => {
    // Payouts take the same user lock, so the upgrade cannot race a payout.
    const user = await User.findByPk(userId, { transaction, lock: transaction.LOCK.UPDATE });
    const userRole = user ? await UserType.findByPk(user.userTypeId, { transaction }) : null;
    if (!user || !user.status || !user.approved || userRole?.slug !== 'affiliate') throw new HttpError(400, 'Select an active, approved affiliate account.');
    const prior = await PartnerAffiliate.findOne({ where: { userId }, transaction });
    if (prior) {
      if (existingPartnerId === prior.partnerId) return { partnerId: prior.partnerId, userId, effectiveAt: prior.effectiveAt.toISOString(), alreadyLinked: true };
      throw new HttpError(409, 'This affiliate already has a partner agreement. Open that partner instead.');
    }
    let partner: PartnerProfile;
    if (existingPartnerId) {
      const row = await PartnerProfile.findByPk(existingPartnerId, { transaction, lock: transaction.LOCK.UPDATE });
      if (!row || row.status !== 'active') throw new HttpError(400, 'Select an active partner company.');
      if (Number(input.partnerVersion) !== row.version) throw new HttpError(409, 'The partner agreement changed. Reload it before linking this affiliate.');
      partner = row;
    } else {
      let channel: Channel | null;
      if (input.channelId != null) {
        channel = await Channel.findByPk(positiveId(input.channelId), { transaction, lock: transaction.LOCK.UPDATE });
        if (!channel) throw new HttpError(400, 'Select an existing Channel.');
      } else {
        const name = typeof input.name === 'string' ? input.name.trim() : '';
        if (!name || name.length > 160) throw new HttpError(400, 'Enter a partner company name up to 160 characters.');
        const paymentMethodId = positiveId(input.paymentMethodId);
        if (!await PaymentMethod.findByPk(paymentMethodId, { transaction })) throw new HttpError(400, 'Select a Channel payment method.');
        if (await Channel.findOne({ where: where(fn('lower', col('name')), name.toLowerCase()), transaction })) {
          throw new HttpError(409, 'A Channel with this name exists. Select that Channel instead.');
        }
        channel = await Channel.create({ name, description: `Partner created from affiliate #${userId}`, apiKey: '', apiSecret: '', paymentMethodId, createdBy: actorId }, { transaction });
      }
      if (await PartnerProfile.findOne({ where: { channelId: channel.id }, transaction })) throw new HttpError(409, 'This Channel already has a partner. Choose the existing partner option.');
      partner = await PartnerProfile.create({ channelId: channel.id, publicCode: opaqueToken(), name: channel.name, agreement: agreement!, createdBy: actorId, version: 1 }, { transaction });
      await partnerEvent(partner.id, 'partner.created', { channelId: channel.id, agreement, sourceAffiliateUserId: userId }, actorId, null, transaction);
    }
    const [member] = await PartnerMember.findOrCreate({ where: { partnerId: partner.id, userId }, defaults: { role, active: true }, transaction });
    await member.update({ role, active: true }, { transaction });
    const effectiveAt = new Date();
    await PartnerAffiliate.create({ partnerId: partner.id, userId, effectiveAt, createdBy: actorId }, { transaction });
    await partnerEvent(partner.id, 'affiliate.upgraded', { userId, role, effectiveAt: effectiveAt.toISOString(), previousRate: Number(user.affiliateCommissionRate), agreement: partner.agreement, reason }, actorId, null, transaction);
    return { partnerId: partner.id, userId, effectiveAt: effectiveAt.toISOString(), alreadyLinked: false };
  });
}
