import { createHash } from 'node:crypto';
import HttpError from '../../errors/HttpError.js';
import type { StorefrontQuote } from '../storefrontCommerceService.js';

export type BookingUpgradeInput = {
  bookingId: number;
  principal: 'existing' | 'new';
  priorPaymentAmount: number;
  priorCommissionAmount: number;
  reason: string;
};

export const assertPreparedUpgradeRefundSource = (booking: { notes?: string | null }): void => {
  if (booking.notes?.includes('[Booking upgrade #')) throw new HttpError(409,
    'This booking has combined payment sources. Refund each original receipt separately, then reconcile the booking; its full value is not one Stripe charge.');
};
const amount = (input: unknown, label: string): number => {
  if ((typeof input !== 'string' && typeof input !== 'number') || String(input).trim() === '') {
    throw new HttpError(400, `Enter ${label}.`);
  }
  const parsed = Number(input);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) throw new HttpError(400, `Invalid ${label}.`);
  return Math.round((parsed + Number.EPSILON) * 100) / 100;
};
export const parseBookingUpgrade = (input: unknown): BookingUpgradeInput | null => {
  if (input === undefined || input === null) return null;
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new HttpError(400, 'Invalid booking upgrade.');
  const value = input as Record<string, unknown>;
  const bookingId = Number(value.bookingId);
  if (!Number.isSafeInteger(bookingId) || bookingId < 1) throw new HttpError(400, 'Select an existing booking.');
  if (!['existing', 'new'].includes(String(value.principal))) throw new HttpError(400, 'Choose the principal booking.');
  const reason = typeof value.reason === 'string' ? value.reason.trim() : '';
  if (reason.length < 3 || reason.length > 2000) throw new HttpError(400, 'Record the verified prior payment and reason for this upgrade.');
  const priorPaymentAmount = amount(value.priorPaymentAmount, 'the verified prior customer payment');
  const priorCommissionAmount = amount(value.priorCommissionAmount, 'the original platform commission');
  if (priorCommissionAmount > priorPaymentAmount) throw new HttpError(400, 'The platform commission cannot exceed the prior customer payment.');
  return { bookingId, principal: value.principal as BookingUpgradeInput['principal'], priorPaymentAmount, priorCommissionAmount, reason };
};

export const bookingUpgradeFingerprint = (booking: Record<string, unknown>, addons: unknown[]): string => {
  const fields = ['id', 'platform', 'platformBookingId', 'platformOrderId', 'channelId', 'productId', 'experienceDate', 'experienceStartAt',
    'experienceEndAt', 'partySizeTotal', 'partySizeAdults', 'partySizeChildren', 'status', 'paymentStatus', 'paymentMethod',
    'currency', 'priceGross', 'priceNet', 'baseAmount', 'addonsAmount', 'discountAmount', 'discountCode',
    'commissionAmount', 'commissionRate', 'refundedAmount', 'attendedTotal', 'attendanceStatus', 'addonsSnapshot'];
  return createHash('sha256').update(JSON.stringify({ booking: Object.fromEntries(fields.map(key => [key, booking[key] ?? null])), addons })).digest('hex');
};

export const assertUpgradeableBooking = (booking: {
  status: string; paymentStatus: string; currency: string | null; attendedTotal: number | null;
  refundedAmount: string | null; partySizeTotal: number | null;
}): void => {
  if (['cancelled', 'no_show'].includes(booking.status) || booking.paymentStatus === 'refunded'
    || Number(booking.refundedAmount) > 0 || Number(booking.attendedTotal) > 0 || Number(booking.partySizeTotal) < 1) {
    throw new HttpError(409, 'Use an active booking without attendance or refunds for a prepared upgrade.');
  }
  if (booking.currency !== 'PLN') throw new HttpError(409, 'Prepared booking upgrades currently require PLN.');
};

export const applyBookingUpgradeCredit = (quote: StorefrontQuote, input: BookingUpgradeInput): StorefrontQuote => {
  if (quote.items.length !== 1) throw new HttpError(400, 'Select exactly one final experience for a booking upgrade.');
  if (quote.currency !== 'PLN') throw new HttpError(400, 'The old and new booking must use PLN.');
  const total = Math.round((quote.totalBeforeCredit ?? quote.total) * 100);
  const credit = Math.round(input.priorPaymentAmount * 100);
  if (credit > total) throw new HttpError(409, 'The new total is below the prior payment. Reconcile the refund before preparing this upgrade.');
  return { ...quote, totalBeforeCredit: total / 100, priorPaymentCredit: credit / 100, total: (total - credit) / 100 };
};
