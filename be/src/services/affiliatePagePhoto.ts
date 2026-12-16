import { Parser } from 'htmlparser2';
import { isAffiliatePhotoUrl } from './affiliatePhotoDownload.js';

const food = 'https://foodtourkrakow.com';
const origins = ['https://krawlthroughkrakow.com', food];
const reserved = /\/(?:store2?|api|staging|admin|wp-[^/]+|private|internal|login|logout|sign-?in|register|account|my-account|cart|checkout|book|bookings?|payments?|confirmation|success)(?:\/|$)/i;
const maxBytes = 1024 * 1024;
const cache = new Map<string, { expires: number; photo: Promise<string | null> }>();

function mediaUrl(src: string, origin: string): string | null {
  // Next.js serves optimized variants. Return the original public image only.
  if (origin === food && src.startsWith('/_next/image?')) {
    src = new URL(src, food).searchParams.get('url') ?? '';
  }
  const url = src.startsWith('/') ? origin + src : src;
  if (!isAffiliatePhotoUrl(url) || /(?:logo|favicon|placeholder|default[-_]image|pierogi-1-transparent)/i.test(url)) return null;
  return url;
}

function featuredPhoto(html: string, origin: string): string | null {
  let social: string | null = null;
  let hero: string | null = null;
  let twitter: string | null = null;
  const parser = new Parser({
    onopentag(name, attrs) {
      if (name === 'meta' && attrs.content) {
        const key = (attrs.property || attrs.name || '').toLowerCase();
        if (/^og:image(?::url|:secure_url)?$/.test(key)) social ??= mediaUrl(attrs.content, origin);
        if (/^twitter:image(?::src)?$/.test(key)) twitter ??= mediaUrl(attrs.content, origin);
      }
      if (name !== 'img' || !attrs.src || hero || /logo|avatar|icon/i.test(attrs.class ?? '')) return;
      // KTK marks its large hero images high priority, but also prioritizes
      // small archive thumbnails. Food Tour uses a non-lazy Next.js cover.
      if (/\b(?:hero|wp-post-image|featured-image)\b/i.test(attrs.class ?? '') ||
          (attrs.fetchpriority === 'high' && Number(attrs.width) >= 600) ||
          (origin === food && attrs.loading !== 'lazy' && /\bobject-cover\b/.test(attrs.class ?? ''))) {
        hero = mediaUrl(attrs.src, origin);
      }
    },
  });
  parser.end(html);
  return social ?? hero ?? twitter;
}

async function loadPhoto(url: string, origin: string): Promise<string | null> {
  const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3000) });
  if (!response.ok || response.redirected || !response.body ||
      !/^text\/html(?:;|$)/i.test(response.headers.get('content-type') ?? '') ||
      Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    return null;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return featuredPhoto(Buffer.concat(chunks).toString('utf8'), origin);
}

// The caller checks catalogue membership. Validate the literal URL here too,
// before URL parsing can normalize credentials, ports, escapes or dot segments.
export async function getAffiliatePagePhoto(pageUrl: string): Promise<string | null> {
  if (typeof pageUrl !== 'string' || pageUrl.length > 2048) return null;
  const origin = origins.find(site => pageUrl.startsWith(site + '/'));
  if (!origin) return null;
  const path = pageUrl.slice(origin.length);
  if (!/^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?$/i.test(path) || reserved.test(path)) return null;

  const existing = cache.get(pageUrl);
  if (existing && existing.expires > Date.now()) return existing.photo;
  cache.delete(pageUrl);
  if (cache.size >= 128) cache.delete(cache.keys().next().value!);
  const entry = { expires: Infinity, photo: loadPhoto(pageUrl, origin).catch(() => null) };
  cache.set(pageUrl, entry);
  const photo = await entry.photo;
  entry.expires = Date.now() + (photo ? 3_600_000 : 60_000);
  return photo;
}
