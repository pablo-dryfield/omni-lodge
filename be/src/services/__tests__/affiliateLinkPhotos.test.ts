jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findOne: jest.fn(), findAll: jest.fn() } }));
jest.mock('../../models/User.js', () => ({}));
jest.mock('../../models/Booking.js', () => ({}));
jest.mock('../bookings/bookingUtmCatalogService.js', () => ({}));
jest.mock('../affiliateService.js', () => ({}));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../affiliatePageSitemap.js', () => ({ affiliateSitemapPaths: jest.fn() }));
jest.mock('../affiliatePagePhoto.js', () => ({ getAffiliatePagePhoto: jest.fn() }));
jest.mock('../affiliatePhotoDownload.js', () => ({
  ...jest.requireActual('../affiliatePhotoDownload.js'), downloadAffiliatePhoto: jest.fn(),
}));

import express from 'express';
import request from 'supertest';
import { Op } from 'sequelize';
import { AFFILIATE_LINK_SHORTCUTS, defaultAffiliateShortcuts, parseAffiliateShortcuts } from '../../config/affiliateLinkShortcuts';
import { affiliatePhotoControllers } from '../../controllers/affiliatePhotoController';
import HttpError from '../../errors/HttpError';
import Product from '../../models/Product';
import { getAffiliateLinkChoices } from '../affiliateLinkService';
import { affiliateLinkPhotos, type PhotoChoices } from '../affiliateLinkPhotos';
import { getAffiliatePagePhoto } from '../affiliatePagePhoto';
import { affiliateSitemapPaths } from '../affiliatePageSitemap';
import { downloadAffiliatePhoto } from '../affiliatePhotoDownload';
import { getConfigValue, refreshConfigCacheKeys } from '../configService';

const ktk = 'https://krawlthroughkrakow.com/';
const food = 'https://foodtourkrakow.com/';
const nye = ktk + 'new-years-eve/';
const info = ktk + 'about-us/how-to-join/';
const cover = 'https://media.krawlthroughkrakow.com/products/28/cover.webp';
const first = 'https://media.krawlthroughkrakow.com/products/28/first.jpg';
const second = 'https://media.krawlthroughkrakow.com/products/28/second.png';
const featured = ktk + 'wp-content/mu-plugins/ktk-homepage-assets/feature.jpg';
const actor = { id: 7, roleSlug: 'affiliate' };
const sites = [{ url: ktk, label: 'Krakow' }, { url: food, label: 'Food' }];
const choices: PhotoChoices = {
  sites, pages: [{ label: 'How to Join', url: info }, { label: 'NYE', url: nye }],
  products: [
    { id: 49, label: 'Late Night Bites', url: food },
    { id: 48, label: 'Food Tour', url: food },
    { id: 32, label: 'New Year', url: nye },
    { id: 28, label: 'Pub Crawl', url: ktk },
  ],
};

beforeEach(() => {
  jest.resetAllMocks();
  (Product.findOne as jest.Mock).mockResolvedValue({ imageUrl: cover, images: [] });
  (Product.findAll as jest.Mock).mockResolvedValue([{ id: 28, name: 'Pub Crawl' }]);
  jest.mocked(affiliateSitemapPaths).mockResolvedValue([]);
  jest.mocked(getAffiliatePagePhoto).mockResolvedValue(featured);
});

it('returns only configured HTTPS sites with destination choices and refreshes the same settings on each request', async () => {
  jest.mocked(getConfigValue).mockImplementation(key => key === 'AFFILIATE_LINK_DESTINATIONS'
    ? { destinations: [{ ...sites[0], internal: true }, { url: 'http://example.org/', label: 'Bad' }] } : null);
  const result = await getAffiliateLinkChoices(actor, [28]);
  expect(result.sites).toEqual([sites[0]]);
  expect(result.products).toEqual([choices.products[3]]);
  expect(refreshConfigCacheKeys).toHaveBeenCalledWith(['AFFILIATE_LINK_DESTINATIONS', AFFILIATE_LINK_SHORTCUTS]);
  expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({
    where: { status: { [Op.ne]: false }, id: { [Op.in]: [28] } },
  }));
  await expect(affiliateLinkPhotos(result, 'page:' + food)).rejects.toMatchObject({ status: 404 });
});

