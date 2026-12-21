export type PromotionBasis = 'booking' | 'person';
export type PromotionScope = 'tour' | 'tour_and_addons';

// A recovery coupon belongs to one recipient and itinerary, even if its binding
// is damaged. Never offer it through a reusable placement or a shared coupon rule.
export const isPersonalRecoveryPromotion = (metadata?: Record<string, unknown> | null): boolean =>
  metadata != null && Object.hasOwn(metadata, 'cartFollowup');

export const promotionDiscountAmount = (
  type: 'percentage' | 'fixed', value: number,
  items: { quantity: number; baseTotal: number; total: number }[],
  rules: { applicationBasis: PromotionBasis; discountScope: PromotionScope },
): number => {
  const eligible = (item: typeof items[number]) => rules.discountScope === 'tour' ? item.baseTotal : item.total;
  const remaining = Math.round((items.reduce((sum, item) => sum + eligible(item), 0) + Number.EPSILON) * 100) / 100;
  const raw = type === 'percentage' ? remaining * value / 100 : rules.applicationBasis === 'person'
    ? items.reduce((sum, item) => sum + Math.min(eligible(item), value * item.quantity), 0) : value;
  return Math.round((Math.min(remaining, Math.max(0, raw)) + Number.EPSILON) * 100) / 100;
};

export const promotionRules = (metadata?: Record<string, unknown> | null) => ({
  applicationBasis: metadata?.applicationBasis === 'person' ? 'person' as const : 'booking' as const,
  discountScope: metadata?.discountScope === 'tour' ? 'tour' as const : 'tour_and_addons' as const,
});

export const promotionMinGuests = (metadata?: Record<string, unknown> | null): number =>
  Number.isSafeInteger(metadata?.minGuests) && Number(metadata?.minGuests) > 0 ? Number(metadata!.minGuests) : 1;

export const supportsEcwidPromotion = (metadata?: Record<string, unknown> | null): boolean => {
  const rules = promotionRules(metadata);
  return !isPersonalRecoveryPromotion(metadata) && promotionMinGuests(metadata) === 1 && rules.applicationBasis === 'booking' && rules.discountScope === 'tour_and_addons';
};

export const requireEcwidPromotionSupport = (metadata?: Record<string, unknown> | null): void => {
  if (!supportsEcwidPromotion(metadata)) {
    throw new Error('Per-person, group-size and tour-only discounts cannot be synchronized to Ecwid. Save this code in OmniLodge only.');
  }
};
