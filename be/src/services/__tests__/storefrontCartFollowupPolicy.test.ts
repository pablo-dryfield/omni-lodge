import type StorefrontOngoingCart from '../../models/StorefrontOngoingCart';
import type { StorefrontQuoteItem } from '../storefrontCommerceService';
import { DEFAULT_CART_FOLLOWUP, parseCartFollowupConfig } from '../../config/storefrontCartFollowupConfig';
import { assertGeneratedRecoveryCoupon, experienceKey, firstCartStart, followupCode, followupEligibility, followupHash, selectCartFollowupRule } from '../storefrontCartFollowupPolicy';
import { promotionDiscountAmount, supportsEcwidPromotion } from '../storefrontPromotionRules';

const config = () => ({ ...structuredClone(DEFAULT_CART_FOLLOWUP), startsAt: '2026-12-20T00:00:00Z' });
const item = (time = '19:30', productId = 32): StorefrontQuoteItem => ({ productId, experienceDate: '2026-12-31', experienceTime: time,
  quantity: 5, baseTotal: 1250, total: 1300, options: { email: 'pablo@example.test' } } as StorefrontQuoteItem);
const cart = (items = [item()]) => ({ id: 1, publicId: '00000000-0000-4000-8000-000000000001', status: 'recovery_sent',
  firstRecoverySentAt: new Date('2026-12-20T12:00:00Z'), quoteSnapshot: { items }, metadata: {} } as unknown as StorefrontOngoingCart);
const now = new Date('2026-12-21T12:00:00Z');

it.each([['17:00', '2026-12-31T16:00:00.000Z'], ['19:30', '2026-12-31T18:30:00.000Z']])('expires at the selected NYE departure %s in Kraków', (time, expiry) => {
  expect(followupEligibility(cart([item(time)]), config(), now).expiresAt.toISOString()).toBe(expiry);
});
it('uses the earliest actual selection across multiple experiences, never the default product time', () => {
  expect(firstCartStart([item('19:30'), item('17:00', 28)], 'Europe/Warsaw').toISOString()).toBe('2026-12-31T16:00:00.000Z');
});
it('handles daylight saving time and rejects nonexistent or missing local times', () => {
  expect(firstCartStart([{ ...item(), experienceDate: '2027-07-01' }], 'Europe/Warsaw').toISOString()).toBe('2027-07-01T17:30:00.000Z');
  expect(() => firstCartStart([{ ...item('02:30'), experienceDate: '2027-03-28' }], 'Europe/Warsaw')).toThrow('invalid local');
  expect(() => firstCartStart([{ ...item(), experienceTime: null }], 'Europe/Warsaw')).toThrow('missing');
});
it('requires a sent first reminder, its configured delay and a future activity', () => {
  expect(followupEligibility(cart(), config(), new Date('2026-12-21T11:59:00Z')).due).toBe(false);
  expect(followupEligibility(cart(), config(), now).due).toBe(true);
  expect(() => followupEligibility({ ...cart(), firstRecoverySentAt: null } as StorefrontOngoingCart, config(), now)).toThrow('first recovery');
  expect(() => followupEligibility(cart(), config(), new Date('2026-12-31T18:30:00Z'))).toThrow('already started');
});
it('excludes historical reminders unless explicitly selected, and only sends to the selected audience', () => {
  const c = { ...config(), startsAt: '2026-12-21T00:00:00Z' };
  expect(() => followupEligibility(cart(), c, now)).toThrow('before the configured');
  c.cartPublicIds = [cart().publicId];
  expect(followupEligibility(cart(), c, now).due).toBe(true);
  expect(() => followupEligibility({ ...cart(), publicId: 'other' } as StorefrontOngoingCart, c, now)).toThrow('audience');
});
it('respects product scope, largest group and per-cart suppression', () => {
  expect(() => followupEligibility(cart([item(), item('19:30', 28)]), { ...config(), productIds: [32] }, now)).toThrow('outside');
  expect(() => followupEligibility(cart([item(), item()]), { ...config(), minGuests: 8 }, now)).toThrow('minimum group');
  expect(() => followupEligibility({ ...cart(), metadata: { recoveryOfferOverride: { mode: 'none' } } } as StorefrontOngoingCart, config(), now)).toThrow('disabled');
});
it('caps alternate expiry policies at the activity start', () => {
  const c = config(); c.discount.expiry = 'hours_after_send'; c.discount.expiryHours = 24;
  expect(followupEligibility(cart(), c, new Date('2026-12-31T17:00:00Z')).expiresAt.toISOString()).toBe('2026-12-31T18:30:00.000Z');
  c.discount.expiry = 'fixed'; c.discount.expiresAt = '2027-01-02T00:00:00Z';
  expect(followupEligibility(cart(), c, now).expiresAt.toISOString()).toBe('2026-12-31T18:30:00.000Z');
});
it('normalizes names and bounds codes while reserving space for collision suffixes', () => {
  expect(followupCode('{customerFirstName}-DISCOUNT', 'Pábló Camposeco')).toBe('PABLO-DISCOUNT');
  expect(followupCode('{customerFirstName}-DISCOUNT', 'Pablo Other', 'AB123456')).toBe('PABLO-DISCOUNT-AB123456');
  expect(followupCode('{customerFirstName}-DISCOUNT', '李')).toBe('GUEST-DISCOUNT');
  expect(followupCode('X'.repeat(64), '', '12345678')).toHaveLength(64);
});
it('binds personal codes to the customer, selected departures and exact expiry instant', () => {
  const metadata = { cartFollowup: { recipientHash: followupHash('pablo@example.test'), experiences: [experienceKey(item())], expiresAt: '2026-12-31T18:30:00Z' } };
  expect(() => assertGeneratedRecoveryCoupon(metadata, [item()], now)).not.toThrow();
  expect(() => assertGeneratedRecoveryCoupon(metadata, [item('17:00')], now)).toThrow('original customer');
  expect(() => assertGeneratedRecoveryCoupon(metadata, [{ ...item(), options: { email: 'other@example.test' } }], now)).toThrow('original customer');
  expect(() => assertGeneratedRecoveryCoupon(metadata, [item()], now, 'other@example.test')).toThrow('original customer');
  expect(() => assertGeneratedRecoveryCoupon(metadata, [item()], now, ' PABLO@EXAMPLE.TEST ')).not.toThrow();
  expect(() => assertGeneratedRecoveryCoupon(metadata, [item()], new Date('2026-12-31T18:30:00Z'))).toThrow('before the activity');
  expect(() => assertGeneratedRecoveryCoupon(null, [], now)).not.toThrow();
  expect(supportsEcwidPromotion(metadata)).toBe(false);
});
it('shares checkout discount arithmetic for the entire booking including extras', () => {
  expect(promotionDiscountAmount('percentage', 10, [item(), item()], { applicationBasis: 'booking', discountScope: 'tour_and_addons' })).toBe(260);
  expect(promotionDiscountAmount('fixed', 2000, [item()], { applicationBasis: 'booking', discountScope: 'tour_and_addons' })).toBe(1300);
  expect(promotionDiscountAmount('percentage', 10, [{ ...item(), total: 10.05 }], { applicationBasis: 'booking', discountScope: 'tour_and_addons' })).toBe(1.01);
});
it('uses safe defaults and validates activation, code patterns, amount and supported variables', () => {
  expect(parseCartFollowupConfig(DEFAULT_CART_FOLLOWUP).enabled).toBe(false);
  expect(() => parseCartFollowupConfig({ ...config(), enabled: true, startsAt: null })).toThrow('start date');
  expect(() => parseCartFollowupConfig({ ...config(), discount: { ...config().discount, value: 101 } })).toThrow('amount');
  expect(() => parseCartFollowupConfig({ ...config(), discount: { ...config().discount, codePattern: '{email}' } })).toThrow('Code pattern');
  expect(() => parseCartFollowupConfig({ ...config(), email: { ...config().email, subject: '{unknown}' } })).toThrow('variables');
  expect(() => parseCartFollowupConfig({ ...config(), email: { ...config().email, subject: 'hello\r\nBcc: other' } })).toThrow('one line');
});