it('orders the cover first, preserves its alt text, deduplicates images and ignores unsupported entries', async () => {
  (Product.findOne as jest.Mock).mockResolvedValue({
    imageUrl: cover,
    images: [
      { url: second, order: 2, alt: ' ' }, { url: first, order: 1, alt: '  Friends  ' },
      { url: cover, order: 3, alt: 'Group' }, { url: second, order: 4, alt: 'Duplicate' },
      { url: 'https://unapproved.example/image.jpg', order: 0 }, null,
    ],
  });
  const photos = await affiliateLinkPhotos(choices, 'product:28');
  const id = expect.stringMatching(/^[0-9a-f]{64}$/);
  expect(photos).toEqual([
    { id, url: cover, alt: 'Group' }, { id, url: first, alt: 'Friends' }, { id, url: second, alt: 'Pub Crawl' },
  ]);
  expect(await affiliateLinkPhotos(choices, 'page:' + ktk)).toEqual(photos);
  expect(new Set(photos.map(photo => photo.id)).size).toBe(3);
});

it.each([
  ['page:' + ktk, 28], ['page:' + nye, 32], ['page:' + food, 48], ['product:49', 49],
])('uses the eligible product gallery for %s', async (destination, id) => {
  await affiliateLinkPhotos(choices, String(destination));
  expect(Product.findOne).toHaveBeenCalledWith({
    where: { id, status: { [Op.ne]: false } }, attributes: ['imageUrl', 'images'],
  });
  expect(getAffiliatePagePhoto).not.toHaveBeenCalled();
});

it('does not expose restricted product photos via a shared homepage, page override or featured image', async () => {
  const scoped = { ...choices, products: [choices.products[0]] };
  jest.mocked(getConfigValue).mockReturnValue({ ...defaultAffiliateShortcuts, pagePhotos: { [food]: [featured] } });
  await expect(affiliateLinkPhotos(scoped, 'product:48')).rejects.toMatchObject({ status: 404 });
  for (const url of [food, ktk, nye]) expect(await affiliateLinkPhotos(scoped, 'page:' + url)).toEqual([]);
  expect(Product.findOne).not.toHaveBeenCalled();
  expect(getAffiliatePagePhoto).not.toHaveBeenCalled();
});

it('checks current availability before reading photos, even for an earlier valid choice', async () => {
  (Product.findOne as jest.Mock).mockResolvedValue(null);
  await expect(affiliateLinkPhotos(choices, 'product:28')).rejects.toMatchObject({ status: 404 });
});

it.each([null, ['product:28'], 'product:0', 'product:028', 'product:1e2', 'product:9007199254740992',
  'page:https://unapproved.example/', 'page:' + info + '?s=1', 'page:' + info + '#here', 'page:' + ktk + 'unknown/',
])('rejects invalid and unlisted destinations before accessing any media (%j)', async destination => {
  await expect(affiliateLinkPhotos(choices, destination)).rejects.toBeInstanceOf(HttpError);
  expect(Product.findOne).not.toHaveBeenCalled();
  expect(getAffiliatePagePhoto).not.toHaveBeenCalled();
});

it('uses a page override in configured order, supports disabling a page and never authorizes extra URLs', async () => {
  const extra = ktk + 'private/';
  const config = { ...defaultAffiliateShortcuts, pagePhotos: { [info]: [featured, first, featured], [extra]: [first] } };
  jest.mocked(getConfigValue).mockReturnValue(config);
  expect((await affiliateLinkPhotos(choices, 'page:' + info)).map(x => x.url)).toEqual([featured, first]);
  await expect(affiliateLinkPhotos(choices, 'page:' + extra)).rejects.toMatchObject({ status: 404 });
  jest.mocked(getConfigValue).mockReturnValue({ ...config, pagePhotos: { [info]: [] } });
  expect(await affiliateLinkPhotos(choices, 'page:' + info)).toEqual([]);
  expect(getAffiliatePagePhoto).not.toHaveBeenCalled();
});

