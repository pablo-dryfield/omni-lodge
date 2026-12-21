import dayjs from 'dayjs';
import { quoteStorefrontCart } from '../storefrontCommerceService';
import { followupHash } from '../storefrontCartFollowupPolicy';

jest.mock('../../models/Addon.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/Channel.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ChannelProductPrice.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/Product.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/ProductAddon.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ProductPrice.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/StorefrontPromotion.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../storefrontResourceReservationAvailabilityService.js', () => ({
  getActivePromotionReservationCounts: jest.fn(async () => new Map()),
}));
jest.mock('../inventoryService.js', () => ({
  getAddonInventoryAvailability: jest.fn(async () => new Map()),
}));

import Product from '../../models/Product.js';
import ProductPrice from '../../models/ProductPrice.js';
import StorefrontPromotion from '../../models/StorefrontPromotion.js';

const productFindAll = Product.findAll as jest.Mock;
const productPriceFindAll = ProductPrice.findAll as jest.Mock;
const promotionFindAll = StorefrontPromotion.findAll as jest.Mock;

describe('quoteStorefrontCart validation', () => {
  it.each([
    [{ enabled: false, unavailableMessage: 'Temporarily closed' }, '2026-11-06', false],
    [{ daysOfWeek: [5], unavailableMessage: 'Friday tours only' }, '2026-11-07', false],
    [{ daysOfWeek: [5] }, '2026-11-06', true],
  ])('enforces add-on availability in server-side quotes (%j, %s)', async (availability, experienceDate, allowed) => {
    productFindAll.mockResolvedValue([{
      id: 1, name: 'Food Tour', price: 100, storefrontConfig: {}, productAddons: [{
        addonId: 7, priceOverride: null, storefrontConfig: { selectionMode: 'boolean', availability },
        addon: { id: 7, name: 'Drinks', basePrice: 20, isActive: true },
      }],
    }]);
    productPriceFindAll.mockResolvedValue([]);
    promotionFindAll.mockResolvedValue([]);
    const request = { items: [{ productId: 1, quantity: 1, experienceDate: String(experienceDate), addons: [{ addonId: 7, quantity: 1 }] }] };
    if (allowed) await expect(quoteStorefrontCart(request)).resolves.toMatchObject({ total: 120 });
    else await expect(quoteStorefrontCart(request)).rejects.toMatchObject({ status: 400 });
    // The tour itself can still be bought without the unavailable extra.
    request.items[0].addons = [];
    await expect(quoteStorefrontCart(request)).resolves.toMatchObject({ total: 100 });
  });
  beforeEach(() => {
    jest.clearAllMocks();
    // Exercise availability rules before the fixture experiences take place.
    jest.useFakeTimers().setSystemTime(new Date('2026-10-01T12:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('rejects an empty cart', async () => {
    await expect(quoteStorefrontCart({ items: [] })).rejects.toThrow(
      'The cart must contain at least one item.',
    );
  });

  it('rejects quantities above the selected product maximum', async () => {
    productFindAll.mockResolvedValue([{
      id: 1,
      name: 'Pub Crawl',
      slug: 'pub-crawl',
      price: 100,
      storefrontConfig: { maxParticipants: 50 },
      productAddons: [],
    }]);
    productPriceFindAll.mockResolvedValue([]);

    await expect(
      quoteStorefrontCart({
        items: [{ productId: 1, quantity: 51 }],
      }),
    ).rejects.toThrow('items[0].quantity must be an integer between 1 and 50.');
  });

  it('rejects malformed experience dates', async () => {
    await expect(
      quoteStorefrontCart({
        items: [{ productId: 1, quantity: 1, experienceDate: '28-07-2026' }],
      }),
    ).rejects.toThrow('Experience date must use YYYY-MM-DD.');
  });

  it('rejects past experience dates', async () => {
    await expect(
      quoteStorefrontCart({
        items: [
          {
            productId: 1,
            quantity: 1,
            experienceDate: dayjs().subtract(1, 'day').format('YYYY-MM-DD'),
          },
        ],
      }),
    ).rejects.toThrow('Experience date cannot be in the past.');
  });

  it('allows past experience dates when explicitly requested', async () => {
    const experienceDate = dayjs().subtract(1, 'day').format('YYYY-MM-DD');
    productFindAll.mockResolvedValue([{
      id: 1,
      name: 'Pub Crawl',
      slug: 'pub-crawl',
      price: 100,
      storefrontConfig: { dateRequired: true },
      productAddons: [],
    }]);
    productPriceFindAll.mockResolvedValue([]);

    await expect(
      quoteStorefrontCart({
        items: [
          {
            productId: 1,
            quantity: 1,
            experienceDate,
          },
        ],
      }, undefined, { allowPastExperienceDates: true }),
    ).resolves.toEqual(expect.objectContaining({
      total: 100,
      items: [
        expect.objectContaining({
          productId: 1,
          experienceDate,
        }),
      ],
    }));
  });

  it('rejects a product date blocked by storefront availability rules', async () => {
    productFindAll.mockResolvedValue([{
      id: 1,
      name: 'Pub Crawl',
      slug: 'pub-crawl',
      price: 100,
      storefrontConfig: {
        dateRequired: true,
        timeMode: 'fixed',
        defaultStartTime: '21:00',
        availability: {
          blockedDates: [{
            date: '2026-12-31',
            reason: 'Book the New Year party instead.',
          }],
        },
      },
      productAddons: [],
    }]);
    productPriceFindAll.mockResolvedValue([]);

    await expect(
      quoteStorefrontCart({
        items: [{
          productId: 1,
          quantity: 1,
          experienceDate: '2026-12-31',
          experienceTime: '21:00',
        }],
      }),
    ).rejects.toThrow('Book the New Year party instead.');
  });

  it('uses the configured fixed date when the cart omits an activity date', async () => {
    productFindAll.mockResolvedValue([{
      id: 1,
      name: 'NYE Pub Crawl',
      slug: 'nye-pub-crawl',
      price: 120,
      storefrontConfig: {
        timeMode: 'fixed',
        defaultStartTime: '21:00',
        availability: {
          dateMode: 'fixed',
          fixedDate: '2026-12-31',
        },
      },
      productAddons: [],
    }]);
    productPriceFindAll.mockResolvedValue([]);

    await expect(
      quoteStorefrontCart({
        items: [{ productId: 1, quantity: 1 }],
      }),
    ).resolves.toEqual(expect.objectContaining({
      total: 120,
      items: [
        expect.objectContaining({
          productId: 1,
          experienceDate: '2026-12-31',
          experienceTime: '21:00',
        }),
      ],
    }));
  });

  it('rejects a date that differs from the configured fixed product date', async () => {
    productFindAll.mockResolvedValue([{
      id: 1,
      name: 'NYE Pub Crawl',
      slug: 'nye-pub-crawl',
      price: 120,
      storefrontConfig: {
        availability: {
          dateMode: 'fixed',
          fixedDate: '2026-12-31',
        },
      },
      productAddons: [],
    }]);
    productPriceFindAll.mockResolvedValue([]);

    await expect(
      quoteStorefrontCart({
        items: [{ productId: 1, quantity: 1, experienceDate: '2026-12-30' }],
      }),
    ).rejects.toThrow('NYE Pub Crawl can only be booked for 2026-12-31.');
  });

  it('rejects allowed-date products outside their configured dates', async () => {
    productFindAll.mockResolvedValue([{
      id: 1,
      name: 'Halloween Pub Crawl',
      slug: 'halloween-pub-crawl',
      price: 120,
      storefrontConfig: {
        availability: {
          dateMode: 'allowed_dates',
          allowedDates: ['2026-10-31'],
        },
      },
      productAddons: [],
    }]);
    productPriceFindAll.mockResolvedValue([]);

    await expect(
      quoteStorefrontCart({
        items: [{ productId: 1, quantity: 1, experienceDate: '2026-11-01' }],
      }),
    ).rejects.toThrow('Halloween Pub Crawl is not available on the selected date.');
  });

  it('applies a manual amount before discount calculation', async () => {
    productFindAll.mockResolvedValue([{
      id: 1,
      name: 'Pub Crawl',
      slug: 'pub-crawl',
      price: 31.57,
      storefrontConfig: {},
      productAddons: [],
    }]);
    productPriceFindAll.mockResolvedValue([]);
    promotionFindAll.mockResolvedValue([{
      id: 7,
      code: 'ROUND10',
      name: 'Rounded transfer discount',
      type: 'percentage',
      value: 10,
      currency: null,
      maxRedemptions: null,
      redemptionCount: 0,
      minSubtotal: null,
      metadata: null,
    }]);

    await expect(
      quoteStorefrontCart(
        {
          items: [{ productId: 1, quantity: 1 }],
          discountCode: 'ROUND10',
        },
        undefined,
        { amountBeforeDiscountOverride: 28 },
      ),
    ).resolves.toEqual(expect.objectContaining({
      subtotal: 28,
      addonTotal: 0,
      calculatedAmountBeforeDiscount: 31.57,
      amountBeforeDiscountOverride: 28,
      discountTotal: 2.8,
      total: 25.2,
      items: [
        expect.objectContaining({
          productId: 1,
          unitPrice: 28,
          baseTotal: 28,
          total: 28,
        }),
      ],
    }));
  });

  it('rejects carts with more than 20 lines', async () => {
    await expect(
      quoteStorefrontCart({
        items: Array.from({ length: 21 }, (_, index) => ({
          productId: index + 1,
          quantity: 1,
        })),
      }),
    ).rejects.toThrow('The cart cannot contain more than 20 items.');
  });
});

describe('storefront discount rules', () => {
  const promotion = (overrides: Record<string, unknown> = {}) => ({
    id: 1, code: 'SAVE', name: 'Save', type: 'fixed', value: 10, currency: 'PLN',
    maxRedemptions: null, redemptionCount: 0, minSubtotal: null, metadata: null, ...overrides,
  });
  const items = [{ productId: 28, quantity: 2, addons: [{ addonId: 7, quantity: 2 }] }];
  beforeEach(() => {
    jest.clearAllMocks();
    productFindAll.mockResolvedValue([{
      id: 28, name: 'Pub Crawl', price: 120, storefrontConfig: {},
      productAddons: [{
        addonId: 7, maxPerAttendee: 1, priceOverride: null, storefrontConfig: {},
        addon: { id: 7, name: 'Cocktail', isActive: true, basePrice: 30 },
      }],
    }]);
    productPriceFindAll.mockResolvedValue([]);
    promotionFindAll.mockResolvedValue([promotion()]);
  });

  it('rejects different codes before loading products, including the legacy singular field', async () => {
    for (const codes of [
      { discountCodes: ['DISCOUNTED-PC', 'NOMADTABLE'] },
      { discountCodes: ['SAVE'], discountCode: 'OTHER' },
    ]) {
      await expect(quoteStorefrontCart({ items, ...codes })).rejects.toThrow('Only one discount code');
    }
    expect(productFindAll).not.toHaveBeenCalled();
  });

  it('deduplicates repeated codes and preserves legacy booking-wide fixed discounts', async () => {
    const quote = await quoteStorefrontCart({ items, discountCodes: ['save', ' SAVE '], discountCode: 'SAVE' });
    expect(quote).toMatchObject({ subtotal: 240, addonTotal: 60, discountTotal: 10, total: 290, discountCodes: ['SAVE'] });
  });
  it('enforces a shared coupon minimum at checkout and recalculates the fixed discount per eligible guest', async () => {
    promotionFindAll.mockResolvedValue([promotion({ code: 'GROUP-DISCOUNT-25', value: 25,
      metadata: { productIds: [28], minGuests: 8, applicationBasis: 'person', discountScope: 'tour' } })]);
    const makeCart = (quantity: number) => ({ items: [{ productId: 28, quantity }], discountCode: 'GROUP-DISCOUNT-25' });
    expect(await quoteStorefrontCart(makeCart(8))).toMatchObject({ subtotal: 960, discountTotal: 200, total: 760 });
    expect(await quoteStorefrontCart(makeCart(9))).toMatchObject({ discountTotal: 225, total: 855 });
    await expect(quoteStorefrontCart(makeCart(7))).rejects.toThrow('at least 8 guests');
    await expect(quoteStorefrontCart({ items: [{ productId: 28, quantity: 4 }, { productId: 28, quantity: 4 }], discountCode: 'GROUP-DISCOUNT-25' })).rejects.toThrow('at least 8 guests');
  });
  it('retains and recalculates a personal recovery percentage when the guest count changes', async () => {
    productFindAll.mockResolvedValue([{ id: 32, name: 'NYE Pub Crawl', price: 250,
      storefrontConfig: { timeMode: 'select', startTimes: ['17:00', '19:30'] }, productAddons: [] }]);
    promotionFindAll.mockResolvedValue([promotion({ code: 'PABLO-DISCOUNT', type: 'percentage', value: 10, maxRedemptions: 1,
      metadata: { productIds: [32], applicationBasis: 'booking', discountScope: 'tour_and_addons', cartFollowup: {
        recipientHash: followupHash('pablo@example.test'), experiences: ['32|2030-12-31|19:30'], expiresAt: '2030-12-31T18:30:00Z',
      } } })]);
    for (const [quantity, discountTotal, total] of [[4, 100, 900], [6, 150, 1350], [2, 50, 450]]) {
      const quote = await quoteStorefrontCart({ discountCode: 'PABLO-DISCOUNT', items: [{ productId: 32, quantity,
        experienceDate: '2030-12-31', experienceTime: '19:30', options: { fullName: 'Pablo Example', email: 'pablo@example.test' } }] });
      expect(quote).toMatchObject({ discountCode: 'PABLO-DISCOUNT', discountTotal, total });
    }
  });

  it.each(['tour', 'tour_and_addons'])('applies fixed 10 PLN per participant, not per cocktail (%s)', async (discountScope) => {
    promotionFindAll.mockResolvedValue([promotion({ metadata: { applicationBasis: 'person', discountScope } })]);
    const quote = await quoteStorefrontCart({ items, discountCode: 'SAVE' });
    expect(quote).toMatchObject({ discountTotal: 20, total: 280 });
    expect(quote.discounts[0]).toMatchObject({ applicationBasis: 'person', discountScope, participantCount: 2, value: 10 });
  });

  it.each([
    ['booking', 'tour', 24], ['person', 'tour', 24],
    ['booking', 'tour_and_addons', 30], ['person', 'tour_and_addons', 30],
  ])('calculates 10 percent with %s / %s rules without multiplying the rate by participant count', async (applicationBasis, discountScope, expected) => {
    promotionFindAll.mockResolvedValue([promotion({ type: 'percentage', currency: null, metadata: { applicationBasis, discountScope } })]);
    expect((await quoteStorefrontCart({ items, discountCode: 'SAVE' })).discountTotal).toBe(expected);
  });

  it('keeps legacy percentage totals and rounds money once', async () => {
    promotionFindAll.mockResolvedValue([promotion({ type: 'percentage', value: 8.33, currency: null })]);
    const quote = await quoteStorefrontCart({ items: [{ productId: 28, quantity: 2 }], discountCode: 'SAVE' });
    expect(quote).toMatchObject({ discountTotal: 19.99, total: 220.01 });
  });

  it.each(['booking', 'person'])('caps a large %s tour-only discount without consuming add-on charges', async (applicationBasis) => {
    promotionFindAll.mockResolvedValue([promotion({ value: 1000, metadata: { applicationBasis, discountScope: 'tour' } })]);
    expect(await quoteStorefrontCart({ items, discountCode: 'SAVE' })).toMatchObject({ discountTotal: 240, total: 60 });
  });

  it('counts participants only for eligible products across multiple cart lines', async () => {
    const products = await productFindAll();
    productFindAll.mockResolvedValue([...products, { id: 32, name: 'NYE', price: 250, storefrontConfig: {}, productAddons: [] }]);
    promotionFindAll.mockResolvedValue([promotion({ metadata: { applicationBasis: 'person', discountScope: 'tour', productIds: [28] } })]);
    expect(await quoteStorefrontCart({ items: [...items, { productId: 28, quantity: 1, experienceDate: '2030-12-14' }, { productId: 32, quantity: 3 }], discountCode: 'SAVE' }))
      .toMatchObject({ discountTotal: 30, total: 1140, discounts: [expect.objectContaining({ participantCount: 3 })] });
  });

  it('does not transfer unused per-person discounts from cheap tickets to expensive tickets', async () => {
    productFindAll.mockResolvedValue([
      { id: 28, name: 'Small', price: 5, storefrontConfig: {}, productAddons: [] },
      { id: 32, name: 'Large', price: 100, storefrontConfig: {}, productAddons: [] },
    ]);
    promotionFindAll.mockResolvedValue([promotion({ metadata: { applicationBasis: 'person', discountScope: 'tour' } })]);
    expect(await quoteStorefrontCart({ items: [{ productId: 28, quantity: 2 }, { productId: 32, quantity: 1 }], discountCode: 'SAVE' }))
      .toMatchObject({ discountTotal: 20, total: 90 });
  });

  it('retains currency, redemption, minimum and product eligibility checks', async () => {
    for (const [override, message] of [
      [{ currency: 'EUR' }, 'not available for this currency'],
      [{ maxRedemptions: 1, redemptionCount: 1 }, 'redemption limit'],
      [{ minSubtotal: 500 }, 'minimum subtotal'],
      [{ metadata: { productIds: [32] } }, 'does not apply'],
    ] as const) {
      promotionFindAll.mockResolvedValue([promotion(override)]);
      await expect(quoteStorefrontCart({ items, discountCode: 'SAVE' })).rejects.toThrow(message);
    }
  });
});


describe('one unpaid selection per experience', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers().setSystemTime(new Date('2026-11-01T12:00:00Z'));
    productFindAll.mockResolvedValue([{
      id: 28, name: 'Pub Crawl', price: 120, storefrontConfig: { timeMode: 'fixed', defaultStartTime: '21:00' },
      productAddons: [{ addonId: 2, priceOverride: 44, storefrontConfig: { selectionMode: 'quantity' },
        addon: { id: 2, name: 'T-Shirts', basePrice: 44, isActive: true } }],
    }]);
    productPriceFindAll.mockResolvedValue([]);
    promotionFindAll.mockResolvedValue([]);
  });
  afterEach(() => jest.useRealTimers());
  const ticket = { productId: 28, quantity: 1, experienceDate: '2026-12-14', experienceTime: '21:00' };

  it('replaces the older ticket with the latest guests and extras, including product-default times', async () => {
    const quote = await quoteStorefrontCart({ items: [ticket, { ...ticket, experienceTime: undefined, addons: [{ addonId: 2, quantity: 1 }] }] });
    expect(quote).toMatchObject({ total: 164, subtotal: 120, addonTotal: 44 });
    expect(quote.items).toHaveLength(1);
    expect(quote.items[0]).toMatchObject({ quantity: 1, experienceTime: '21:00', addons: [{ addonId: 2, quantity: 1 }] });
  });
  it('replaces quantities rather than adding them and permits removing previous extras', async () => {
    const quote = await quoteStorefrontCart({ items: [{ ...ticket, quantity: 5, addons: [{ addonId: 2, quantity: 5 }] }, { ...ticket, quantity: 2 }] });
    expect(quote).toMatchObject({ total: 240, addonTotal: 0 });
    expect(quote.items).toHaveLength(1);
    expect(quote.items[0]).toMatchObject({ quantity: 2, addons: [] });
  });
  it('preserves intentionally authored staff payment-link lines', async () => {
    const quote = await quoteStorefrontCart({ items: [ticket, { ...ticket, addons: [{ addonId: 2, quantity: 1 }] }] }, undefined, { preserveExperienceLines: true });
    expect(quote.items).toHaveLength(2);
    expect(quote.total).toBe(284);
  });
  it('keeps different dates and different start times as separate experiences', async () => {
    const products = await productFindAll();
    products[0].storefrontConfig = { timeMode: 'manual' };
    productFindAll.mockResolvedValue(products);
    const quote = await quoteStorefrontCart({ items: [ticket, { ...ticket, experienceDate: '2026-12-15' }, { ...ticket, experienceTime: '19:30' }] });
    expect(quote.items).toHaveLength(3);
    expect(quote.total).toBe(360);
  });
});
