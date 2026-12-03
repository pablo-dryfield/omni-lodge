import { createHash, createHmac } from 'node:crypto';
import type { StorefrontProduct } from '../controllers/storefrontController.js';
import { CACHE_REFRESH_TARGETS, type CacheRefreshEnvironment } from '../config/storefrontCacheRefreshConfig.js';

export type CacheProduct = { id: number; slug: string; digest: string };
export type CacheSnapshot = { revision: string; products: CacheProduct[] };
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    const result = JSON.stringify(value);
    if (result === undefined || (typeof value === 'number' && !Number.isFinite(value))) throw new Error('Invalid public catalogue value');
    return result;
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  return `{${Object.keys(value).sort().filter(k => (value as Record<string, unknown>)[k] !== undefined).map(k => `${JSON.stringify(k)}:${canonicalJson((value as Record<string, unknown>)[k])}`).join(',')}}`;
};
export const digest = (value: unknown): string => createHash('sha256').update(canonicalJson(value)).digest('hex');
export const validSlug = (slug: string, id?: number): boolean => /^[a-z0-9][a-z0-9-]{0,180}-[1-9][0-9]*$/.test(slug) && (id === undefined || slug.endsWith(`-${id}`));
export function catalogueSnapshot(products: StorefrontProduct[]): CacheSnapshot {
  if (!Array.isArray(products) || products.length > 500) throw new Error('Bounded public catalogue required');
  const seen = new Set<number>();
  const snapshot = products.map(product => {
    if (!Number.isSafeInteger(product.id) || product.id <= 0 || seen.has(product.id) || !validSlug(product.slug, product.id)) throw new Error('Invalid public product identity');
    seen.add(product.id);
    // Stock counts change during normal bookings. They are intentionally not a
    // content-cache signal. All public editorial/configuration/price data stays.
    const editorial = { ...product, addons: product.addons.map(({ inventory: _inventory, ...addon }) => addon) };
    return { id: product.id, slug: product.slug, digest: digest(editorial) };
  }).sort((a, b) => a.id - b.id);
  return { products: snapshot, revision: digest(snapshot) };
}
export const signingKey = (environment: CacheRefreshEnvironment): string => `STOREFRONT_CACHE_${environment.toUpperCase()}_SIGNING_SECRET`;
export const enabledKey = (environment: CacheRefreshEnvironment): string => `STOREFRONT_CACHE_${environment.toUpperCase()}_ENABLED`;
export const signature = (key: string, timestamp: string, body: string): string => createHmac('sha256', key).update(`${timestamp}.${body}`).digest('hex');
export const receiverUrl = (environment: CacheRefreshEnvironment): string => CACHE_REFRESH_TARGETS[environment];
export function validatePaths(value: unknown, environment: CacheRefreshEnvironment): string[] {
  if (!Array.isArray(value) || value.length > 1000) throw new Error('Bounded cache plan required');
  const prefix = environment === 'staging' ? '/staging/store2/' : '/store2/';
  const paths = value.map(v => {
    if (typeof v !== 'string' || !v.startsWith(prefix) || !v.endsWith('/') || !validSlug(v.slice(prefix.length, -1))) throw new Error('Cache plan outside public product pages');
    return v;
  });
  if (new Set(paths).size !== paths.length) throw new Error('Duplicate cache paths');
  return paths;
}
export type PurgeBatch = { prefixes: string[] } | { files: Array<string | { url: string; headers: { 'CF-Device-Type': string } }> };
export function purgeBatches(paths: string[], environment: CacheRefreshEnvironment): PurgeBatch[] {
  const valid = validatePaths(paths, environment);
  const prefixes = ['krawlthroughkrakow.com', 'www.krawlthroughkrakow.com'].flatMap(host => valid.map(p => host + p));
  const batches: PurgeBatch[] = [];
  for (let i = 0; i < prefixes.length; i += 20) batches.push({ prefixes: prefixes.slice(i, i + 20) });
  const catalogue = environment === 'staging' ? '/staging/store2/' : '/store2/';
  const files: Array<string | { url: string; headers: { 'CF-Device-Type': string } }> = [];
  for (const host of ['krawlthroughkrakow.com', 'www.krawlthroughkrakow.com']) {
    const url = `https://${host}${catalogue}`;
    files.push(url);
    for (const device of ['desktop', 'mobile', 'tablet']) files.push({ url, headers: { 'CF-Device-Type': device } });
  }
  // Even an empty changed-product plan may represent catalogue ordering/removal.
  batches.push({ files });
  return batches;
}
