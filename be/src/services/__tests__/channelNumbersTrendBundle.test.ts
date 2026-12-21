jest.mock('../../models/CounterChannelMetric.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/Counter.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/CounterProduct.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/Channel.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/PaymentMethod.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/Addon.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/ProductAddon.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/Product.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/ProductType.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/ChannelCashCollectionLog.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn().mockResolvedValue([]) },
}));
jest.mock('../../finance/models/FinanceTransaction.js', () => ({
  __esModule: true,
  default: {},
}));

import Addon from '../../models/Addon';
import Channel from '../../models/Channel';
import Counter from '../../models/Counter';
import CounterChannelMetric from '../../models/CounterChannelMetric';
import CounterProduct from '../../models/CounterProduct';
import Product from '../../models/Product';
import ProductAddon from '../../models/ProductAddon';
import ProductType from '../../models/ProductType';
import { getChannelNumbersSummary, getChannelNumbersTrendBundle } from '../channelNumbersService';

const channelFindAll = Channel.findAll as jest.Mock;
const addonFindAll = Addon.findAll as jest.Mock;
const productAddonFindAll = ProductAddon.findAll as jest.Mock;
const productFindAll = Product.findAll as jest.Mock;
const productTypeFindAll = ProductType.findAll as jest.Mock;
const counterFindAll = Counter.findAll as jest.Mock;
const metricFindAll = CounterChannelMetric.findAll as jest.Mock;
const counterProductFindAll = CounterProduct.findAll as jest.Mock;