it('keeps NYE and regular group rules separate, with deterministic matching and a largest-group threshold', () => {
  const c = { ...config(), enabled: true, productIds: [32], additionalRules: [{ ...config(), id: 'group', name: 'Group offer', enabled: true, productIds: [28], minGuests: 8 }] };
  expect(selectCartFollowupRule(cart(), c, now).productIds).toEqual([32]);
  const group = cart([{ ...item('21:00', 28), quantity: 8 }]);
  expect(selectCartFollowupRule(group, c, now).id).toBe('group');
  expect(() => selectCartFollowupRule(cart([{ ...item('21:00', 28), quantity: 7 }]), c, now)).toThrow('No follow-up rule');
  expect(() => selectCartFollowupRule(cart([item('21:00', 28), item('21:00', 28)]), c, now)).toThrow('No follow-up rule');
  c.enabled = false;
  expect(selectCartFollowupRule(group, c, now).id).toBe('group');
});

it('validates reusable selections, generated per-guest options and duplicate or nested rules', () => {
  const group = { ...config(), id: 'group', name: 'Group offer', minGuests: 8,
    discount: { ...config().discount, source: 'existing' as const, promotionId: 10 } };
  expect(parseCartFollowupConfig({ ...config(), additionalRules: [group] }).additionalRules?.[0].discount.promotionId).toBe(10);
  expect(() => parseCartFollowupConfig({ ...group, discount: { ...group.discount, promotionId: null } })).toThrow('Select a discount');
  expect(() => parseCartFollowupConfig({ ...config(), additionalRules: [group, group] })).toThrow('unique');
  expect(() => parseCartFollowupConfig({ ...config(), additionalRules: [{ ...group, additionalRules: [] }] })).toThrow('nested');
});
