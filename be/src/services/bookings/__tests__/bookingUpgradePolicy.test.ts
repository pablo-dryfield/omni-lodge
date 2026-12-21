import { applyBookingUpgradeCredit, assertUpgradeableBooking, bookingUpgradeFingerprint, parseBookingUpgrade } from '../bookingUpgradePolicy';
import type { StorefrontQuote } from '../../storefrontCommerceService';
const input = { bookingId: 10, principal: 'existing', priorPaymentAmount: 300, priorCommissionAmount: 87, reason: 'Verified provider gross payment; upgrade to NYE 19:30.' };
const quote = { currency: 'PLN', subtotal: 500, addonTotal: 0, discountTotal: 0, total: 500, items: [{ productId: 32, quantity: 2, total: 500 }] } as StorefrontQuote;
const booking = { status: 'confirmed', paymentStatus: 'paid', currency: 'PLN', attendedTotal: 0, refundedAmount: null, partySizeTotal: 2 };

it('credits the customer gross payment, leaving commission separate and preserving the full new booking value', () => {
  const parsed = parseBookingUpgrade(input)!;
  expect(applyBookingUpgradeCredit(quote, parsed)).toMatchObject({ subtotal: 500, discountTotal: 0, totalBeforeCredit: 500, priorPaymentCredit: 300, total: 200 });
  expect(quote.total).toBe(500);
  expect(parsed.priorCommissionAmount).toBe(87);
});
it('applies real discounts before earlier payment credit without doubling the credit on a locked recheck', () => {
  const parsed = parseBookingUpgrade(input)!;
  const first = applyBookingUpgradeCredit({ ...quote, discountTotal: 50, total: 450 }, parsed);
  expect(first).toMatchObject({ discountTotal: 50, totalBeforeCredit: 450, priorPaymentCredit: 300, total: 150 });
  expect(applyBookingUpgradeCredit(first, parsed)).toEqual(first);
});
it('supports fully credited upgrades without making an additional Stripe charge', () => {
  expect(applyBookingUpgradeCredit(quote, { ...parseBookingUpgrade(input)!, priorPaymentAmount: 500 }).total).toBe(0);
});
it.each([
  { bookingId: 0 }, { principal: 'guess' }, { priorPaymentAmount: '' }, { priorPaymentAmount: -1 },
  { priorPaymentAmount: {} }, { priorCommissionAmount: 301 }, { reason: '' },
])('requires explicit valid prior payment evidence and principal choice: %j', patch => {
  expect(() => parseBookingUpgrade({ ...input, ...patch })).toThrow();
});
it('rejects a refund case and multiple final experiences instead of silently consuming payment credit', () => {
  expect(() => applyBookingUpgradeCredit({ ...quote, total: 250 }, parseBookingUpgrade(input)!)).toThrow('refund');
  expect(() => applyBookingUpgradeCredit({ ...quote, items: [...quote.items, ...quote.items] }, parseBookingUpgrade(input)!)).toThrow('exactly one');
});
it.each([{ status: 'cancelled' }, { status: 'no_show' }, { paymentStatus: 'refunded' }, { refundedAmount: '1' }, { attendedTotal: 1 }, { currency: 'EUR' }])(
  'requires separate reconciliation for attended, cancelled or refunded originals: %j', patch => {
    expect(() => assertUpgradeableBooking({ ...booking, ...patch })).toThrow();
  },
);
it('invalidates an upgrade when guests, time or add-ons change while allowing a fee/background note refresh', () => {
  const old = { id: 10, status: 'confirmed', partySizeTotal: 2, experienceStartAt: '2026-12-31T20:00:00Z' };
  const hash = bookingUpgradeFingerprint(old, [{ id: 2, quantity: 2 }]);
  expect(bookingUpgradeFingerprint({ ...old, partySizeTotal: 3 }, [{ id: 2, quantity: 2 }])).not.toBe(hash);
  expect(bookingUpgradeFingerprint(old, [])).not.toBe(hash);
  expect(bookingUpgradeFingerprint({ ...old, processingFee: '3.50', notes: 'Background update' }, [{ id: 2, quantity: 2 }])).toBe(hash);
});
