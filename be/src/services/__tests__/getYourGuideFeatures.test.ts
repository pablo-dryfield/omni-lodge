jest.mock('../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn(async () => []) } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), findAll: jest.fn() } }));
jest.mock('../../models/Addon.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/ProductAddon.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../models/AddonInventoryMapping.js', () => ({ __esModule: true, default: { findOne: jest.fn(async () => null) } }));
jest.mock('../../models/BookingAddon.js', () => ({ __esModule: true, default: { findAll: jest.fn(), create: jest.fn() } }));
jest.mock('../getYourGuideIntegrationService.js', () => ({ getGygMappings: jest.fn() }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
import database from '../../config/database.js';
import Product from '../../models/Product.js';
import Addon from '../../models/Addon.js';
import ProductAddon from '../../models/ProductAddon.js';
import AddonInventoryMapping from '../../models/AddonInventoryMapping.js';
import { getGygMappings } from '../getYourGuideIntegrationService.js';
import { getConfigValue } from '../configService.js';
import { getGygProductList, getGygProductDetails, getGygPricingCategories, getGygAddons, getGygCertificationAddons, recordGygNotification } from '../getYourGuideFeatureService.js';
import { projectGygAddons } from '../getYourGuideAddonService.js';
import type { GygProductMapping } from '../../config/getYourGuideApiConfig.js';
let mapping: GygProductMapping;
beforeEach(() => {
  jest.clearAllMocks();
  mapping = { externalProductId: 'pubcrawl', productId: 28, categories: ['ADULT'], startTimes: ['21:00'], weekdays: [1], capacity: 999, maxParticipants: 300, cutoffMinutes: 0, priceMode: 'manual' };
  (getGygMappings as jest.Mock).mockResolvedValue([mapping]);
  (getConfigValue as jest.Mock).mockImplementation(key => ({ GYG_API_SUPPLIER_ID: '264786', GYG_API_SUPPLIER_NAME: 'Kraktivity', GYG_API_DESTINATION_CITY: 'Krakow', GYG_API_DESTINATION_COUNTRY: 'POL' })[key as string]);
  (Product.findByPk as jest.Mock).mockResolvedValue({ id: 28, name: 'Pub Crawl', status: true, storefrontConfig: { content: { summary: '<b>Local tour</b>' } } });
  (Product.findAll as jest.Mock).mockResolvedValue([{ id: 28, name: 'Pub Crawl', status: true }]);
  (ProductAddon.findOne as jest.Mock).mockResolvedValue({ priceOverride: '20.00', storefrontConfig: {} });
  (Addon.findByPk as jest.Mock).mockResolvedValue({ id: 2, name: 'Cocktail', basePrice: 25, isActive: true });
  (AddonInventoryMapping.findOne as jest.Mock).mockResolvedValue(null);
});
it('lists only explicit active mappings for the configured supplier, using the authenticated mode', async () => {
  expect((await getGygProductList('264786', 'test')).products).toEqual([{ productId: 'pubcrawl', productTitle: 'Pub Crawl' }]);
  expect(getGygMappings).toHaveBeenLastCalledWith('test');
  await expect(getGygProductList('91985', 'prod')).rejects.toMatchObject({ details: { errorCode: 'INVALID_SUPPLIER' } });
  (Product.findAll as jest.Mock).mockResolvedValue([]);
  expect((await getGygProductList('264786', 'prod')).products).toEqual([]);
});
it('returns configured option titles, actual destination and matching participant limits', async () => {
  mapping.title = 'NYE First Group'; mapping.minParticipants = 2;
  expect(await getGygProductDetails('pubcrawl', 'prod')).toEqual({ supplierId: '264786', productTitle: 'NYE First Group', productDescription: 'Local tour', destinationLocation: { city: 'Krakow', country: 'POL' }, configuration: { participantsConfiguration: { min: 2, max: 300 } } });
  await expect(getGygProductDetails('unknown', 'prod')).rejects.toMatchObject({ details: { errorCode: 'INVALID_PRODUCT' } });
});
it('does not invent ages or prices for manual or tiered categories', async () => {
  expect(await getGygPricingCategories('pubcrawl', 'prod')).toEqual({ pricingCategories: [{ category: 'ADULT', minTicketAmount: 1, maxTicketAmount: 300, ageFrom: null, ageTo: null, bookingCategory: 'STANDARD' }] });
  mapping.categoryDefinitions = [{ category: 'ADULT', minTicketAmount: 2, maxTicketAmount: 20, ageFrom: 18, ageTo: 99 }];
  mapping.priceMode = 'flat'; mapping.currency = 'PLN'; mapping.prices = [{ category: 'ADULT', price: 25000 }];
  expect((await getGygPricingCategories('pubcrawl', 'prod')).pricingCategories[0]).toMatchObject({ minTicketAmount: 2, ageFrom: 18, price: [{ priceType: 'RETAIL_PRICE', price: 25000, currency: 'PLN' }] });
});
it('exports only explicitly mapped active product add-ons with exact override prices', async () => {
  mapping.addons = [{ addonId: 2, addonType: 'DRINKS', addonDescription: 'One cocktail' }]; mapping.addonCurrency = 'PLN';
  expect(await getGygAddons('pubcrawl', 'prod')).toEqual({ addons: [{ addonType: 'DRINKS', addonDescription: 'One cocktail', retailPrice: 2000, currency: 'PLN' }] });
  expect(ProductAddon.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { productId: 28, addonId: 2 } }));
  (Addon.findByPk as jest.Mock).mockResolvedValue({ isActive: false });
  expect(await getGygAddons('pubcrawl', 'prod')).toEqual({ addons: [] });
});
it('does not export dated, size-based or bundle-priced add-ons as unlimited extras', async () => {
  mapping.addons = [{ addonId: 2, addonType: 'OTHERS', addonDescription: 'T-shirt' }]; mapping.addonCurrency = 'PLN';
  for (const storefrontConfig of [{ options: [{ value: 'S', label: 'Small' }] }, { availability: { daysOfWeek: [6] } }, { quantityPrices: { '3': 50 } }]) {
    (ProductAddon.findOne as jest.Mock).mockResolvedValue({ priceOverride: 20, storefrontConfig });
    await expect(getGygAddons('pubcrawl', 'prod')).rejects.toThrow('unsupported');
  }
  (ProductAddon.findOne as jest.Mock).mockResolvedValue({ priceOverride: 20, storefrontConfig: {} });
  (AddonInventoryMapping.findOne as jest.Mock).mockResolvedValue({ id: 1 });
  await expect(getGygAddons('pubcrawl', 'prod')).rejects.toThrow('stock capacity');
});
it('stores add-on quantities and provider prices without adding any guests or rejecting unmapped paid items', async () => {
  mapping.addons = [{ addonId: 2, addonType: 'DRINKS', addonDescription: 'One cocktail' }]; mapping.addonCurrency = 'PLN';
  const result = await projectGygAddons([{ addonType: 'DRINKS', addonDescription: 'One cocktail', count: 2, retailPrice: 1900 }, { addonType: 'OTHERS', addonDescription: 'Photo', count: 1, retailPrice: 1000 }], mapping, 'PLN');
  expect(result.amount).toBe('48.00'); expect(result.complete).toBe(true);
  expect(result.snapshot.addons).toEqual([expect.objectContaining({ addonId: 2, quantity: 2, unitPrice: 19, totalPrice: 38, requiresReview: false }), expect.objectContaining({ addonId: null, quantity: 1, requiresReview: true })]);
});
it('exports explicit channel entitlements while preserving storefront day rules and bundles', async () => {
  mapping.addons = [{ addonId: 2, addonType: 'DRINKS', addonDescription: 'Unlimited Cocktails', fulfillment: 'entitlement', retailPrice: 4000 }]; mapping.addonCurrency = 'PLN';
  const storefrontConfig = { availability: { daysOfWeek: [1, 2, 3, 4, 7] }, options: [{ quantity: 3, price: 40 }] };
  (ProductAddon.findOne as jest.Mock).mockResolvedValue({ priceOverride: 30, storefrontConfig });
  expect(await getGygAddons('pubcrawl', 'prod')).toEqual({ addons: [{ addonType: 'DRINKS', addonDescription: 'Unlimited Cocktails', retailPrice: 4000, currency: 'PLN' }] });
  expect(storefrontConfig.availability.daysOfWeek).toEqual([1, 2, 3, 4, 7]);
  const result = await projectGygAddons([{ addonType: 'DRINKS', addonDescription: 'Unlimited Cocktails', count: 2, retailPrice: 3900 }], mapping, 'PLN');
  expect(result.amount).toBe('78.00');
  expect(result.snapshot.addons[0]).toMatchObject({ addonId: 2, quantity: 2, requiresReview: false });
});
it('permits stock-backed shirts only with an explicit size-follow-up entitlement', async () => {
  mapping.addons = [{ addonId: 2, addonType: 'OTHERS', addonDescription: 'Pub Crawl T-shirt', fulfillment: 'size-follow-up', retailPrice: 6000 }]; mapping.addonCurrency = 'PLN';
  (Addon.findByPk as jest.Mock).mockResolvedValue({ id: 2, name: 'T-Shirts', basePrice: 44, isActive: true });
  (AddonInventoryMapping.findOne as jest.Mock).mockResolvedValue({ id: 1 });
  expect((await getGygAddons('pubcrawl', 'prod')).addons[0].retailPrice).toBe(6000);
  mapping.addons[0].fulfillment = 'entitlement';
  await expect(getGygAddons('pubcrawl', 'prod')).rejects.toThrow('stock capacity');
});
it('allows a stock-backed T-shirt fixture only in the expiring read-only certification catalog', async () => {
  const normalConfig = (getConfigValue as jest.Mock).getMockImplementation()!;
  (getConfigValue as jest.Mock).mockImplementation(key => key === 'GYG_API_ADDON_CERTIFICATION_UNTIL' ? new Date(Date.now()+600000).toISOString() : normalConfig(key));
  mapping.addons = [{ addonId: 2, addonType: 'OTHERS', addonDescription: 'KTK T-shirt' }]; mapping.addonCurrency = 'PLN';
  (Addon.findByPk as jest.Mock).mockResolvedValue({ id: 2, name: 'T-Shirts', basePrice: '44.00', isActive: true });
  (ProductAddon.findOne as jest.Mock).mockResolvedValue({ priceOverride: null, storefrontConfig: { selectionMode: 'range', minQuantity: 1, maxQuantity: 100 } });
  (AddonInventoryMapping.findOne as jest.Mock).mockResolvedValue({ id: 1 });
  expect(await getGygCertificationAddons('pubcrawl')).toEqual({ addons: [{ addonType: 'OTHERS', addonDescription: 'KTK T-shirt', retailPrice: 4400, currency: 'PLN' }] });
  expect(getGygMappings).toHaveBeenLastCalledWith('test');
  await expect(getGygAddons('pubcrawl', 'prod')).rejects.toThrow('stock capacity');
  await expect(getGygAddons('pubcrawl', 'test')).rejects.toThrow('stock capacity');
});
it.each(['', 'invalid', '2020-01-01T00:00:00Z'])('disables the isolated catalog for missing, invalid or expired test windows: %s', async until => {
  (getConfigValue as jest.Mock).mockReturnValue(until);
  await expect(getGygCertificationAddons('pubcrawl')).rejects.toThrow('disabled or expired');
  expect(getGygMappings).not.toHaveBeenCalled(); expect(Product.findByPk).not.toHaveBeenCalled();
});
it('does not publish a fabricated total when paid add-on amounts are malformed', async () => {
  const result = await projectGygAddons([{ addonType: 'DRINKS', count: 2, retailPrice: '2000' }], mapping, 'PLN');
  expect(result.amount).toBeNull(); expect(result.snapshot.addons[0].requiresReview).toBe(true);
});
it.each([
  { count: 1, retailPrice: Number.MAX_SAFE_INTEGER },
  { count: Number.MAX_SAFE_INTEGER, retailPrice: 2000 },
  { count: 5000, retailPrice: 999999999999 },
])('retains malformed paid add-ons without overflowing ledger money or integer columns: %j', async item => {
  const result = await projectGygAddons([{ addonType: 'DRINKS', ...item }], mapping, 'PLN');
  expect(result.amount).toBeNull(); expect(result.snapshot.addons[0]).toMatchObject({ requiresReview: true, unitPrice: null, totalPrice: null });
  expect(result.snapshot.addons[0].quantity).toBeLessThanOrEqual(5000);
});
it('uses ISO currency minor units for zero-decimal add-ons', async () => {
  const result = await projectGygAddons([{ addonType: 'FOOD', count: 2, retailPrice: 500 }], mapping, 'JPY');
  expect(result.amount).toBe('1000.00');
});
it('persists authenticated deactivation notices idempotently and does not disable a shared product', async () => {
  const input = { data: { notificationType: 'PRODUCT_DEACTIVATION', description: 'Provider test', dateTime: '2026-12-20T01:00:00Z', productDetails: { productId: 'pubcrawl', gygTourOptionId: '798406' }, notificationDetails: { errorType: 'no_availability' } } };
  await recordGygNotification(input, 'test'); await recordGygNotification(input, 'test');
  const calls = (database.query as jest.Mock).mock.calls;
  expect(calls[0][0]).toContain('ON CONFLICT(fingerprint) DO NOTHING');
  expect(calls[0][1].replacements.fingerprint).toBe(calls[1][1].replacements.fingerprint);
  expect(calls[0][1].replacements.mode).toBe('test');
  expect(Product.findByPk).not.toHaveBeenCalled();
  await expect(recordGygNotification({ data: {} }, 'prod')).rejects.toMatchObject({ details: { errorCode: 'VALIDATION_FAILURE' } });
});
