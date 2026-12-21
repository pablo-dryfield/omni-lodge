import type { Transaction } from 'sequelize';
import database from '../../config/database.js';
import Product from '../../models/Product.js';
import type StorefrontOrder from '../../models/StorefrontOrder.js';
import type { StorefrontProductConfig } from '../../types/storefront.js';
import type { ProductGroupSettings } from '../../utils/productGroups.js';
import logger from '../../utils/logger.js';
import { contactKey } from '../messageCenter/policy.js';
import { readProductGroups } from '../productGroupsService.js';
import { resolveProductPrices } from '../storefrontCommerceService.js';
import { resolveConfirmationDiscount, type ConfirmationDiscount } from '../confirmationDiscount.js';
import {
  activityOffer, emailActivityIds, emailActivities, customerConfirmationActivities, previewConfirmationActivities,
  successActivityOffer,
} from '../storefrontConfirmationActivities.js';

jest.mock('../../config/database.js', () => ({
  __esModule: true, default: { transaction: jest.fn(), query: jest.fn() },
}));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { warn: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: () => 'https://krawlthroughkrakow.com/store2' }));
jest.mock('../messageCenter/policy.js', () => ({
  ...jest.requireActual('../messageCenter/policy.js'), contactKey: jest.fn(),
}));
jest.mock('../productGroupsService.js', () => ({ readProductGroups: jest.fn() }));
jest.mock('../confirmationDiscount.js', () => ({ resolveConfirmationDiscount: jest.fn() }));
jest.mock('../storefrontCommerceService.js', () => ({
  resolveProductPrices: jest.fn(), STOREFRONT_CURRENCY: 'PLN',
}));

const settings: ProductGroupSettings = {
  version: 3,
  groups: [
    { key: 'website', name: 'Website', enabled: true, productIds: [28, 30] },
    { key: 'email', name: 'Email', enabled: true, productIds: [48, 28, 34, 29] },
    { key: 'groups', name: 'Groups', enabled: true, productIds: [30, 48, 29] },
  ],
  defaultGroupKey: 'website', successRules: [],
  emailDefaultGroupKey: 'email', emailRules: [{ minGuests: 8, maxGuests: null, groupKey: 'groups' }],
};
const items = [{ productId: 28, quantity: 5 }, { productId: 29, quantity: 4 }];
const product = (id: number, storefrontConfig: StorefrontProductConfig = {}) => ({
  id, status: true, name: 'Tour ' + id, storefrontConfig,
  imageUrl: 'https://media.krawlthroughkrakow.com/products/' + id + '/main.jpg', images: [],
});
const site = 'https://krawlthroughkrakow.com/staging/store2/';
const prices = new Map([[48, 329], [34, 270]]);
const now = new Date('2027-01-10T23:15:00Z'); // Already 11 January in Krakow.

test('selects by largest booked quantity, keeps email order and excludes every purchased product', () => {
  expect(emailActivityIds(settings, items)).toEqual([48, 34]);
  expect(emailActivityIds(settings, [items[0], { ...items[1], quantity: 8 }])).toEqual([30, 48]);
  expect(emailActivityIds(settings, [])).toEqual([]);
  expect(emailActivityIds({ ...settings, emailDefaultGroupKey: null }, items)).toEqual([]);
  expect(emailActivityIds({ ...settings, groups: settings.groups.map(g => ({ ...g, enabled: false })) }, items)).toEqual([]);
});

test('formats catalogue-only HTTPS links, discarding query and fragment and selecting the first valid ordered photo', () => {
  const entry = {
    ...product(48, { minParticipants: 8 }), name: ' Food\r\nTour Kraków ', imageUrl: 'http://example.test/unsafe',
    images: [
      { order: 2, url: 'https://media.krawlthroughkrakow.com/second.jpg', alt: '' },
      { order: 0, url: 'javascript:alert(0)', alt: '' },
      { order: 1, url: 'https://media.krawlthroughkrakow.com/first.jpg', alt: '' },
    ],
  };
  const result = emailActivities([48, 34], [product(34), entry], prices, site + '?recipient=hidden&order=42#book', now);
  expect(result).toHaveLength(2);
  expect(result[0]).toEqual({
    name: 'Food Tour Kraków', minimum: 8, price: 329,
    imageUrl: 'https://media.krawlthroughkrakow.com/first.jpg',
    href: site + 'food-tour-krakow-48/?utm_source=email_confirmation&utm_medium=email&utm_campaign=post_booking&utm_content=food-tour-krakow-48',
  });
  expect(result[1]).toMatchObject({ name: 'Tour 34', minimum: 1, price: 270 });
  expect(entry.images.map(i => i.order)).toEqual([2, 0, 1]);
});

