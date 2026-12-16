import sharp from 'sharp';
import { downloadAffiliatePhoto, isAffiliatePhotoUrl } from '../affiliatePhotoDownload.js';

const root = 'https://media.krawlthroughkrakow.com/products/';
const photo = root + '28/pub-crawl.webp';
const makePhoto = () => sharp({ create: { width: 20, height: 12, channels: 3, background: '#126ac0' } });
const response = (bytes: Buffer, mime = 'image/webp') =>
  new Response(new Uint8Array(bytes), { headers: { 'Content-Type': mime, 'Content-Length': String(bytes.length) } });

let request: jest.SpyInstance;
beforeEach(() => {
  request = jest.spyOn(global, 'fetch').mockRejectedValue(new Error('Unexpected request'));
});
afterEach(() => jest.restoreAllMocks());

it('accepts only canonical static media paths from the supported storefronts', async () => {
  for (const url of [
    photo, root + '32/Night_01.JPEG',
    'https://krawlthroughkrakow.com/wp-content/mu-plugins/ktk-code-pages-assets/media/gallery/party.jpg',
    'https://krawlthroughkrakow.com/wp-content/mu-plugins/ktk-homepage-assets/images/main.webp',
    'https://foodtourkrakow.com/home/cooking.avif',
  ]) expect(isAffiliatePhotoUrl(url)).toBe(true);
  for (const url of [
    '', 'https://example.com/28/main.jpg', photo.replace('https:', 'http:'),
    photo.replace('.com/', '.com.example.com/'), photo.replace('.com/', '.com@127.0.0.1/'),
    photo.replace('.com/', '.com:8080/'), photo + '?foo=bar', photo + '#part',
    root + '../admin.jpg', root + '2/../1/private.jpg', root + '2/%2e%2e.jpg', root + '2/test\\image.jpg',
    root + '2/a%2Fb.jpg', root + 'abc/cover.jpg', root + '2/test.svg', root + '2/' + 'a'.repeat(2048) + '.jpg',
    'https://krawlthroughkrakow.com/wp-admin/photo.jpg', 'https://foodtourkrakow.com/home/../private/photo.jpg',
  ]) {
    expect(isAffiliatePhotoUrl(url)).toBe(false);
    await expect(downloadAffiliatePhoto(url)).rejects.toMatchObject({ status: 400 });
  }
  expect(request).not.toHaveBeenCalled();
});

it.each(['jpeg', 'webp', 'png', 'avif'] as const)('converts real %s to a JPEG without metadata', async format => {
  const input = await makePhoto().toFormat(format).toBuffer();
  request.mockResolvedValueOnce(response(input, 'image/' + format));
  const result = await downloadAffiliatePhoto(photo);
  expect(request).toHaveBeenCalledWith(photo, expect.objectContaining({ redirect: 'error', signal: expect.any(AbortSignal) }));
  const metadata = await sharp(result).metadata();
  expect(metadata).toMatchObject({ format: 'jpeg', width: 20, height: 12, hasAlpha: false });
  expect(metadata.exif).toBeUndefined();
});

it('applies EXIF orientation before stripping the original metadata', async () => {
  const input = await makePhoto().withMetadata({ orientation: 6 }).jpeg().toBuffer();
  request.mockResolvedValueOnce(response(input, 'image/jpeg; charset=binary'));
  const output = await sharp(await downloadAffiliatePhoto(photo)).metadata();
  expect(output).toMatchObject({ width: 12, height: 20 });
  expect(output.exif).toBeUndefined();
  expect(output.icc).toBeUndefined();
});

it('allows a chunked body without trusting a misleading Content-Length', async () => {
  const input = new Uint8Array(await makePhoto().webp().toBuffer());
  request.mockResolvedValueOnce(new Response(input, { headers: { 'Content-Type': 'image/webp' } }));
  await expect(downloadAffiliatePhoto(photo)).resolves.toBeInstanceOf(Buffer);
  request.mockResolvedValueOnce(new Response(input, {
    headers: { 'Content-Type': 'image/webp', 'Content-Length': String(input.length + 10) },
  }));
  await expect(downloadAffiliatePhoto(photo)).rejects.toMatchObject({ status: 502 });
});

it('rejects redirects, invalid content, mismatched type, unsafe dimensions, timeout and excessive size', async () => {
  const input = await makePhoto().webp().toBuffer();
  const wide = await sharp({ create: { width: 11000, height: 1, channels: 3, background: 'white' } }).png().toBuffer();
  const cancel = jest.fn();
  const streamed = new ReadableStream({ start(controller) { controller.enqueue(new Uint8Array(1024)); }, cancel });
  const errors = [
    new Response(null, { status: 302, headers: { Location: 'https://example.com' } }),
    response(input, 'text/html'), response(input, 'image/jpeg'), response(Buffer.from('<svg></svg>')),
    response(input.subarray(0, 15)), response(wide, 'image/png'),
    new Response('body', { headers: { 'Content-Type': 'image/png', 'Content-Length': '10485761' } }),
    new Response(streamed, { headers: { 'Content-Type': 'image/webp', 'Content-Length': '128' } }),
  ];
  for (const bad of errors) {
    request.mockResolvedValueOnce(bad);
    await expect(downloadAffiliatePhoto(photo)).rejects.toMatchObject({ status: 502 });
  }
  expect(cancel).toHaveBeenCalled();
  request.mockRejectedValueOnce(new Error('Private upstream details'));
  await expect(downloadAffiliatePhoto(photo)).rejects.toMatchObject({ status: 502, message: expect.not.stringContaining('Private') });
});

it('limits simultaneous work and frees capacity on errors', async () => {
  const input = await makePhoto().webp().toBuffer();
  request.mockResolvedValueOnce(response(input)).mockResolvedValueOnce(new Response(null, { status: 404 }));
  const pending = Promise.allSettled([downloadAffiliatePhoto(photo), downloadAffiliatePhoto(photo)]);
  await expect(downloadAffiliatePhoto(photo)).rejects.toMatchObject({ status: 429 });
  expect(request).toHaveBeenCalledTimes(2);
  expect(await pending).toMatchObject([{ status: 'fulfilled' }, { status: 'rejected' }]);
  request.mockResolvedValueOnce(response(input));
  await expect(downloadAffiliatePhoto(photo)).resolves.toBeInstanceOf(Buffer);
});