describe('getChannelNumbersTrendBundle', () => {
  beforeEach(() => {
    jest.clearAllMocks();

    channelFindAll.mockResolvedValue([{ id: 10, name: 'Viator' }]);
    addonFindAll.mockResolvedValue([{ id: 7, name: 'Cocktails', isActive: true }]);
    productAddonFindAll.mockResolvedValue([
      {
        addonId: 7,
        productId: 22,
        maxPerAttendee: null,
        sortOrder: 0,
        product: {
          id: 22,
          name: 'Pub Crawl',
          productTypeId: 2,
          ProductType: { id: 2, name: 'Main Product' },
        },
      },
    ]);
    productFindAll.mockResolvedValue([
      {
        id: 22,
        name: 'Pub Crawl',
        productTypeId: 2,
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
        status: true,
      },
      {
        id: 101,
        name: 'Viator',
        productTypeId: 2,
        createdAt: new Date('2024-01-01T00:00:00.000Z'),
        status: false,
      },
    ]);
    productTypeFindAll.mockResolvedValue([{ id: 2, name: 'Main Product' }]);
    counterFindAll.mockResolvedValue([
      { id: 1, date: '2025-08-16', productId: null },
      { id: 2, date: '2026-08-16', productId: 22 },
    ]);
    metricFindAll.mockResolvedValue([
      {
        counterId: 2,
        channelId: 10,
        kind: 'people',
        addonId: null,
        tallyType: 'booked',
        period: 'before_cutoff',
        qty: 5,
      },
      {
        counterId: 2,
        channelId: 10,
        kind: 'people',
        addonId: null,
        tallyType: 'attended',
        period: null,
        qty: 3,
      },
      {
        counterId: 2,
        channelId: 10,
        kind: 'addon',
        addonId: 7,
        tallyType: 'booked',
        period: 'before_cutoff',
        qty: 4,
      },
      {
        counterId: 2,
        channelId: 10,
        kind: 'addon',
        addonId: 7,
        tallyType: 'attended',
        period: null,
        qty: 1,
      },
    ]);
    counterProductFindAll.mockResolvedValue([
      { counterId: 1, productId: 101, quantity: 4, total: 0 },
    ]);
  });

  it('keeps both departure counters when aggregating the same product and day', async () => {
    counterFindAll.mockResolvedValue([
      { id: 2, date: '2026-12-31', productId: 22, departureTime: '17:00' },
      { id: 3, date: '2026-12-31', productId: 22, departureTime: '19:30' },
    ]);
    metricFindAll.mockResolvedValue([2, 3].map((counterId, index) => ({ counterId, channelId: 10,
      kind: 'people', addonId: null, tallyType: 'attended', period: null, qty: index + 2 })));
    const result = await getChannelNumbersTrendBundle({ referenceDate: '2026-12-31' });
    const people = result.current.entries.filter(e => e.productId === 22 && e.addonKey == null);
    expect(new Set(people.map(e => e.counterId))).toEqual(new Set([2, 3]));
    expect(people.reduce((n, e) => n + e.attended, 0)).toBe(5);
  });

  it('loads both years once and returns attended and clamped non-show values per bucket', async () => {
    const result = await getChannelNumbersTrendBundle({ referenceDate: '2026-08-31' });

    expect(result.currentYear).toBe(2026);
    expect(result.previousYear).toBe(2025);
    expect(result.current.entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          counterId: 2,
          productId: 22,
          addonKey: null,
          attended: 3,
          nonShow: 2,
        }),
        expect.objectContaining({
          counterId: 2,
          productId: 22,
          addonKey: 'cocktails',
          attended: 1,
          nonShow: 3,
        }),
      ]),
    );
    expect(result.previous.entries).toEqual([
      expect.objectContaining({
        counterId: 1,
        productId: 22,
        channelName: 'Viator',
        attended: 4,
        nonShow: 0,
      }),
    ]);
    expect(result.previousYearMetadata.products).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: 22, name: 'Pub Crawl', addonKeys: ['cocktails'] }),
      ]),
    );

    expect(channelFindAll).toHaveBeenCalledTimes(1);
    expect(addonFindAll).toHaveBeenCalledTimes(1);
    expect(productAddonFindAll).toHaveBeenCalledTimes(1);
    expect(productFindAll).toHaveBeenCalledTimes(1);
    expect(productTypeFindAll).toHaveBeenCalledTimes(1);
    expect(counterFindAll).toHaveBeenCalledTimes(1);
    expect(metricFindAll).toHaveBeenCalledTimes(1);
    expect(counterProductFindAll).toHaveBeenCalledTimes(1);
  });

  const sharedCocktails = () => {
    const links = [
      { addonId: 7, productId: 22, maxPerAttendee: 1, sortOrder: 5,
        product: { id: 22, name: 'Pub Crawl', productTypeId: 2, ProductType: { id: 2, name: 'Main Product' } } },
      { addonId: 7, productId: 23, maxPerAttendee: 1, sortOrder: 0,
        product: { id: 23, name: 'Private Pub Crawl', productTypeId: 2, ProductType: { id: 2, name: 'Main Product' } } },
    ];
    productAddonFindAll.mockResolvedValue(links);
    productFindAll.mockResolvedValue(links.map(link => ({ ...link.product, status: true,
      createdAt: new Date('2024-01-01T00:00:00Z') })));
    counterFindAll.mockResolvedValue([{ id: 2, date: '2026-08-16', productId: 22, notes: null }]);
    return links;
  };

  it('exposes shared cocktail columns for every configured product without duplicating the global add-on', async () => {
    const links = sharedCocktails();
    productAddonFindAll.mockResolvedValue([...links, links[0]]);
    const result = await getChannelNumbersSummary({ startDate: '2026-08-01', endDate: '2026-08-31' });
    expect(result.addons).toHaveLength(1);
    expect(result.addons[0].productId).toBe(23); // Representative metadata must not control all product columns.
    expect(result.products.filter(product => [22, 23].includes(product.id)))
      .toEqual(expect.arrayContaining([
        expect.objectContaining({ id: 22, addonKeys: ['cocktails'] }),
        expect.objectContaining({ id: 23, addonKeys: ['cocktails'] }),
      ]));
    expect(result.productTotals['22']).toMatchObject({ normal: 3, nonShow: 2,
      addons: { cocktails: 1 }, addonNonShow: { cocktails: 3 }, total: 9 });
    expect(result.productTotals['23'].total).toBe(0);
    expect(result.totals.total).toBe(9);
  });

  it('retains historical cocktail columns after their current product link is removed', async () => {
    const links = sharedCocktails();
    productAddonFindAll.mockResolvedValue([links[1]]);
    const result = await getChannelNumbersSummary({ startDate: '2026-08-01', endDate: '2026-08-31' });
    expect(result.products.find(product => product.id === 22)?.addonKeys).toEqual(['cocktails']);
    expect(result.productTotals['22'].addons.cocktails).toBe(1);
    expect(result.productTotals['22'].addonNonShow.cocktails).toBe(3);
  });

  it('keeps configured cocktail columns in an empty period', async () => {
    sharedCocktails();
    counterFindAll.mockResolvedValue([]);
    const result = await getChannelNumbersSummary({ startDate: '2026-08-01', endDate: '2026-08-31' });
    expect(result.products.find(product => product.id === 22)?.addonKeys).toEqual(['cocktails']);
    expect(result.totals.total).toBe(0);
  });

  it('preserves shared product links in previous-year chart metadata too', async () => {
    sharedCocktails();
    const result = await getChannelNumbersTrendBundle({ referenceDate: '2026-08-31' });
    for (const id of [22, 23]) {
      expect(result.previousYearMetadata.products.find(product => product.id === id)?.addonKeys).toEqual(['cocktails']);
    }
  });

  it('retains the product type for historical counters that predate catalog creation', async () => {
    productFindAll.mockResolvedValue([{ id: 22, name: 'Pub Crawl', productTypeId: 2,
      createdAt: new Date('2025-10-01T00:00:00Z'), status: true },
      { id: 101, name: 'Viator', productTypeId: 2, createdAt: new Date('2025-10-01T00:00:00Z'), status: false }]);
    counterFindAll.mockResolvedValue([{ id: 1, date: '2024-12-01', productId: null }]);
    const result = await getChannelNumbersTrendBundle({ referenceDate: '2025-01-31' });
    expect(result.previous.entries[0]).toMatchObject({ productId: 22, attended: 4 });
    expect(result.previousYearMetadata.products).toContainEqual(expect.objectContaining({ id: 22, productTypeId: 2 }));
  });

  it('provides whole-year product metadata even when the displayed summary range ends earlier', async () => {
    productFindAll.mockResolvedValue([{ id: 32, name: 'NYE Pub Crawl', productTypeId: 2,
      createdAt: new Date('2025-12-20T00:00:00Z'), status: true }]);
    counterFindAll.mockResolvedValue([{ id: 2, date: '2025-12-31', productId: 32 }]);
    const result = await getChannelNumbersTrendBundle({ referenceDate: '2025-11-30' });
    expect(result.currentYearMetadata.products).toContainEqual(expect.objectContaining({ id: 32, productTypeId: 2 }));
    expect(result.current.entries.some(entry => entry.productId === 32)).toBe(true);
  });
});