test('omits unavailable products, bad prices, unsafe images and invalid storefront destinations', () => {
  const ids = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const products = [
    { ...product(1), status: false }, { ...product(2), name: '  ' },
    { ...product(3), imageUrl: 'https://name:password@media.example.test/a.jpg' },
    { ...product(4), imageUrl: null }, product(5), product(6), product(7), product(8),
  ];
  const badPrices = new Map(ids.slice(0, 4).map(id => [id, 200]));
  badPrices.set(5, 0).set(6, -1).set(7, NaN).set(9, 20);
  expect(emailActivities(ids, products, badPrices, site, now)).toEqual([]);
  for (const url of ['not a URL', 'http://example.test/store2', 'https://user@site.test/store2']) {
    expect(emailActivities([48], [product(48)], prices, url, now)).toEqual([]);
  }
});

test('fixed and allowed dates use Krakow calendar days, blocks, cutoffs and future alternatives', () => {
  const eligible = (config: StorefrontProductConfig) =>
    emailActivities([48], [product(48, config)], prices, site, now).length > 0;
  expect(eligible({ availability: { fixedDate: '2027-01-10' } })).toBe(false);
  expect(eligible({ availability: { fixedDate: '2027-01-11' } })).toBe(true);
  expect(eligible({ defaultStartTime: '00:45', availability: { fixedDate: '2027-01-11', cutoffMinutes: 30 } })).toBe(false);
  const blockedDates = [{ date: '2027-01-12' }];
  expect(eligible({ availability: { allowedDates: ['2027-01-10', '2027-01-12'], blockedDates } })).toBe(false);
  expect(eligible({ availability: { allowedDates: ['2027-01-12', '2027-01-13'], blockedDates } })).toBe(true);
  expect(eligible({ availability: { dateMode: 'allowed_dates', allowedDates: [] } })).toBe(false);
});

const order = {
  id: 64, items, orderSource: 'storefront', status: 'confirmed', paymentStatus: 'paid', customerEmail: ' Test.Guest@example.test ',
};
const outer = { id: 'delivery' } as unknown as Transaction;
const nested = { id: 'optional-group' } as unknown as Transaction;
const load = (patch: Record<string, unknown> = {}) =>
  customerConfirmationActivities({ ...order, ...patch } as unknown as StorefrontOrder, outer);
const tx = database.transaction as jest.Mock;
const query = database.query as jest.Mock;
const catalogue = Product.findAll as jest.Mock;
const groups = readProductGroups as jest.Mock;
const pricing = resolveProductPrices as jest.Mock;
const listed = [product(34), product(48)];

beforeEach(() => {
  jest.resetAllMocks();
  tx.mockImplementation((_options, run) => run(nested));
  groups.mockResolvedValue(settings);
  (contactKey as jest.Mock).mockReturnValue('synthetic-contact-key');
  query.mockResolvedValue([{ subscribed: true, requested: false }]);
  catalogue.mockResolvedValue(listed);
  pricing.mockResolvedValue(prices);
});

