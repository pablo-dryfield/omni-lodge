import { isAffiliatePhotoUrl } from '../services/affiliatePhotoDownload.js';

export const AFFILIATE_LINK_SHORTCUTS = 'AFFILIATE_LINK_SHORTCUTS';

const ktk = 'https://krawlthroughkrakow.com/';
const food = 'https://foodtourkrakow.com/';

export type AffiliateShortcutConfig = {
  storeUrl: string;
  pinnedProductIds: number[];
  productUrls: Record<string, string>;
  pages: { label: string; url: string }[];
  pagePhotos: Record<string, string[]>;
};

export const defaultAffiliateShortcuts: AffiliateShortcutConfig = {
  storeUrl: ktk + 'store2/',
  pinnedProductIds: [28, 32, 48, 49],
  pagePhotos: {},
  productUrls: {
    28: ktk,
    32: ktk + 'new-years-eve/',
    48: food,
    49: food,
  },
  // These pages appear first and remain available if a sitemap is offline.
  pages: [
    { label: 'How to Join', url: ktk + 'about-us/how-to-join/' },
    { label: 'Meeting Point', url: ktk + 'meeting-point/' },
    { label: 'New Year’s Eve', url: ktk + 'new-years-eve/' },
    { label: 'All Experiences', url: ktk + 'store2/' },
    { label: 'Other Tours', url: ktk + 'other-tours/' },
    { label: 'Stags & Hens', url: ktk + 'stagshens/' },
    { label: 'FAQs', url: ktk + 'faqs/' },
    { label: 'Gallery', url: ktk + 'gallery/' },
    { label: 'About Us', url: ktk + 'about-us/' },
    { label: 'Contact', url: ktk + 'contact/' },
    { label: 'Blog', url: ktk + 'blog/' },
    { label: 'Tours', url: food + 'tours' },
    { label: 'Private Tours', url: food + 'private-tours' },
    { label: 'FAQ', url: food + 'faq' },
    { label: 'About', url: food + 'about' },
    { label: 'Contact', url: food + 'contact' },
    { label: 'Blog', url: food + 'blog' },
    { label: 'Recipes', url: food + 'recipes' },
  ],
};

function httpsUrl(value: unknown): string {
  if (typeof value === 'string' && value.length <= 2048) {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  }
  throw new Error('Use HTTPS links without credentials for affiliate destinations.');
}

export function parseAffiliateShortcuts(raw: unknown): AffiliateShortcutConfig {
  const input = typeof raw === 'string' ? JSON.parse(raw) : raw;
  const { storeUrl, pinnedProductIds = defaultAffiliateShortcuts.pinnedProductIds, productUrls, pages, pagePhotos = {} } = input ?? {};
  const store = new URL(httpsUrl(storeUrl));
  if (!store.pathname.endsWith('/') || store.search || store.hash) {
    throw new Error('Store URL must end in a slash and contain no query or fragment.');
  }
  if (!productUrls || typeof productUrls !== 'object' || Array.isArray(productUrls) || !Array.isArray(pages)) {
    throw new Error('Provide productUrls keyed by product ID and a pages array.');
  }
  if (!Array.isArray(pinnedProductIds) || pinnedProductIds.some(id => !Number.isSafeInteger(id) || id <= 0)
      || new Set(pinnedProductIds).size !== pinnedProductIds.length) {
    throw new Error('Use an ordered array of unique positive product IDs for pinnedProductIds.');
  }
  const overrides: Record<string, string> = {};
  for (const [id, url] of Object.entries(productUrls)) {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new Error('Use positive product IDs.');
    overrides[id] = httpsUrl(url);
  }
  if (!pagePhotos || typeof pagePhotos !== 'object' || Array.isArray(pagePhotos)) {
    throw new Error('Provide pagePhotos as a mapping of page URLs to lists of approved image URLs.');
  }
  const photos: Record<string, string[]> = {};
  for (const [page, urls] of Object.entries(pagePhotos)) {
    const url = httpsUrl(page);
    if (photos[url] || !Array.isArray(urls) || !urls.every(isAffiliatePhotoUrl)) {
      throw new Error('Each page in pagePhotos must be unique and have a list of approved public image URLs.');
    }
    photos[url] = [...new Set<string>(urls)];
  }
  return {
    storeUrl: store.href, pinnedProductIds: [...pinnedProductIds], productUrls: overrides, pagePhotos: photos,
    pages: pages.map(page => {
      if (typeof page?.label !== 'string' || !page.label.trim() || page.label.length > 120) {
        throw new Error('Each page needs a label of up to 120 characters.');
      }
      return { label: page.label.trim(), url: httpsUrl(page.url) };
    }),
  };
}
