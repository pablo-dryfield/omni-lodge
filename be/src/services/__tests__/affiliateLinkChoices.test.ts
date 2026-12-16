jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn() }));
jest.mock('../affiliatePageSitemap.js', () => ({ affiliateSitemapPaths: jest.fn() }));

import { Op } from 'sequelize';
import { AFFILIATE_LINK_SHORTCUTS, defaultAffiliateShortcuts, parseAffiliateShortcuts } from '../../config/affiliateLinkShortcuts';
import Product from '../../models/Product';
import { getConfigValue } from '../configService';
import { affiliateSitemapPaths } from '../affiliatePageSitemap';
import { buildAffiliateLinkChoices } from '../affiliateLinkChoices';

const ktk = 'https://krawlthroughkrakow.com/';
const food = 'https://foodtourkrakow.com/';
const sites = [{ url: ktk }, { url: food }];
const drawing = { id: 37, name: 'Life Drawing Session' };
const foodTour = { id: 48, name: 'Food Tour Krakow' };

beforeEach(() => {
  jest.resetAllMocks();
  (Product.findAll as jest.Mock).mockResolvedValue([]);
  jest.mocked(affiliateSitemapPaths).mockResolvedValue([]);
});

it('pins the four priority products first and preserves the catalogue order of remaining choices', async () => {
  const pubCrawl = { id: 28, name: 'Pub Crawl' };
  const nye = { id: 32, name: 'NYE Pub Crawl' };
  const bites = { id: 49, name: 'Krakow: Late Night Bites Polish Street Food and Drinks Tour' };
  const privateCrawl = { id: 31, name: 'Private Pub Crawl' };
  (Product.findAll as jest.Mock).mockResolvedValue([privateCrawl, bites, foodTour, drawing, nye, pubCrawl]);
  const { products, pages } = await buildAffiliateLinkChoices(sites);
  expect(getConfigValue).toHaveBeenCalledWith(AFFILIATE_LINK_SHORTCUTS);
  expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { status: { [Op.ne]: false } } }));
  expect(products).toEqual([
    { id: 28, label: pubCrawl.name, url: ktk },
    { id: 32, label: nye.name, url: ktk + 'new-years-eve/' },
    { id: 48, label: foodTour.name, url: food },
    { id: 49, label: bites.name, url: food },
    { id: 31, label: privateCrawl.name, url: ktk + 'store2/private-pub-crawl-31/' },
    { id: 37, label: drawing.name, url: ktk + 'store2/life-drawing-session-37/' },
  ]);
  expect(pages).toContainEqual({ label: 'How to Join', url: ktk + 'about-us/how-to-join/' });
  expect(pages).toContainEqual({ label: 'Private Tours', url: food + 'private-tours' });
});

it.each([
  { ids: [37, 48, 32], expected: [32, 48, 37] },
  { ids: [37], expected: [37] },
  { ids: [], expected: [] },
])('pins only products returned for the partner agreement $ids', async ({ ids, expected }) => {
  (Product.findAll as jest.Mock).mockResolvedValue(ids.map(id => ({ id, name: 'Product ' + id })));
  const { products } = await buildAffiliateLinkChoices(sites, ids);
  expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({
    where: { status: { [Op.ne]: false }, id: { [Op.in]: ids } },
  }));
  expect(products.map(product => product.id)).toEqual(expected);
});

it.each([
  { pinnedProductIds: [37, 999, 48], expected: [37, 48, 28] },
  { pinnedProductIds: [], expected: [48, 28, 37] },
])('honours configured pins $pinnedProductIds without adding missing products', async ({ pinnedProductIds, expected }) => {
  (getConfigValue as jest.Mock).mockReturnValue({ ...defaultAffiliateShortcuts, pinnedProductIds });
  (Product.findAll as jest.Mock).mockResolvedValue([foodTour, { id: 28, name: 'Pub Crawl' }, drawing]);
  const { products } = await buildAffiliateLinkChoices(sites);
  expect(products.map(product => product.id)).toEqual(expected);
});

