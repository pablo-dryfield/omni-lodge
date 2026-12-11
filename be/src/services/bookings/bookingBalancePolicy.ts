import { createHash } from "node:crypto";
import HttpError from "../../errors/HttpError.js";

export type BalanceBooking = {
  id: number;
  platform: string;
  status: string;
  paymentStatus: string;
  paymentMethod?: string | null;
  currency: string | null;
  baseAmount: string | null;
  priceNet: string | null;
  partySizeTotal: number | null;
  attendedTotal?: number | null;
  productId: number | null;
  experienceDate: string | null;
};
export type PaidCoverage = { amount: number; guests: number };
export const minor = (value: unknown): number => {
  if (
    value === null ||
    value === undefined ||
    value === "" ||
    typeof value === "boolean" ||
    typeof value === "object"
  )
    throw new HttpError(409, "The booking has no valid balance amount.");
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1000000)
    throw new HttpError(409, "The booking has no valid balance amount.");
  return Math.round(parsed * 100);
};
export const money = (value: number) => Number((value / 100).toFixed(2));
export const balanceFingerprint = (booking: BalanceBooking) =>
  createHash("sha256")
    .update(
      JSON.stringify({
        id: Number(booking.id),
        currency: booking.currency,
        base: minor(booking.baseAmount ?? booking.priceNet),
        guests: Number(booking.partySizeTotal),
      }),
    )
    .digest("hex");

/** Quantity is the attendance target; paid people are never charged a second time. */
export function quoteBalance(
  booking: BalanceBooking,
  paid: PaidCoverage,
  target: unknown,
  fees: { percent: number; fixed: number },
) {
  if (booking.platform !== "xperiencepoland")
    throw new HttpError(
      400,
      "Balance QR payments are available for Xperience resale bookings.",
    );
  if (booking.status === "cancelled")
    throw new HttpError(
      409,
      "A cancelled booking cannot collect another payment.",
    );
  if (String(booking.currency).toUpperCase() !== "PLN")
    throw new HttpError(409, "This balance collection requires a PLN booking.");
  const guests = Number(booking.partySizeTotal),
    end = typeof target === "number" ? target : NaN;
  if (
    !Number.isSafeInteger(guests) ||
    guests < 1 ||
    !Number.isSafeInteger(end) ||
    end < 1 ||
    end > guests
  )
    throw new HttpError(400, "Choose a valid number of guests to check in.");
  const base = minor(booking.baseAmount ?? booking.priceNet);
  if (!base)
    throw new HttpError(409, "This booking has no outstanding ticket balance.");
  if (
    !Number.isSafeInteger(paid.guests) ||
    paid.guests < 0 ||
    paid.guests > guests ||
    !Number.isSafeInteger(paid.amount) ||
    paid.amount < 0 ||
    paid.amount > base
  )
    throw new HttpError(
      409,
      "The existing payment coverage must be reconciled before collecting another payment.",
    );
  const quantity = Math.max(0, end - paid.guests);
  const amount =
    quantity === 0
      ? 0
      : Math.min(
          base - paid.amount,
          end === guests
            ? base - paid.amount
            : Math.round((base * quantity) / guests),
        );
  if (!Number.isFinite(fees.percent) || fees.percent < 0 || fees.percent > 20)
    throw new HttpError(409, "The card fee configuration is invalid.");
  const fee = amount
    ? Math.round((amount * fees.percent) / 100) + minor(fees.fixed)
    : 0;
  return {
    guestQuantity: quantity,
    targetGuests: end,
    coveredGuests: paid.guests,
    partySize: guests,
    amount: money(amount),
    fee: money(fee),
    total: money(amount + fee),
    currency: "PLN",
    fingerprint: balanceFingerprint(booking),
  };
}
