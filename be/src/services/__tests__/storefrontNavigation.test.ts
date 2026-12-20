import { refreshNavigationProducts, sanitizeNavigationDetails } from '../storefrontNavigation.js';
import { runStorefrontCacheRefresh } from '../storefrontCacheRefreshService.js';
import { sqlCacheRefreshStore } from '../storefrontCacheRefreshStore.js';
import { loadStorefrontProducts } from '../../controllers/storefrontController.js';

jest.mock('../../controllers/storefrontController.js', () => ({ loadStorefrontProducts: jest.fn() }));
jest.mock('../configService.js', () => ({
  refreshConfigCacheKeys: jest.fn(),
  getConfigValue: (key: string) => ({
    STOREFRONT_CACHE_STAGING_ENABLED: true,
    STOREFRONT_CACHE_STAGING_SIGNING_SECRET: 'synthetic-only-staging-secret-for-tests',
    STOREFRONT_CACHE_CLOUDFLARE_TOKEN: 'synthetic-only-unit-test',
  } as Record<string, unknown>)[key],
}));
jest.mock('../storefrontCacheRefreshStore.js', () => ({ sqlCacheRefreshStore: { observe: jest.fn(), claim: jest.fn() } }));
jest.mock('../storefrontCacheRefreshHttp.js', () => ({ cacheJsonPost: jest.fn() }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { warn: jest.fn() } }));

const link = {
  environment: 'production', action: 'link', placement: 'Header', pagePath: '/faqs/',
  destination: '/about-us/how-to-join/', buttonLabel: 'How to Join!',
};
const capture = (patch: Record<string, unknown>) => sanitizeNavigationDetails({ ...link, ...patch });

test('covers all seven locations and canonical public pages, archives and legacy Store', () => {
  for (const placement of ['Header', 'Mobile menu', 'Footer', 'Page content', 'Floating booking button', 'Storefront', 'Breadcrumbs']) {
    expect(capture({ placement })).toEqual({ ...link, placement });
  }
  for (const path of ['/', '/store/', '/store2/', '/about-us/', '/author/dpbowman/page/2/',
    '/category/krakow-guides/page/3/', '/tag/krakow/', '/new-years-eve/', '/krakow-nightlife/']) {
    expect(capture({ destination: path + '?gclid=discard#untrusted' })).toEqual({ ...link, destination: path });
  }
  expect(capture({ pagePath: '/blog', destination: '/store2' }))
    .toMatchObject({ pagePath: '/blog/', destination: '/store2/' });
});

test('accepts #book including on the same product and ignores other in-page anchors', () => {
  const pagePath = '/staging/store2/nye-pub-crawl-32/';
  const staging = { pagePath, environment: 'staging' };
  for (const destination of ['#book', pagePath + '?secret=drop#book']) {
    expect(capture({ ...staging, destination })).toMatchObject({ pagePath, destination: pagePath + '#book' });
  }
  expect(capture({ ...staging, destination: '/staging/' })).toMatchObject({ destination: '/staging/' });
  for (const destination of ['#private', pagePath + '#book?token=drop', pagePath + '#book#other']) {
    expect(capture({ ...staging, destination })).toBeNull();
  }
});

test('menu controls carry no navigation target and cannot be mistaken for page links', () => {
  const { destination, ...menu } = link;
  for (const action of ['open_menu', 'close_menu', 'toggle_submenu']) {
    const buttonLabel = action === 'toggle_submenu' ? 'About Us' : action === 'open_menu' ? 'Open menu' : 'Close menu';
    const control = { ...menu, action, placement: 'Mobile menu', buttonLabel };
    expect(sanitizeNavigationDetails(control)).toEqual(control);
    expect(sanitizeNavigationDetails({ ...control, destination })).toBeNull();
    expect(sanitizeNavigationDetails({ ...control, placement: 'Page content' })).toBeNull();
  }
});

