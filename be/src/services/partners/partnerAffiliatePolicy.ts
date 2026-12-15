import { calculatePartnerCommission, defaultCommissionRule, earnedRuleCommission } from './partnerCommission.js';
import type { AffiliatePartnerLink } from './partnerAffiliateService.js';
import type { PartnerAgreement } from './partnerPolicy.js';
import type { StorefrontQuoteItem } from '../storefrontCommerceService.js';

export type ReferralCommissionLine = {
  id: number; productId: number | null; platform: string; platformOrderId: string | null;
  sourceReceivedAt: string | null; experienceDate: string | null; experienceStartAt?: Date | string | null;
  partySizeTotal: number; baseAmount: number; priceNet?: string | number | null;
  refundedAmount?: string | number | null; currency: string | null; status?: string;
  utmSource?: string | null; utmMedium?: string | null; utmCampaign?: string | null;
};
export type ReferralCommissionOverride = { amount: number; eligible: boolean; reason: string | null; partnerId: number; partnerName: string; settlement: 'affiliate' | 'partner' };
const minor = (value: number) => Math.round((value + Number.EPSILON) * 100);
export const orderKey = (line: ReferralCommissionLine) => JSON.stringify([line.platform, line.platformOrderId || `booking:${line.id}`]);
export const isRemoved = (line: ReferralCommissionLine) => ['cancelled', 'rejected', 'disputed'].includes(line.status ?? '');

/** Use the existing partner calculation and allocate each group once, in minor
 * units. A fixed booking fee is not multiplied by the number of booking rows.
 */
export function calculateReferralCommissions(agreement: PartnerAgreement, lines: ReferralCommissionLine[]): Map<number, number> {
  const active = lines.filter(line => !isRemoved(line) && line.partySizeTotal > 0);
  const result = new Map(lines.map(line => [line.id, 0]));
  if (!active.length) return result;
  if (active.some(line => line.currency !== 'PLN')) throw new Error('Partner referral commission requires a PLN booking.');
  if (active.some(line => line.productId == null || !agreement.productIds.includes(line.productId))) throw new Error('This experience is not approved in the partner agreement.');
  const original = (line: ReferralCommissionLine) => Math.max(0, Number(line.priceNet ?? (line.baseAmount + Number(line.refundedAmount ?? 0))));
  const total = active.reduce((sum, line) => sum + minor(original(line)), 0) / 100;
  if (total <= 0) return result;
  const quote = { currency: 'PLN', discountTotal: 0, total, items: active.map(line => ({ productId: line.productId!, quantity: line.partySizeTotal,
    total: original(line), experienceDate: line.experienceDate, experienceTime: line.experienceStartAt ? new Date(line.experienceStartAt).toISOString() : null })) as StorefrontQuoteItem[] };
  const calculation = calculatePartnerCommission(agreement, quote);
  const overrides = new Set((agreement.productCommissions ?? []).map(entry => entry.productId));
  for (const group of calculation.groups) {
    const members = active.filter(line => (overrides.has(line.productId!) ? line.productId : null) === group.productId);
    const retained = members.reduce((sum, line) => sum + minor(Math.max(0, line.baseAmount)), 0) / 100;
    const earned = earnedRuleCommission({ ...calculation, total: group.base, groups: [group] }, retained);
    if (earned <= 0) continue;
    const departure = (line: ReferralCommissionLine) => JSON.stringify([line.productId, line.experienceDate, line.experienceStartAt ?? null]);
    const departureCounts = new Map<string, number>();
    members.forEach(line => departureCounts.set(departure(line), (departureCounts.get(departure(line)) ?? 0) + 1));
    const weights = members.map(line => group.rule.type === 'percentage' ? Math.max(0, line.baseAmount)
      : group.rule.basis === 'person' ? line.partySizeTotal
      : group.rule.basis === 'experience' ? 1 / departureCounts.get(departure(line))! : original(line));
    const weightTotal = weights.reduce((sum, weight) => sum + weight, 0);
    const amount = minor(earned);
    const shares = weights.map(weight => Math.floor(amount * weight / weightTotal));
    let remaining = amount - shares.reduce((sum, share) => sum + share, 0);
    const priority = weights.map((weight, index) => ({ index, fraction: amount * weight / weightTotal - shares[index] }))
      .sort((a, b) => b.fraction - a.fraction || members[a.index].id - members[b.index].id);
    for (const { index } of priority) if (remaining > 0) { shares[index]++; remaining--; }
    members.forEach((line, index) => result.set(line.id, shares[index] / 100));
  }
  return result;
}

export const partnerRuleDescription = (agreement: PartnerAgreement, productId?: number | null): string => {
  const rule = agreement.productCommissions?.find(entry => entry.productId === productId)?.rule ?? defaultCommissionRule(agreement);
  return `${rule.value}${rule.type === 'percentage' ? '%' : ' PLN'} per ${rule.basis}`;
};

export function partnerAgreementAt(link: AffiliatePartnerLink, sourceReceivedAt: string) {
  const applicable = link.history?.filter(entry => new Date(entry.effectiveAt).getTime() <= new Date(sourceReceivedAt).getTime()).at(-1);
  return applicable ?? { effectiveAt: link.effectiveAt, agreement: link.agreement, status: link.status };
}
