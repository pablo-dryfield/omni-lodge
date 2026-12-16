import { createHash } from 'node:crypto';
import { Op } from 'sequelize';
import { AFFILIATE_LINK_SHORTCUTS, defaultAffiliateShortcuts, parseAffiliateShortcuts } from '../config/affiliateLinkShortcuts.js';
import HttpError from '../errors/HttpError.js';
import Product from '../models/Product.js';
import type { getAffiliateLinkChoices } from './affiliateLinkService.js';
import { getAffiliatePagePhoto } from './affiliatePagePhoto.js';
import { downloadAffiliatePhoto, isAffiliatePhotoUrl } from './affiliatePhotoDownload.js';
import { getConfigValue } from './configService.js';

export type PhotoChoices = Awaited<ReturnType<typeof getAffiliateLinkChoices>>;
type Photo = { id: string; url: string; alt: string };

function photosFor(items: { url: string | null; alt: string }[]): Photo[] {
  const result = new Map<string, Photo>();
  for (const { url, alt } of items) {
    if (url && isAffiliatePhotoUrl(url) && !result.has(url)) {
      result.set(url, { id: createHash('sha256').update(url).digest('hex'), url, alt });
    }
  }
  return [...result.values()];
}

async function productPhotos(id: number, choices: PhotoChoices): Promise<Photo[]> {
  const choice = choices.products.find(item => item.id === id);
  if (!choice) throw new HttpError(404, 'This product is unavailable.');
  const product = await Product.findOne({
    where: { id, status: { [Op.ne]: false } }, attributes: ['imageUrl', 'images'],
  });
  if (!product) throw new HttpError(404, 'This product is unavailable.');
  const images = (Array.isArray(product.images) ? product.images : [])
    .filter(image => typeof image?.url === 'string')
    .sort((a, b) => a.order - b.order)
    .map(image => ({ url: image.url, alt: typeof image.alt === 'string' && image.alt.trim() || choice.label }));
  const cover = images.find(image => image.url === product.imageUrl);
  return photosFor([cover ?? { url: product.imageUrl, alt: choice.label }, ...images]);
}

// Both endpoints receive a freshly scoped catalogue from the same resolver as
// the link picker. Never use a caller-supplied URL as a fetch destination.
export async function affiliateLinkPhotos(choices: PhotoChoices, destination: unknown): Promise<Photo[]> {
  if (typeof destination !== 'string') throw new HttpError(400, 'Choose a product or page.');
  if (/^product:[1-9]\d*$/.test(destination)) {
    const id = Number(destination.slice('product:'.length));
    if (!Number.isSafeInteger(id)) throw new HttpError(400, 'Invalid product ID.');
    return productPhotos(id, choices);
  }
  if (!destination.startsWith('page:https://')) throw new HttpError(400, 'Choose a product or page.');
  const url = destination.slice('page:'.length);
  const page = choices.pages.find(item => item.url === url);
  const site = choices.sites.find(item => new URL('/', item.url).href === url);
  if (!page && !site) throw new HttpError(404, 'This page is unavailable.');
  const { productUrls, pagePhotos } = parseAffiliateShortcuts(
    getConfigValue(AFFILIATE_LINK_SHORTCUTS) ?? defaultAffiliateShortcuts,
  );
  // Resolve the shared page BEFORE applying the user's scope. For instance,
  // the Food Tour homepage belongs to 48 even when only 49 is available.
  const productId = Object.keys(productUrls).find(id => productUrls[id] === url);
  if (productId) {
    if (!choices.products.some(product => product.id === Number(productId))) return [];
    return productPhotos(Number(productId), choices);
  }
  const urls = pagePhotos[url] ?? [await getAffiliatePagePhoto(url)];
  return photosFor(urls.map(photo => ({ url: photo, alt: page?.label ?? site!.label })));
}

export async function affiliateLinkPhotoDownload(choices: PhotoChoices, destination: unknown, photoId: unknown) {
  if (typeof photoId !== 'string' || !/^[a-f0-9]{64}$/.test(photoId)) {
    throw new HttpError(400, 'Choose a photo to download.');
  }
  const gallery = await affiliateLinkPhotos(choices, destination);
  const photo = gallery.find(item => item.id === photoId);
  if (!photo) throw new HttpError(404, 'This photo is no longer available. Reload the gallery.');
  return { bytes: await downloadAffiliatePhoto(photo.url), filename: 'photo-' + photo.id.slice(0, 16) + '.jpg' };
}
