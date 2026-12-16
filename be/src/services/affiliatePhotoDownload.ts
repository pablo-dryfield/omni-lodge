import HttpError from '../errors/HttpError.js';

// Fixed network boundaries, separate from the configurable gallery selections.
// Only canonical static image paths are eligible, never arbitrary page URLs.
const productImages = 'https://media.krawlthroughkrakow.com/products/';
const pageImages = [
  'https://krawlthroughkrakow.com/wp-content/mu-plugins/ktk-code-pages-assets/media/',
  'https://krawlthroughkrakow.com/wp-content/mu-plugins/ktk-homepage-assets/',
  'https://foodtourkrakow.com/home/',
];

export function isAffiliatePhotoUrl(url: string): boolean {
  if (typeof url !== 'string' || url.length > 2048) return false;
  const prefix = [productImages, ...pageImages].find(root => url.startsWith(root));
  if (!prefix) return false;
  const path = url.slice(prefix.length);
  if (prefix === productImages && !/^[1-9]\d*\/[^/]+$/.test(path)) return false;
  return /^(?:[\w-]+\/)*[\w-]+(?:\.[\w-]+)*\.(?:jpg|jpeg|png|webp|avif)$/i.test(path);
}

const maxBytes = 10 * 1024 * 1024;
const maxPixels = 20_000_000;
const maxConcurrent = 2;
let active = 0;

const signatures = new Map<string, (bytes: Buffer) => boolean>([
  ['image/jpeg', b => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff],
  ['image/png', b => b.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))],
  ['image/webp', b => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP'],
  ['image/avif', b => b.toString('latin1', 4, 12) === 'ftypavif'],
]);

async function readPhoto(url: string) {
  const response = await fetch(url, {
    redirect: 'error', signal: AbortSignal.timeout(8_000), headers: { 'Accept-Encoding': 'identity' },
  });
  const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() ?? '';
  const matches = signatures.get(mime);
  const declared = response.headers.get('content-length');
  const limit = Number(declared ?? maxBytes);
  if (response.status !== 200 || response.redirected || !response.body || !matches ||
      !Number.isSafeInteger(limit) || limit < 1 || limit > maxBytes) {
    await response.body?.cancel();
    throw new Error('Unsupported photo response');
  }
  // Limit streamed bytes too, even if the server advertises no size or a smaller size.
  const buffer = Buffer.alloc(limit);
  const reader = response.body.getReader();
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (length + value.byteLength > limit) {
        await reader.cancel();
        throw new Error('Photo exceeds byte limit');
      }
      buffer.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = buffer.subarray(0, length);
  if ((declared !== null && length !== limit) || !matches(bytes)) throw new Error('Invalid photo bytes');
  return { bytes, mime };
}

// The caller must first check the photo belongs to the viewer's authorized gallery.
export async function downloadAffiliatePhoto(url: string): Promise<Buffer> {
  if (!isAffiliatePhotoUrl(url)) throw new HttpError(400, 'Choose a photo from this gallery.');
  if (active >= maxConcurrent) throw new HttpError(429, 'Photo downloads are busy. Try again in a moment.');
  active++;
  try {
    const { bytes, mime } = await readPhoto(url);
    const { default: sharp } = await import('sharp');
    const image = sharp(bytes, { failOn: 'warning', limitInputPixels: maxPixels }).timeout({ seconds: 8 });
    const meta = await image.metadata();
    if (meta.mediaType !== mime || (meta.pages ?? 1) !== 1 || meta.width > 10_000 || meta.height > 10_000) {
      throw new Error('Unsupported image dimensions or format');
    }
    // Apply EXIF orientation before discarding metadata and flatten transparency on white.
    const jpeg = await image.rotate().resize({ width: 4096, height: 4096, fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' }).jpeg({ quality: 92 }).toBuffer();
    if (jpeg.length > maxBytes) throw new Error('Converted photo exceeds byte limit');
    return jpeg;
  } catch {
    throw new HttpError(502, 'This photo could not be downloaded. Try again or choose another photo.');
  } finally {
    active--;
  }
}
