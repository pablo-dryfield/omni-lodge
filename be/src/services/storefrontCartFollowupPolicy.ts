import { createHash } from 'node:crypto';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { cartFollowupRules, type CartFollowupConfig } from '../config/storefrontCartFollowupConfig.js';
import type StorefrontOngoingCart from '../models/StorefrontOngoingCart.js';
import type { StorefrontQuoteItem } from './storefrontCommerceService.js';
import HttpError from '../errors/HttpError.js';

dayjs.extend(utc); dayjs.extend(timezone);
export const followupHash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
export const followupCode = (pattern: string, fullName: string, suffix = '') => {
  const firstName = fullName.trim().split(/\s+/)[0] || 'GUEST';
  const safe = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9_-]/g, '');
  const base = safe(pattern.replaceAll('{customerFirstName}', safe(firstName) || 'GUEST')) || 'GUEST-DISCOUNT';
  return base.slice(0, 64 - (suffix ? suffix.length + 1 : 0)) + (suffix ? `-${suffix}` : '');
};
export const experienceKey = (item: Pick<StorefrontQuoteItem, 'productId' | 'experienceDate' | 'experienceTime'>) =>
  `${item.productId}|${item.experienceDate ?? ''}|${String(item.experienceTime ?? '').slice(0, 5)}`;

export const firstCartStart = (items: StorefrontQuoteItem[], timeZone: string): Date => {
  if (!items.length) throw new HttpError(409, 'This cart has no experiences.');
  const times = items.map(item => {
    const date = item.experienceDate;
    const time = String(item.experienceTime ?? '').slice(0, 5);
    if (!date || !/^\d{4}-\d\d-\d\d$/.test(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new HttpError(409, 'An experience is missing its start date or time.');
    const local = `${date} ${time}`;
    const parsed = dayjs.tz(local, timeZone);
    if (!parsed.isValid() || parsed.format('YYYY-MM-DD HH:mm') !== local) throw new HttpError(409, 'An experience has an invalid local start time.');
    return parsed.valueOf();
  });
  return new Date(Math.min(...times));
};

export const followupEligibility = (cart: StorefrontOngoingCart, config: CartFollowupConfig, now: Date, items = cart.quoteSnapshot.items) => {
  if (!['active', 'checkout_started', 'recovery_sent'].includes(cart.status) || cart.convertedAt || cart.dismissedAt) throw new HttpError(409, 'This cart is no longer ongoing.');
  if (cart.metadata?.recoveryAutomationClosedAt) throw new HttpError(409, 'Automatic recovery reminders have finished for this cart.');
  const first = cart.firstRecoverySentAt ?? cart.recoverySentAt;
  if (!first) throw new HttpError(409, 'The first recovery email has not been sent.');
  const selected = config.cartPublicIds.includes(cart.publicId);
  if (config.cartPublicIds.length && !selected) throw new HttpError(409, 'This cart is outside the selected follow-up audience.');
  if (!selected && (!config.startsAt || new Date(first).getTime() < Date.parse(config.startsAt))) throw new HttpError(409, 'The first reminder is before the configured start date.');
  if (config.productIds.length && items.some(item => !config.productIds.includes(item.productId))) throw new HttpError(409, 'This cart contains a product outside the follow-up scope.');
  if (Math.max(0, ...items.map(item => item.quantity)) < config.minGuests) throw new HttpError(409, 'This cart does not meet the minimum group size.');
  if ((cart.metadata?.recoveryOfferOverride as { mode?: string } | undefined)?.mode === 'none') throw new HttpError(409, 'Recovery offers are disabled for this cart.');
  const start = firstCartStart(items, config.timeZone);
  const dueAt = new Date(new Date(first).getTime() + config.delayMinutes * 60000);
  if (start.getTime() <= now.getTime()) throw new HttpError(409, 'The experience has already started.');
  const expiry = config.discount.expiry === 'hours_after_send' ? now.getTime() + config.discount.expiryHours * 3600000
    : config.discount.expiry === 'fixed' ? Date.parse(config.discount.expiresAt!) : start.getTime();
  const expiresAt = new Date(Math.min(start.getTime(), expiry));
  if (expiresAt.getTime() <= now.getTime()) throw new HttpError(409, 'The configured offer has already expired.');
  return { start, dueAt, expiresAt, due: dueAt.getTime() <= now.getTime() };
};

// First matching rule wins. One final delivery per cart still applies across all
// rules, even if a customer changes products or an administrator reorders rules.
export const selectCartFollowupRule = (cart: StorefrontOngoingCart, config: CartFollowupConfig, now: Date, allowDisabled = false) => {
  const all = cartFollowupRules(config);
  const rules = [...all.filter(rule => rule.enabled), ...(allowDisabled ? all.filter(rule => !rule.enabled) : [])];
  for (const rule of rules) {
    try { followupEligibility(cart, rule, now); return rule; }
    catch (error) { if (!(error instanceof HttpError && error.status === 409)) throw error; }
  }
  throw new HttpError(409, 'No follow-up rule matches this cart, its group size and experience dates.');
};

// Rechecked by the existing quote/checkout engine. Generated codes cannot be
// reused on a different departure, for another contact or after the activity.
export const assertGeneratedRecoveryCoupon = (
  metadata: Record<string, unknown> | null, items: StorefrontQuoteItem[], now = new Date(), checkoutEmail?: string,
) => {
  if (!metadata?.cartFollowup) return;
  const scope = metadata.cartFollowup as { recipientHash?: string; experiences?: string[]; expiresAt?: string };
  if (!scope.expiresAt || !Number.isFinite(Date.parse(scope.expiresAt)) || now.getTime() >= Date.parse(scope.expiresAt)
    || !scope.recipientHash || !Array.isArray(scope.experiences) || !items.length
    || (checkoutEmail !== undefined && followupHash(checkoutEmail.trim().toLowerCase()) !== scope.recipientHash)
    || items.some(item => !scope.experiences!.includes(experienceKey(item)) || followupHash(String(item.options.email ?? '').trim().toLowerCase()) !== scope.recipientHash)) {
    throw new HttpError(400, 'This personal recovery code is only valid for the original customer and experience dates before the activity starts.');
  }
};