describe('placement-specific discounts', () => {
  const discount: ConfirmationDiscount = {
    code: 'NEXT20', type: 'fixed', value: 20, applicationBasis: 'person', discountScope: 'tour',
    coverage: 'listed', productIds: [34], minSubtotal: 180.5, validTo: '2030-07-12T22:30:00.000Z',
  };
  const lookup = jest.mocked(resolveConfirmationDiscount);
  const placements = { ...settings, successPromotionId: 7, emailPromotionId: 11 };
  beforeEach(() => {
    groups.mockResolvedValue(placements);
    lookup.mockResolvedValue(discount);
  });

  test('displays eligibility and expiry in Krakow time, including a summer day rollover', () => {
    expect(activityOffer(discount)).toStrictEqual({
      code: 'NEXT20', headline: '20 zł off per person', storewide: false, productIds: [34], validTo: discount.validTo,
      conditions: 'Minimum cart subtotal 180.50 zł. Add-ons excluded. Valid until 13 Jul 2030, 00:30 Krakow time.',
    });
    const unrestricted = {
      ...discount, value: 12.5, discountScope: 'tour_and_addons' as const, minSubtotal: 0, validTo: null,
    };
    expect(activityOffer({ ...unrestricted, applicationBasis: 'booking' })).toMatchObject({
      headline: '12.50 zł off per booking', conditions: '', validTo: null,
    });
    expect(activityOffer({ ...unrestricted, type: 'percentage' })).toMatchObject({
      headline: '12.50% off', conditions: '',
    });
  });

  test('uses the promotion scope for both percentage and fixed-amount headlines', () => {
    const example = { ...discount, value: 10, type: 'percentage' as const };
    expect(activityOffer({ ...example, coverage: 'store' })).toMatchObject({
      headline: '10% off all activities in our store', storewide: true,
    });
    expect(activityOffer({ ...discount, coverage: 'store' }).headline).toBe('20 zł off per person on all activities in our store');
    expect(activityOffer({ ...example, coverage: 'selected' })).toMatchObject({
      headline: '10% off selected activities in our store', storewide: false,
    });
  });

  test('a customer email reads its own code after consent and decorates only matching cards without altering URLs', async () => {
    const cards = await load();
    expect(lookup).toHaveBeenCalledWith(11, [48, 34], nested);
    expect(query.mock.invocationCallOrder[0]).toBeLessThan(lookup.mock.invocationCallOrder[0]);
    expect(cards.map(card => card.discount?.code)).toEqual([undefined, 'NEXT20']);
    expect(cards.map(card => card.price)).toEqual([329, 270]);
    for (const card of cards) {
      expect(card.href).toContain('utm_source=email_confirmation');
      expect(card.href).not.toContain('NEXT20');
    }
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/i);
  });

  test('filters by guest tier and purchases separately for each placement, including the staff preview', async () => {
    const larger = [items[0], { ...items[1], quantity: 8 }];
    lookup.mockResolvedValue({ ...discount, productIds: [30] });
    const offer = await successActivityOffer(order as unknown as StorefrontOrder, larger);
    expect(lookup).toHaveBeenCalledWith(7, [30]);
    expect(offer?.code).toBe('NEXT20');
    const cards = await previewConfirmationActivities(larger);
    expect(lookup).toHaveBeenCalledWith(11, [30, 48], undefined);
    // Product 30 was in the group but is no longer available for the email.
    expect(cards.map(card => card.name)).toEqual(['Tour 48']);
    expect(cards[0]).not.toHaveProperty('discount');
    expect(query).not.toHaveBeenCalled();
    expect(contactKey).not.toHaveBeenCalled();
  });

  test('a configured code never grants permission and a disabled placement performs no discount lookup', async () => {
    query.mockResolvedValueOnce([]);
    await expect(load()).resolves.toEqual([]);
    expect(catalogue).not.toHaveBeenCalled();
    groups.mockResolvedValueOnce({ ...placements, emailDefaultGroupKey: null });
    await expect(load()).resolves.toEqual([]);
    groups.mockResolvedValueOnce({ ...placements, defaultGroupKey: null });
    await expect(successActivityOffer(order as unknown as StorefrontOrder, items)).resolves.toBeNull();
    expect(lookup).not.toHaveBeenCalled();
  });

  test('an ineligible, exhausted or unavailable discount leaves the original cards intact', async () => {
    lookup.mockResolvedValue(null);
    const cards = await load();
    expect(lookup).toHaveBeenCalledTimes(1);
    expect(cards.map(card => card.name)).toEqual(['Tour 48', 'Tour 34']);
    for (const card of cards) expect(card).not.toHaveProperty('discount');
    await expect(successActivityOffer(order as unknown as StorefrontOrder, items)).resolves.toBeNull();
  });
});

test.each([
  { orderSource: 'manual' }, { status: 'cancelled' }, { paymentStatus: 'unpaid' },
  { paymentStatus: 'refunded' }, { items: [] }, { customerEmail: '' },
])('skips ineligible orders before optional reads %j', async patch => {
  await expect(load(patch)).resolves.toEqual([]);
  expect(tx).not.toHaveBeenCalled();
  expect(query).not.toHaveBeenCalled();
  expect(groups).not.toHaveBeenCalled();
});

