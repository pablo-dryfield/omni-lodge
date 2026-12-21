import { parseAmountBeforeDiscountOverride, savedCartManualPricingOptions } from '../storefrontManualPricing';

describe('staff-authored storefront prices', () => {
  it('keeps calculated pricing when no override is authored', () => {
    expect(parseAmountBeforeDiscountOverride('')).toBeNull();
    expect(savedCartManualPricingOptions({ currency: 'PLN', metadata: null })).toEqual({});
  });
  it('accepts a rounded positive amount and rejects invalid or sub-cent prices', () => {
    expect(parseAmountBeforeDiscountOverride('499.995')).toBe(500);
    for (const value of [0, -1, Infinity, 'invalid', {}, true, 0.001, 1_000_001]) {
      expect(() => parseAmountBeforeDiscountOverride(value)).toThrow();
    }
  });
  it('reads the price only from saved staff metadata and rejects a currency mismatch', () => {
    expect(savedCartManualPricingOptions({ currency: 'PLN', metadata: {
      manualPricing: { currency: 'PLN', amountBeforeDiscount: 500 },
    } })).toEqual({ amountBeforeDiscountOverride: 500 });
    expect(() => savedCartManualPricingOptions({ currency: 'EUR', metadata: {
      manualPricing: { currency: 'PLN', amountBeforeDiscount: 500 },
    } })).toThrow('currency changed');
  });
});
