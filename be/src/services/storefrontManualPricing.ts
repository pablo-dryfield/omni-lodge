import HttpError from '../errors/HttpError.js';

/** Staff-authored price only. Public cart inputs must never supply this option. */
export const parseAmountBeforeDiscountOverride = (value: unknown): number | null => {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'number' && typeof value !== 'string') {
    throw new HttpError(400, 'Manual amount before discounts must be a number.');
  }
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new HttpError(400, 'Manual amount before discounts must be greater than zero.');
  }
  if (parsed > 1_000_000) throw new HttpError(400, 'Manual amount before discounts is too high.');
  const rounded = Math.round((parsed + Number.EPSILON) * 100) / 100;
  if (rounded <= 0) throw new HttpError(400, 'Manual amount before discounts must be at least 0.01.');
  return rounded;
};

export const savedCartManualPricingOptions = (savedCart: {
  currency: string;
  metadata: Record<string, unknown> | null;
}): { amountBeforeDiscountOverride?: number } => {
  const value = savedCart.metadata?.manualPricing;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const pricing = value as Record<string, unknown>;
  if (pricing.currency !== savedCart.currency) {
    throw new HttpError(409, 'The prepared price currency changed. Ask staff for a new payment link.');
  }
  const amount = parseAmountBeforeDiscountOverride(pricing.amountBeforeDiscount);
  if (amount === null) throw new HttpError(409, 'The prepared price is incomplete. Ask staff for a new payment link.');
  return { amountBeforeDiscountOverride: amount };
};
