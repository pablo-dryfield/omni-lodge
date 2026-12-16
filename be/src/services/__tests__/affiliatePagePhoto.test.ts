import { getAffiliatePagePhoto } from '../affiliatePagePhoto.js';

const ktk = 'https://krawlthroughkrakow.com';
const food = 'https://foodtourkrakow.com';
const media = '/wp-content/mu-plugins/ktk-code-pages-assets/media/';
const image = ktk + media + 'blog-2020-5.jpg';
const html = (body: string) => new Response(body, { headers: { 'Content-Type': 'text/html; charset=UTF-8' } });
const post = '<meta content="' + image + '" property="og:image">';

let request: jest.SpyInstance;
let now = Date.now();
beforeEach(() => {
  now += 86_400_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  request = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Unexpected request'));
});
afterEach(() => jest.restoreAllMocks());

it('rejects unsafe URLs before making a request', async () => {
  const paths = ['/', '/store2/', '/checkout', '/my-account', '/login', '/internal/', '/admin/',
    '/private/', '/api/products', '/wp-admin', '/tours/payment/', '/book/a/', '/booking', '/a?x',
    '/a#section', '/a%2fb', '/./account', '/../', '/a\\b', '//a', '/a\n', '/' + 'a'.repeat(2048)];
  for (const url of [food + '.bad.test/faq', ktk + '@bad.test/gallery/', food + ':443/faq',
    'https://user@foodtourkrakow.com/faq', 'http://foodtourkrakow.com/faq', ...paths.map(path => ktk + path)]) {
    expect(await getAffiliatePagePhoto(url)).toBeNull();
  }
  expect(request).not.toHaveBeenCalled();
});

it('prefers a page-specific Open Graph photo and shares requests before and after the response', async () => {
  const url = ktk + '/2020-krakow-nightlife-guide/';
  request.mockResolvedValueOnce(html('<meta name="twitter:image" content="' + media + 'twitter.jpg">' + post));
  expect(await Promise.all([getAffiliatePagePhoto(url), getAffiliatePagePhoto(url)])).toEqual([image, image]);
  expect(await getAffiliatePagePhoto(url)).toBe(image);
  expect(request.mock.calls).toEqual([[url, { redirect: 'error', signal: expect.any(AbortSignal) }]]);
  now += 3_600_001;
  request.mockResolvedValueOnce(html('<img fetchpriority="high" width="1916" src="' + media + 'edited-header.jpg">'));
  expect(await getAffiliatePagePhoto(url)).toBe(ktk + media + 'edited-header.jpg');
});

it('returns the original Food Tour cover and ignores shared social images and navigation graphics', async () => {
  for (const src of ['/home/food-tour-selfie.webp', 'https://media.krawlthroughkrakow.com/products/48/tour.webp']) {
    request.mockResolvedValueOnce(html('<meta property="og:image" content="' + food + '/opengraph-image">' +
      '<img class="food-tour-logo__pierogi" src="/home/pierogi-1-transparent.webp">' +
      '<img class="object-cover" src="/_next/image?url=' + encodeURIComponent(src) + '&amp;w=3840&amp;q=75">' +
      '<img class="object-cover" loading="lazy" src="/home/another.webp">'));
    expect(await getAffiliatePagePhoto(food + (src.startsWith('/') ? '/private-tours' : '/tours/food-tour-krakow')))
      .toBe(src.startsWith('/') ? food + src : src);
  }
});

it('never returns generic, unrelated, offsite, executable or unsafe sources', async () => {
  request.mockResolvedValueOnce(html('<img fetchpriority="high" width="800" src="' + media + 'new_logo_solid.webp">' +
    '<img src="' + image + '" width="400" fetchpriority="high"><img src="' + image + '">' +
    '<meta property="og:image" content="https://example.com/image.jpg">' +
    '<meta property="og:image" content="' + image + '?edit">' +
    '<meta name="twitter:image" content="' + media + 'script.svg">'));
  expect(await getAffiliatePagePhoto(ktk + '/about-us/how-to-join/')).toBeNull();
  request.mockResolvedValueOnce(html('<img class="object-cover" src="/_next/image?url=https%3A%2F%2Fexample.com%2Fphoto.jpg">'));
  expect(await getAffiliatePagePhoto(food + '/contact')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it('rejects failed, non-HTML, redirected and oversized responses and retries after a short cooldown', async () => {
  const url = ktk + '/blog/';
  request.mockRejectedValueOnce(new Error('timeout'))
    .mockResolvedValueOnce(new Response(post, { headers: { 'Content-Type': 'application/json' } }))
    .mockResolvedValueOnce(Response.redirect(food + '/faq'))
    .mockResolvedValueOnce(new Response(post, { headers: { 'Content-Type': 'text/html', 'Content-Length': '2097152' } }))
    .mockResolvedValueOnce(html(post + ' '.repeat(1024 * 1024)))
    .mockResolvedValueOnce(html(post));
  for (let i = 0; i < 5; i++) {
    expect(await getAffiliatePagePhoto(url)).toBeNull();
    expect(await getAffiliatePagePhoto(url)).toBeNull();
    now += 60_001;
  }
  expect(await getAffiliatePagePhoto(url)).toBe(image);
  expect(request).toHaveBeenCalledTimes(6);
});
