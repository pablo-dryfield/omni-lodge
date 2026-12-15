import { Op, type Transaction } from 'sequelize';
import Booking from '../../models/Booking.js';
import StorefrontOrder from '../../models/StorefrontOrder.js';
import { PartnerBooking } from '../../models/Partner.js';
import type { AffiliatePartnerLink } from './partnerAffiliateService.js';
import { calculateReferralCommissions, partnerAgreementAt, orderKey, isRemoved, type ReferralCommissionLine, type ReferralCommissionOverride } from './partnerAffiliatePolicy.js';

export async function partnerReferralOverrides(
  rows: Array<ReferralCommissionLine & { affiliateUserId: number | null }>,
  links: Map<number, AffiliatePartnerLink>,
  attribute: (line: ReferralCommissionLine) => number | null,
  transaction?: Transaction,
): Promise<Map<number, ReferralCommissionOverride>> {
  const result = new Map<number, ReferralCommissionOverride>();
  if (!rows.length) return result;
  const publicIds = [...new Set(rows.map(line => line.platformOrderId).filter((value): value is string => Boolean(value && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value))))];
  const orders = publicIds.length ? await StorefrontOrder.findAll({ where: { publicId: { [Op.in]: publicIds } }, attributes: ['id', 'publicId'], transaction }) : [];
  const partnerSales = orders.length ? await PartnerBooking.findAll({ where: { orderId: { [Op.in]: orders.map(order => order.id) } }, attributes: ['id', 'orderId', 'partnerId'], transaction }) : [];
  const managed = new Map(partnerSales.map(sale => [orders.find(order => Number(order.id) === Number(sale.orderId))!.publicId, sale]));
  const candidates = rows.filter(line => {
    const sale = managed.get(line.platformOrderId ?? '');
    if (sale) {
      result.set(line.id, { amount: 0, eligible: false, reason: `Commission is settled through partner booking #${sale.id}.`, partnerId: sale.partnerId, partnerName: 'Partner booking', settlement: 'partner' });
      return false;
    }
    const link = links.get(line.affiliateUserId ?? 0);
    return link && line.sourceReceivedAt != null && new Date(line.sourceReceivedAt).getTime() >= new Date(link.effectiveAt).getTime();
  });
  const orderIds = [...new Set(candidates.map(line => line.platformOrderId).filter((value): value is string => Boolean(value)))];
  // Include all order lines, even outside the report dates, so filters cannot
  // multiply a booking-level commission or change a line's allocated share.
  const siblings = orderIds.length ? await Booking.findAll({ where: { platformOrderId: { [Op.in]: orderIds } },
    attributes: ['id', 'productId', 'platform', 'platformOrderId', 'sourceReceivedAt', 'experienceDate', 'experienceStartAt', 'partySizeTotal', 'baseAmount', 'priceNet', 'refundedAmount', 'currency', 'status', 'utmSource', 'utmMedium', 'utmCampaign'], transaction }) : [];
  const groups = new Map<string, typeof candidates>();
  candidates.forEach(line => {
    const link = links.get(line.affiliateUserId!)!;
    const agreement = partnerAgreementAt(link, line.sourceReceivedAt!);
    const key = `${line.affiliateUserId}:${orderKey(line)}:${agreement.effectiveAt}`;
    if (!groups.has(key)) {
      const peers = line.platformOrderId ? siblings.filter(peer => peer.platform === line.platform && peer.platformOrderId === line.platformOrderId && peer.sourceReceivedAt != null
        && peer.sourceReceivedAt.getTime() >= new Date(link.effectiveAt).getTime()
        && partnerAgreementAt(link, peer.sourceReceivedAt.toISOString()).effectiveAt === agreement.effectiveAt
        && attribute(peer as unknown as ReferralCommissionLine) === line.affiliateUserId)
        .map(peer => ({ ...peer.get({ plain: true }), id: Number(peer.id), productId: peer.productId, platform: peer.platform, platformOrderId: peer.platformOrderId, sourceReceivedAt: peer.sourceReceivedAt?.toISOString() ?? null, experienceDate: peer.experienceDate, partySizeTotal: Number(peer.partySizeTotal), baseAmount: Number(peer.baseAmount), currency: peer.currency, affiliateUserId: line.affiliateUserId } as ReferralCommissionLine & { affiliateUserId: number | null })) : [];
      groups.set(key, peers.length ? peers : [line]);
    }
  });
  for (const lines of groups.values()) {
    const link = links.get(lines[0].affiliateUserId!)!;
    const snapshot = partnerAgreementAt(link, lines[0].sourceReceivedAt!);
    const base = { partnerId: link.partnerId, partnerName: link.name, settlement: 'affiliate' as const };
    try {
      if (snapshot.status !== 'active') throw new Error('The partner agreement was suspended when this booking arrived.');
      const amounts = calculateReferralCommissions(snapshot.agreement, lines);
      lines.forEach(line => result.set(line.id, { ...base, amount: amounts.get(line.id) ?? 0, eligible: !isRemoved(line), reason: isRemoved(line) ? 'Booking is cancelled or disputed.' : null }));
    } catch (error) {
      lines.forEach(line => result.set(line.id, { ...base, amount: 0, eligible: false, reason: error instanceof Error ? error.message : 'Review the partner commission configuration.' }));
    }
  }
  return result;
}