it('discovers the featured image of a listed page when no override exists, including legacy settings', async () => {
  const { pagePhotos: _unused, ...legacy } = defaultAffiliateShortcuts;
  jest.mocked(getConfigValue).mockReturnValue(JSON.stringify(legacy));
  expect(await affiliateLinkPhotos(choices, 'page:' + info)).toEqual([
    { id: expect.any(String), url: featured, alt: 'How to Join' },
  ]);
  expect(getAffiliatePagePhoto).toHaveBeenCalledWith(info);
  jest.mocked(getAffiliatePagePhoto).mockResolvedValue(null);
  expect(await affiliateLinkPhotos(choices, 'page:' + info)).toEqual([]);
});

it.each([null, [], false, { [info]: first }, { 'http://insecure.example/': [first] },
  { [info]: ['https://unapproved.example/img.jpg'] }, { [info]: [first, null] },
  { [info]: [first + '?suffix'] }, { [ktk]: [], [ktk.slice(0, -1)]: [] },
])('rejects invalid pagePhotos configuration %j', pagePhotos => {
  expect(() => parseAffiliateShortcuts({ ...defaultAffiliateShortcuts, pagePhotos })).toThrow();
});

function photoApp(load = () => getAffiliateLinkChoices(actor)) {
  const app = express();
  const handlers = affiliatePhotoControllers(load);
  app.get('/photos', handlers.list);
  app.get('/photos/download', handlers.download);
  return request(app);
}

it('downloads a current gallery member as a private JPEG attachment and rejects stale or arbitrary IDs', async () => {
  const app = photoApp();
  const destination = 'product:28';
  const { body } = await app.get('/photos').query({ destination }).expect(200).expect('Cache-Control', 'private, no-store');
  const photoId = body.photos[0].id;
  const jpeg = Buffer.from([255, 216, 255, 217]);
  jest.mocked(downloadAffiliatePhoto).mockResolvedValue(jpeg);
  const response = await app.get('/photos/download').query({ destination, photoId }).expect(200)
    .expect('Content-Type', 'image/jpeg').expect('Content-Disposition', /^attachment; filename="photo-[a-f0-9]+\.jpg"$/)
    .expect('Cache-Control', 'private, no-store').expect('X-Content-Type-Options', 'nosniff');
  expect(response.body).toEqual(jpeg);
  expect(downloadAffiliatePhoto).toHaveBeenCalledWith(cover);
  (Product.findOne as jest.Mock).mockResolvedValue({ imageUrl: first, images: [] });
  await app.get('/photos/download').query({ destination, photoId }).expect(404);
  await app.get('/photos/download').query({ destination, photoId: cover }).expect(400);
  await app.get('/photos/download').query({ destination: 'page:' + info, photoId }).expect(404);
  (Product.findAll as jest.Mock).mockResolvedValue([]);
  await app.get('/photos/download').query({ destination, photoId }).expect(404);
  expect(downloadAffiliatePhoto).toHaveBeenCalledTimes(1);
  expect(refreshConfigCacheKeys).toHaveBeenCalledTimes(6);
});

it('applies the same access check before listing or downloading', async () => {
  const app = photoApp(() => getAffiliateLinkChoices({ ...actor, roleSlug: 'developer' }));
  await app.get('/photos').query({ destination: 'product:28' }).expect(403);
  await app.get('/photos/download').query({ destination: 'product:28', photoId: '0'.repeat(64) }).expect(403);
  expect(Product.findAll).not.toHaveBeenCalled();
  expect(downloadAffiliatePhoto).not.toHaveBeenCalled();
});

it('preserves expected download errors and never exposes upstream error details', async () => {
  const app = photoApp();
  const destination = 'product:28';
  const [photo] = await affiliateLinkPhotos(choices, destination);
  for (const status of [429, 502]) {
    jest.mocked(downloadAffiliatePhoto).mockRejectedValueOnce(new HttpError(status, 'Please try again.'));
    await app.get('/photos/download').query({ destination, photoId: photo.id }).expect(status, { message: 'Please try again.' });
  }
  jest.mocked(downloadAffiliatePhoto).mockRejectedValueOnce(new Error('Internal error details'));
  const result = await app.get('/photos/download').query({ destination, photoId: photo.id }).expect(500);
  expect(result.text).not.toContain('Internal error details');
});