test('paid customer reads use a nested transaction and require current email opt-in by normalized contact key', async () => {
  expect((await load()).map(a => a.name)).toEqual(['Tour 48', 'Tour 34']);
  expect(tx).toHaveBeenCalledWith({ transaction: outer }, expect.any(Function));
  expect(groups).toHaveBeenCalledWith(nested);
  expect(contactKey).toHaveBeenCalledWith('email', 'test.guest@example.test');
  const [sql, options] = query.mock.calls[0];
  expect(sql).toMatch(/channel\s*=\s*'email'/i);
  expect(sql).toMatch(/contact_key\s*=\s*\$key/i);
  expect(sql).toMatch(/opted_in_at IS NOT NULL/i);
  expect(sql).toMatch(/opted_out_at IS NULL OR opted_in_at > opted_out_at/i);
  expect(options).toMatchObject({ transaction: nested, bind: { key: 'synthetic-contact-key' } });
  expect(JSON.stringify(query.mock.calls)).not.toContain('example.test');
  expect(catalogue).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: [48, 34], status: true }, transaction: nested,
  }));
  expect(pricing).toHaveBeenCalledWith(listed, 'PLN', 1, nested);
});

test('missing permission, ambiguous consent or invalid email never returns an offer', async () => {
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{}, {}]);
  await expect(load()).resolves.toEqual([]);
  await expect(load()).resolves.toEqual([]);
  await expect(load({ customerEmail: 'invalid' })).resolves.toEqual([]);
  expect(query).toHaveBeenCalledTimes(2);
  expect(catalogue).not.toHaveBeenCalled();
  expect(pricing).not.toHaveBeenCalled();
});

test('a recipient-bound one-order request works without a subscription, never after withdrawal or recovery', async () => {
  const paid = {
    paymentMethod: 'stripe', stripePaymentIntentId: 'pi_local', total: 240, currency: 'PLN',
    metadata: { confirmationTokenHash: 'a'.repeat(64) },
  };
  const localOnly = [{ subscribed: false, requested: true }];
  query.mockResolvedValueOnce(localOnly);
  expect((await load(paid)).map(a => a.name)).toEqual(['Tour 48', 'Tour 34']);
  const [sql, options] = query.mock.calls[0];
  expect(sql).toMatch(/NOT EXISTS \(SELECT 1 FROM preference\)/);
  expect(sql).toContain('recipient_key = $key AND attempt_hash = $attempt');
  expect(sql).toContain('WHERE NOT EXISTS (SELECT 1 FROM choice WHERE withdrawn_at IS NOT NULL)');
  expect(options.bind).toMatchObject({ orderId: 64, key: 'synthetic-contact-key', attempt: expect.stringMatching(/^[a-f0-9]{64}$/) });
  query.mockResolvedValueOnce([]).mockResolvedValueOnce([{ subscribed: false, requested: false }]);
  await expect(load(paid)).resolves.toEqual([]);
  await expect(load(paid)).resolves.toEqual([]);
  query.mockResolvedValueOnce(localOnly).mockResolvedValueOnce([]);
  await expect(load({ ...paid, metadata: { ...paid.metadata, ongoingCartPublicId: 'c3010171-b0a2-4da7-a041-3dfdd0caf9f9' } })).resolves.toEqual([]);
  expect(catalogue).toHaveBeenCalledTimes(1);
});

test('missing savepoint or disabled email placement never falls through to staff preview', async () => {
  tx.mockImplementationOnce((_options, run) => run(undefined));
  await expect(load()).resolves.toEqual([]);
  groups.mockResolvedValueOnce({ ...settings, emailDefaultGroupKey: null, emailRules: [] });
  await expect(load()).resolves.toEqual([]);
  expect(query).not.toHaveBeenCalled();
  expect(catalogue).not.toHaveBeenCalled();
});

test.each(['savepoint', 'groups', 'preferences', 'catalogue', 'prices'])('failure reading %s leaves essential delivery usable', async stage => {
  const failure = new Error('confidential order data');
  const reads: Record<string, jest.Mock> = { savepoint: tx, groups, preferences: query, catalogue, prices: pricing };
  reads[stage].mockRejectedValueOnce(failure);
  await expect(load()).resolves.toEqual([]);
  expect(logger.warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify((logger.warn as jest.Mock).mock.calls)).not.toContain(failure.message);
});

test('staff preview never queries a recipient or starts delivery and silently omits inaccessible products', async () => {
  expect((await previewConfirmationActivities(items)).map(a => a.name)).toEqual(['Tour 48', 'Tour 34']);
  expect(query).not.toHaveBeenCalled();
  expect(contactKey).not.toHaveBeenCalled();
  expect(tx).not.toHaveBeenCalled();
  pricing.mockRejectedValueOnce(new Error('unavailable'));
  await expect(previewConfirmationActivities(items)).resolves.toEqual([]);
});
