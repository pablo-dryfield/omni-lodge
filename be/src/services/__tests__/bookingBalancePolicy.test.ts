import { minor, quoteBalance } from "../bookings/bookingBalancePolicy.js";
const booking = {
  id: 1,
  platform: "xperiencepoland",
  status: "confirmed",
  paymentStatus: "unpaid",
  currency: "PLN",
  baseAmount: "90.00",
  priceNet: "90.00",
  partySizeTotal: 3,
  productId: 28,
  experienceDate: "2026-12-11",
};
const fees = { percent: 0, fixed: 0 };
describe("booking balance quotes", () => {
  it("charges only newly arriving unpaid guests", () => {
    expect(
      quoteBalance(booking, { guests: 0, amount: 0 }, 1, fees),
    ).toMatchObject({ guestQuantity: 1, amount: 30, total: 30, fee: 0 });
    expect(
      quoteBalance(booking, { guests: 1, amount: 3000 }, 2, fees),
    ).toMatchObject({ guestQuantity: 1, amount: 30 });
    expect(
      quoteBalance(booking, { guests: 2, amount: 6000 }, 3, fees),
    ).toMatchObject({ guestQuantity: 1, amount: 30 });
    expect(
      quoteBalance(booking, { guests: 3, amount: 9000 }, 3, fees),
    ).toMatchObject({ guestQuantity: 0, amount: 0, total: 0 });
  });
  it("preserves the final cent when three guests split a non-divisible price", () => {
    const b = { ...booking, baseAmount: "100.00" };
    expect(quoteBalance(b, { guests: 0, amount: 0 }, 1, fees).amount).toBe(
      33.33,
    );
    expect(quoteBalance(b, { guests: 1, amount: 3333 }, 2, fees).amount).toBe(
      33.33,
    );
    expect(quoteBalance(b, { guests: 2, amount: 6666 }, 3, fees).amount).toBe(
      33.34,
    );
  });
  it("separates optional fees from the booking principal", () => {
    expect(
      quoteBalance(booking, { guests: 0, amount: 0 }, 1, {
        percent: 2,
        fixed: 1,
      }),
    ).toMatchObject({ amount: 30, fee: 1.6, total: 31.6 });
    expect(
      quoteBalance(booking, { guests: 3, amount: 9000 }, 3, {
        percent: 2,
        fixed: 1,
      }).fee,
    ).toBe(0);
  });
  it.each([null, undefined, "", false, {}, Infinity, -1, "bad"] as unknown[])(
    "rejects invalid monetary values %p",
    (v) => expect(() => minor(v)).toThrow(),
  );
  it.each([0, 4, 1.5, NaN, true, false, "1", null, undefined])(
    "rejects an invalid attendance target %p",
    (target) =>
      expect(() =>
        quoteBalance(booking, { guests: 0, amount: 0 }, target, fees),
      ).toThrow(),
  );
  it("blocks cancelled, foreign-currency and inconsistent payment coverage", () => {
    expect(() =>
      quoteBalance(
        { ...booking, status: "cancelled" },
        { guests: 0, amount: 0 },
        1,
        fees,
      ),
    ).toThrow();
    expect(() =>
      quoteBalance(
        { ...booking, currency: "EUR" },
        { guests: 0, amount: 0 },
        1,
        fees,
      ),
    ).toThrow();
    expect(() =>
      quoteBalance(booking, { guests: 4, amount: 0 }, 1, fees),
    ).toThrow();
    expect(() =>
      quoteBalance(booking, { guests: 1, amount: 9001 }, 2, fees),
    ).toThrow();
    expect(() =>
      quoteBalance(booking, { guests: 1, amount: NaN }, 2, fees),
    ).toThrow();
  });
});
