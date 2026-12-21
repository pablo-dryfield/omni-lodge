import type StorefrontOngoingCart from '../models/StorefrontOngoingCart.js';
import { CART_FOLLOWUP_KEY, DEFAULT_CART_FOLLOWUP, parseCartFollowupConfig, type CartFollowupConfig } from '../config/storefrontCartFollowupConfig.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { buildStorefrontCartRecoveryEmail, type StorefrontCartRecoveryProduct } from './storefrontCartRecoveryEmailService.js';
import { firstCartStart, followupCode } from './storefrontCartFollowupPolicy.js';
import { promotionDiscountAmount } from './storefrontPromotionRules.js';
import { RECOVERY_TRACKING_KEYS } from '../config/storefrontRecoveryTrackingConfig.js';

// Gallery-only example. No promotion, token, reservation or delivery is saved.
export const buildCartFollowupExample = (
  cart: Pick<StorefrontOngoingCart, 'publicId' | 'recoveryToken' | 'customer' | 'quoteSnapshot'>,
  products: ReadonlyMap<number, StorefrontCartRecoveryProduct>,
  config: CartFollowupConfig = DEFAULT_CART_FOLLOWUP,
) => {
  const baseline = cart.quoteSnapshot;
  const code = followupCode(config.discount.codePattern, cart.customer.fullName);
  const originalTotal = Math.round((baseline.subtotal + baseline.addonTotal) * 100) / 100;
  const amount = promotionDiscountAmount(config.discount.type, config.discount.value, baseline.items, { applicationBasis: 'booking', discountScope: 'tour_and_addons' });
  const total = Math.round((originalTotal - amount) * 100) / 100;
  const quote: typeof baseline = { ...baseline, discountTotal: amount, total, discountCode: code, discountCodes: [code],
    discounts: [{ promotionId: 0, code, name: 'Personal recovery offer', amount,
      productIds: [...new Set(baseline.items.map(item => item.productId))], applicationBasis: 'booking',
      discountScope: 'tour_and_addons', type: config.discount.type, value: config.discount.value }] };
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
  return buildCartFollowupExample(cart, products, config);
};
