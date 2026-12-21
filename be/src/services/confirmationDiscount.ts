import type { Transaction } from 'sequelize';
import type StorefrontPromotion from '../models/StorefrontPromotion.js';
import { isPersonalRecoveryPromotion, promotionRules, type PromotionBasis, type PromotionScope } from './storefrontPromotionRules.js';

export type ConfirmationDiscount = {
  code: string;
  type: 'percentage' | 'fixed';
  value: number;
  applicationBasis: PromotionBasis;
  discountScope: PromotionScope;
  coverage: 'store' | 'selected' | 'listed';
  productIds: number[];
  minSubtotal: number;
  validTo: string | null;
};

type Promotion = Pick<StorefrontPromotion,
  'code' | 'type' | 'currency' | 'maxRedemptions' | 'redemptionCount'
  | 'validFrom' | 'validTo' | 'isActive' | 'metadata'
> & {
  // PostgreSQL DECIMAL values can arrive as strings.
  value: number | string;
  minSubtotal: number | string;
};

const isId = (id: unknown): id is number => Number.isInteger(id) && Number(id) > 0 && Number(id) <= 2147483647;
const isDate = (date: Date) => date instanceof Date && Number.isFinite(date.getTime());
const isAmount = (value: number | string) =>
  (typeof value === 'string' || typeof value === 'number') && /^\d{1,10}(?:\.\d{1,2})?$/.test(String(value));

// This is an offer for a future PLN cart. Only checkout can verify that
// cart's subtotal and final discount, or redeem the promotion.
export function makeConfirmationDiscount(
  promotion: Promotion | null | undefined, productIds: number[], reservedCount: number, now: Date,
): ConfirmationDiscount | null {
  if (!promotion || promotion.isActive !== true || !Array.isArray(productIds) || !isDate(now)) return null;
  const { code, type, currency, maxRedemptions, redemptionCount, validFrom, validTo, metadata } = promotion;
  if (isPersonalRecoveryPromotion(metadata)) return null;
  if (typeof code !== 'string' || !code || code.length > 64 || code !== code.trim().toUpperCase()
    || /[\u0000-\u001f\u007f<>]/.test(code) || (type !== 'percentage' && type !== 'fixed')
    || (currency !== null && currency !== 'PLN') || !isAmount(promotion.value) || !isAmount(promotion.minSubtotal)) return null;
  const value = Number(promotion.value);
  if (value <= 0 || (type === 'percentage' && value > 100)
    || (validFrom !== null && (!isDate(validFrom) || validFrom > now))
    || (validTo !== null && (!isDate(validTo) || validTo < now))
    || (validFrom && validTo && validTo <= validFrom)) return null;
  if (!Number.isSafeInteger(reservedCount) || reservedCount < 0
    || !Number.isSafeInteger(redemptionCount) || redemptionCount < 0
    || (maxRedemptions !== null && (!Number.isSafeInteger(maxRedemptions)
      || redemptionCount + reservedCount >= maxRedemptions))) return null;

  if (metadata !== null && (typeof metadata !== 'object' || Array.isArray(metadata))) return null;
  const rules = promotionRules(metadata);
  if ((metadata?.applicationBasis !== undefined && metadata.applicationBasis !== rules.applicationBasis)
    || (metadata?.discountScope !== undefined && metadata.discountScope !== rules.discountScope)) return null;
  const scope = metadata?.productIds;
  // A genuinely empty product list is unrestricted. A malformed restriction
  // must never accidentally turn a scoped promotion into a site-wide offer.
  if (scope !== undefined && (!Array.isArray(scope) || !scope.every(isId))) return null;
  const eligible = [...new Set(productIds.filter(id => isId(id) && (!scope?.length || scope.includes(id))))];
  if (!eligible.length) return null;
  // Matching every recommendation does not imply matching the whole store.
  // Keep the IDs of activities outside this placement private.
  const coverage = !scope?.length ? 'store'
    : scope.some(id => !eligible.includes(id)) ? 'selected' : 'listed';
  return {
    code, type, value, ...rules, coverage, productIds: eligible,
    minSubtotal: Number(promotion.minSubtotal), validTo: validTo?.toISOString() ?? null,
  };
}

export async function resolveConfirmationDiscount(
  promotionId: number | null | undefined, productIds: number[], transaction?: Transaction,
): Promise<ConfirmationDiscount | null> {
  if (!isId(promotionId) || !Array.isArray(productIds) || !productIds.some(isId)) return null;
  try {
    // Keep the mock preview and placements without a discount independent of database setup.
    const { default: Promotions } = await import('../models/StorefrontPromotion.js');
    const { getActivePromotionReservationCounts } = await import('./storefrontResourceReservationAvailabilityService.js');
    const load = async (tx?: Transaction) => {
      const promotion = await Promotions.findByPk(promotionId, { transaction: tx });
      if (!promotion) return null;
      const now = new Date();
      const reservations = await getActivePromotionReservationCounts([promotionId], tx, now);
      return makeConfirmationDiscount(promotion, productIds, reservations.get(promotionId) ?? 0, now);
    };
    if (!transaction) return await load();
    // Isolate both optional reads so a SQL error cannot abort the confirmation transaction.
    const { default: database } = await import('../config/database.js');
    return await database.transaction({ transaction }, load);
  } catch {
    return null;
  }
}
