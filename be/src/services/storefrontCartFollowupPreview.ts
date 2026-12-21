import type StorefrontOngoingCart from '../models/StorefrontOngoingCart.js';
import { CART_FOLLOWUP_KEY, DEFAULT_CART_FOLLOWUP, parseCartFollowupConfig, type CartFollowupConfig } from '../config/storefrontCartFollowupConfig.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { buildStorefrontCartRecoveryEmail, type StorefrontCartRecoveryProduct } from './storefrontCartRecoveryEmailService.js';
import { firstCartStart, followupCode } from './storefrontCartFollowupPolicy.js';
import { promotionDiscountAmount, promotionRules } from './storefrontPromotionRules.js';
import { RECOVERY_TRACKING_KEYS } from '../config/storefrontRecoveryTrackingConfig.js';

// Gallery-only example. No promotion, token, reservation or delivery is saved.
export const buildCartFollowupExample = (
  cart: Pick<StorefrontOngoingCart, 'publicId' | 'recoveryToken' | 'customer' | 'quoteSnapshot'>,
  products: ReadonlyMap<number, StorefrontCartRecoveryProduct>,
  config: CartFollowupConfig = DEFAULT_CART_FOLLOWUP,
  codeOverride?: string,
) => {
  const baseline = cart.quoteSnapshot;
  const code = codeOverride ?? followupCode(config.discount.codePattern, cart.customer.fullName);
  const originalTotal = Math.round((baseline.subtotal + baseline.addonTotal) * 100) / 100;
  const calculation = promotionRules(config.discount as unknown as Record<string, unknown>);
  const amount = promotionDiscountAmount(config.discount.type, config.discount.value, baseline.items, calculation);
  const total = Math.round((originalTotal - amount) * 100) / 100;
  const quote: typeof baseline = { ...baseline, discountTotal: amount, total, discountCode: code, discountCodes: [code],
    discounts: [{ promotionId: 0, code, name: 'Personal recovery offer', amount,
      productIds: [...new Set(baseline.items.map(item => item.productId))], ...calculation, type: config.discount.type, value: config.discount.value }] };
  const start = firstCartStart(quote.items, config.timeZone);
  const expiry = config.discount.expiry === 'hours_after_send' ? Date.now() + config.discount.expiryHours * 3600000
    : config.discount.expiry === 'fixed' ? Date.parse(config.discount.expiresAt!) : start.getTime();
  return buildStorefrontCartRecoveryEmail({ ...cart, quoteSnapshot: quote }, products, {
    promotionId: 0, code, name: 'Personal recovery offer', amount, originalTotal, total, currency: quote.currency,
    source: 'rule', ruleId: 'personal-followup', ruleName: 'Personal recovery follow-up', applyAutomatically: config.discount.applyAutomatically,
    validTo: new Date(Math.min(start.getTime(), expiry)).toISOString(), cartFingerprint: 'preview',
  }, config);
};

export const buildConfiguredCartFollowupExample = async (
  cart: Parameters<typeof buildCartFollowupExample>[0], products: Parameters<typeof buildCartFollowupExample>[1],
) => {
  await refreshConfigCacheKeys([CART_FOLLOWUP_KEY, ...RECOVERY_TRACKING_KEYS]);
  const config = parseCartFollowupConfig(getConfigValue(CART_FOLLOWUP_KEY) ?? DEFAULT_CART_FOLLOWUP);
  if (config.discount.source === 'existing') {
    const { default: StorefrontPromotion } = await import('../models/StorefrontPromotion.js');
    const promotion = await StorefrontPromotion.findByPk(config.discount.promotionId!);
    if (!promotion) throw new Error('The configured follow-up discount code was not found.');
    return buildCartFollowupExample(cart, products, { ...config, discount: { ...config.discount,
      type: promotion.type, value: Number(promotion.value), ...promotionRules(promotion.metadata) } }, promotion.code);
  }
  return buildCartFollowupExample(cart, products, config);
};
