import { affiliateSitemapPaths } from '../affiliatePageSitemap.js';

const ktk = 'https://krawlthroughkrakow.com';
const food = 'https://foodtourkrakow.com';
const xml = (...urls: string[]) =>
  '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
  urls.map(url => '<url><loc>' + url + '</loc></url>').join('') + '</urlset>';

let request: jest.SpyInstance;
let now = Date.now();
beforeEach(() => {
  now += 86_400_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  request = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Unexpected request'));
});
afterEach(() => jest.restoreAllMocks());

it('fetches only the two approved sitemaps with a deadline and no redirects', async () => {
  for (const origin of ['https://example.com', ktk + '.example.com', food + '/api', 'http://foodtourkrakow.com']) {
    expect(await affiliateSitemapPaths(origin)).toEqual([]);
  }
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(new Response(xml(ktk + '/about-us/how-to-join/')))
    .mockResolvedValueOnce(new Response(xml(food + '/private-tours', food + '/faq')));
  const [first, second] = await Promise.all([affiliateSitemapPaths(ktk), affiliateSitemapPaths(ktk)]);
  expect(first).toEqual(['/about-us/how-to-join/']);
  first.pop();
  expect(second).toEqual(['/about-us/how-to-join/']);
  expect(await affiliateSitemapPaths(food)).toEqual(['/private-tours', '/faq']);
  expect(await affiliateSitemapPaths(ktk)).toEqual(second);
  const options = { redirect: 'error', signal: expect.any(AbortSignal) };
  expect(request.mock.calls).toEqual([
    [ktk + '/sitemap-ktk-content.xml', options], [food + '/sitemap.xml', options],
  ]);
});

it('keeps unique article and archive paths while excluding private, transactional and offsite URLs', async () => {
  const bad = ['/', '//outside.example/path', '/wp-admin/', '/private/', '/store2/boat-41/', '/cart/', '/checkout',
    '/book/food-tour-krakow', '/booking/', '/api/products', '/path?q=1', '/path#section', '/%2fother', '/../admin'];
  request.mockResolvedValueOnce(new Response(xml(...bad.map(path => ktk + path),
    food + '/faq', ktk + '.example.org/path', ktk + '@example.org/path',
    ktk + '/blog/', ktk + '/blog/', ktk + '/category/travel/page/2/', ktk + '/krakow-nightlife/')));
  expect(await affiliateSitemapPaths(ktk)).toEqual(['/blog/', '/category/travel/page/2/', '/krakow-nightlife/']);
});

it('retains the last good data through errors, truncated XML and oversized streams, then recovers', async () => {
  const old = ktk + '/contact/';
  const fresh = ktk + '/gallery/';
  request.mockResolvedValueOnce(new Response(xml(old)))
    .mockRejectedValueOnce(new Error('Timeout'))
    .mockResolvedValueOnce(new Response(xml(fresh).replace('</urlset>', '')))
    .mockResolvedValueOnce(new Response(xml(fresh), { headers: { 'Content-Length': '1048576' } }))
    .mockResolvedValueOnce(new Response(xml(fresh) + ' '.repeat(1024 * 1024)))
    .mockResolvedValueOnce(new Response(xml(fresh)));
  expect(await affiliateSitemapPaths(ktk)).toEqual(['/contact/']);
  now += 3_600_001;
  for (let i = 0; i < 4; i++) {
    expect(await affiliateSitemapPaths(ktk)).toEqual(['/contact/']);
    expect(await affiliateSitemapPaths(ktk)).toEqual(['/contact/']);
    now += 60_001;
  }
  expect(await affiliateSitemapPaths(ktk)).toEqual(['/gallery/']);
  expect(request).toHaveBeenCalledTimes(6);
});