test('never retains unreviewed labels or arbitrary event fields', () => {
  for (const buttonLabel of [null, 9, [], 'Private Person', 'a@example.com', '+48 501 123 987',
    'https://example.invalid/', 'Cookie=private', 'x'.repeat(121), 'Home\u202e', '<img>']) {
    expect(capture({ buttonLabel, url: 'https://other.invalid/', referrer: '/other/', contact: { firstName: 'Private' } }))
      .toEqual({ ...link, buttonLabel: 'Header link' });
  }
  expect(capture({ buttonLabel: 'FAQ’s' })?.buttonLabel).toBe('FAQ’s');
  expect(capture({ buttonLabel: 'Krakow nightlife', destination: '/krakow-nightlife/' })?.buttonLabel)
    .toBe('Krakow nightlife');
});

test('rejects private paths, mixed environments, Home as source, external URLs and malformed events', () => {
  for (const value of [null, false, [], {}, 'bad']) expect(sanitizeNavigationDetails(value)).toBeNull();
  for (const path of ['https://krawlthroughkrakow.com/faqs/', '//example.invalid/', 'javascript:alert(1)',
    '/%2e%2e/faq/', '/about-us/../faqs/', '/wp-admin/', '/private-data/', '/store2/order/42/',
    '/store2/cart/', '/store2/checkout/', '/store2/checkout/success/', '/store2/guest-name-1234/']) {
    expect(capture({ pagePath: path })).toBeNull();
    expect(capture({ destination: path })).toBeNull();
  }
  for (const patch of [{ pagePath: '/' }, { pagePath: '/staging/', destination: '/staging/blog/', environment: 'staging' },
    { placement: 'Unknown' }, { action: 'purchase' }, { environment: 'unknown' }, { destination: undefined },
    { destination: '/staging/contact/' }, { environment: 'staging', pagePath: '/staging/blog/' }]) {
    expect(capture(patch)).toBeNull();
  }
});

test('a bounded catalogue snapshot replaces startup routes and does not trust a submitted product slug', () => {
  const before = '/store2/pub-crawl-28/';
  const next = '/store2/new-experience-99/';
  expect(capture({ destination: before })).toMatchObject({ destination: before });
  expect(capture({ destination: next })).toBeNull();
  refreshNavigationProducts([{ id: 99, slug: 'new-experience-99' }]);
  expect(capture({ destination: next })).toMatchObject({ destination: next });
  expect(capture({ destination: before })).toBeNull();
  refreshNavigationProducts([{ id: 100, slug: 'path-trick-9' }]);
  refreshNavigationProducts(Array.from({ length: 501 }, (_, i) => ({ id: i + 1, slug: 'product-' + (i + 1) })));
  for (const bad of [null, {}, [null], [undefined], [{ id: 3, slug: 'one-3' }, { id: 3, slug: 'two-3' }]]) {
    refreshNavigationProducts(bad as never);
    expect(capture({ destination: next })).toMatchObject({ destination: next });
  }
  expect(capture({ destination: next })).toMatchObject({ destination: next });
  expect(capture({ destination: '/store2/product-1/' })).toBeNull();
  refreshNavigationProducts([]);
  expect(capture({ destination: next })).toBeNull();
  expect(capture({})).toEqual(link);
});

test('the cache worker updates the same navigation map using its single existing catalogue load', async () => {
  const disabled = process.env.DISABLE_BACKGROUND_JOBS;
  try {
    process.env.DISABLE_BACKGROUND_JOBS = 'false';
    const destination = '/store2/new-tour-97/';
    expect(capture({ destination })).toBeNull();
    (loadStorefrontProducts as jest.Mock).mockResolvedValueOnce([{ id: 97, slug: 'new-tour-97', addons: [] }]);
    await runStorefrontCacheRefresh(true);
    expect(loadStorefrontProducts).toHaveBeenCalledTimes(1);
    expect(sqlCacheRefreshStore.observe).toHaveBeenCalledWith('staging', expect.objectContaining({
      products: [expect.objectContaining({ id: 97, slug: 'new-tour-97' })],
    }));
    expect(sqlCacheRefreshStore.claim).toHaveBeenCalledTimes(1);
    expect(capture({ destination })).toMatchObject({ destination });
  } finally {
    if (disabled === undefined) delete process.env.DISABLE_BACKGROUND_JOBS;
    else process.env.DISABLE_BACKGROUND_JOBS = disabled;
  }
});
