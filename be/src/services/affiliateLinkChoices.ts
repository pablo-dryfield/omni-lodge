import { Op } from 'sequelize';
import Product from '../models/Product.js';
import { AFFILIATE_LINK_SHORTCUTS, defaultAffiliateShortcuts, parseAffiliateShortcuts } from '../config/affiliateLinkShortcuts.js';
import { createProductSlug } from '../utils/storefrontProductSlug.js';
import { getConfigValue } from './configService.js';
import { affiliateSitemapPaths } from './affiliatePageSitemap.js';

function pageLabel(path: string) {
  const segments = path.split('/').filter(Boolean);
  const title = segments.length === 2 && segments[0] !== 'tag' && segments[0] !== 'category'
    && segments[0] !== 'author' ? segments[1] : segments.join(' / ');
  return title.replace(/-/g, ' ').replace(/\b[a-z]/g, c => c.toUpperCase());
}

export async function buildAffiliateLinkChoices(sites: { url: string }[], productIds?: number[]) {
  const { storeUrl, pinnedProductIds, productUrls, pages } = parseAffiliateShortcuts(
    getConfigValue(AFFILIATE_LINK_SHORTCUTS) ?? defaultAffiliateShortcuts,
  );
  const origins = new Set(sites.map(site => new URL(site.url).origin));
  const approved = (url: string) => origins.has(new URL(url).origin);
  const [catalog, sitemaps] = await Promise.all([
    Product.findAll({
      where: { status: { [Op.ne]: false }, ...(productIds ? { id: { [Op.in]: productIds } } : {}) },
      attributes: ['id', 'name'],
      order: [['name', 'ASC']],
    }),
    Promise.all([...origins].map(async origin => ({
      origin, paths: await affiliateSitemapPaths(origin),
    }))),
  ]);
  const products = catalog.map(product => ({
    id: product.id,
    label: product.name,
    url: productUrls[product.id] ?? new URL(createProductSlug(product) + '/', storeUrl).href,
  })).filter(item => approved(item.url));
  // Rank only the eligible choices. Equal ranks preserve the catalogue order.
  const rank = new Map(pinnedProductIds.map((id, index) => [id, index]));
  products.sort((a, b) => (rank.get(a.id) ?? rank.size) - (rank.get(b.id) ?? rank.size));

  const byUrl = new Map(pages.filter(page => approved(page.url)).map(page => [page.url, page.label]));
  for (const { origin, paths } of sitemaps) {
    for (const path of paths) {
      const url = new URL(path, origin);
      if (url.origin === origin && !byUrl.has(url.href)) byUrl.set(url.href, pageLabel(url.pathname));
    }
  }
  return { products, pages: Array.from(byUrl, ([url, label]) => ({ label, url })) };
}
