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

it('routes by product ID, retaining separate Food Tour choices and canonical store slugs', async () => {
  const catalog = [
    { id: 28, name: 'Pub Crawl' },
    foodTour,
    { id: 49, name: 'Krakow: Late Night Bites Polish Street Food and Drinks Tour' },
    { id: 32, name: 'NYE Pub Crawl' },
    drawing,
    { id: 31, name: 'Private Pub Crawl' },
  ];
  (Product.findAll as jest.Mock).mockResolvedValue(catalog);
  const { products, pages } = await buildAffiliateLinkChoices(sites);
  expect(getConfigValue).toHaveBeenCalledWith(AFFILIATE_LINK_SHORTCUTS);
  expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { status: { [Op.ne]: false } } }));
  const urls = [ktk, food, food, ktk + 'new-years-eve/', ktk + 'store2/life-drawing-session-37/', ktk + 'store2/private-pub-crawl-31/'];
  expect(products).toEqual(catalog.map(({ id, name }, index) => ({ id, label: name, url: urls[index] })));
  expect(pages).toContainEqual({ label: 'How to Join', url: ktk + 'about-us/how-to-join/' });
  expect(pages).toContainEqual({ label: 'Private Tours', url: food + 'private-tours' });
});

it.each([{ ids: [37] }, { ids: [] }])('restricts active product lookup to the partner agreement $ids', async ({ ids }) => {
  await buildAffiliateLinkChoices(sites, ids);
  expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({
    where: { status: { [Op.ne]: false }, id: { [Op.in]: ids } },
  }));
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

it('honours configured website paths, homepage overrides and trimmed labels from JSON', async () => {
  const custom = 'https://tours.example.org/';
  (Product.findAll as jest.Mock).mockResolvedValue([drawing, foodTour]);
  (getConfigValue as jest.Mock).mockReturnValue(JSON.stringify({
    storeUrl: custom + 'shop/', productUrls: { 48: custom }, pages: [{ label: '  Info  ', url: custom + 'info' }],
  }));
  expect(await buildAffiliateLinkChoices([{ url: custom }])).toEqual({
    products: [
      { id: 37, label: drawing.name, url: custom + 'shop/life-drawing-session-37/' },
      { id: 48, label: foodTour.name, url: custom },
    ],
    pages: [{ label: 'Info', url: custom + 'info' }],
  });
});

it.each([
  { storeUrl: ktk + 'store2' },
  { storeUrl: ktk + '?ref=bad' },
  { storeUrl: ktk + '#book' },
  { storeUrl: 'http://example.org/' },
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