it('limits overrides, store links, pages and sitemap requests to approved origins', async () => {
  (Product.findAll as jest.Mock).mockResolvedValue([drawing, foodTour]);
  (getConfigValue as jest.Mock).mockReturnValue({
    ...defaultAffiliateShortcuts,
    pages: [
      { label: 'Keep', url: food + 'contact' },
      { label: 'Lookalike', url: 'https://foodtourkrakow.com.example.org/contact' },
      { label: 'Different port', url: 'https://foodtourkrakow.com:8443/contact' },
    ],
  });
  jest.mocked(affiliateSitemapPaths).mockResolvedValue(['//elsewhere.example.org/test/', '/recipes']);
  const result = await buildAffiliateLinkChoices([{ url: food + 'tours' }, { url: food }]);
  expect(affiliateSitemapPaths).toHaveBeenCalledTimes(1);
  expect(affiliateSitemapPaths).toHaveBeenCalledWith('https://foodtourkrakow.com');
  expect(result).toEqual({
    products: [{ id: 48, label: foodTour.name, url: food }],
    pages: [{ label: 'Keep', url: food + 'contact' }, { label: 'Recipes', url: food + 'recipes' }],
  });
});

it('preserves curated labels and deduplicates sitemap entries by full URL', async () => {
  const pages = [{ label: 'Our FAQ', url: ktk + 'faq' }];
  (getConfigValue as jest.Mock).mockReturnValue({ ...defaultAffiliateShortcuts, pages });
  jest.mocked(affiliateSitemapPaths).mockImplementation(async origin =>
    origin === new URL(ktk).origin ? ['/faq', '/blog/night-out/', '/blog/night-out/'] : ['/faq']);
  expect((await buildAffiliateLinkChoices(sites)).pages).toEqual([
    ...pages,
    { label: 'Night Out', url: ktk + 'blog/night-out/' },
    { label: 'Faq', url: food + 'faq' },
  ]);
});

it('uses default pinning for saved JSON that omits pinnedProductIds while preserving overrides', async () => {
  const custom = 'https://tours.example.org/';
  (Product.findAll as jest.Mock).mockResolvedValue([drawing, foodTour]);
  (getConfigValue as jest.Mock).mockReturnValue(JSON.stringify({
    storeUrl: custom + 'shop/', productUrls: { 48: custom }, pages: [{ label: '  Info  ', url: custom + 'info' }],
  }));
  expect(await buildAffiliateLinkChoices([{ url: custom }])).toEqual({
    products: [
      { id: 48, label: foodTour.name, url: custom },
      { id: 37, label: drawing.name, url: custom + 'shop/life-drawing-session-37/' },
    ],
    pages: [{ label: 'Info', url: custom + 'info' }],
  });
});

it.each([
  { storeUrl: ktk + 'store2' },
  { storeUrl: ktk + '?ref=bad' },
  { storeUrl: ktk + '#book' },
  { storeUrl: 'http://example.org/' },
  { pinnedProductIds: null },
  { pinnedProductIds: '28,32' },
  { pinnedProductIds: ['28'] },
  { pinnedProductIds: [28, 28] },
  { pinnedProductIds: [0] },
  { pinnedProductIds: [-1] },
  { pinnedProductIds: [37.5] },
  { pinnedProductIds: [Number.MAX_SAFE_INTEGER + 1] },
  { productUrls: [] },
  { productUrls: { 0: ktk } },
  { productUrls: { '9007199254740992': ktk } },
  { productUrls: { 37: 'https://user@example.org/' } },
  { pages: {} },
  { pages: [{ label: ' ', url: ktk }] },
  { pages: [{ label: 'x'.repeat(121), url: ktk }] },
  { pages: [{ label: 'Invalid', url: 'javascript:void(0)' }] },
  { pages: [{ label: 'Invalid', url: food + 'x'.repeat(2048) }] },
])('rejects invalid link shortcut configuration (%#)', patch => {
  expect(() => parseAffiliateShortcuts({ ...defaultAffiliateShortcuts, ...patch })).toThrow();
});
