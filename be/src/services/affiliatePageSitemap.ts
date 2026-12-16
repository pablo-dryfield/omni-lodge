import { Parser } from 'htmlparser2';

// Only these public XML files may be fetched. Never follow URLs supplied by a
// destination setting, a redirect or an entry in the sitemap itself.
const sitemaps = new Map([
  ['https://krawlthroughkrakow.com', 'https://krawlthroughkrakow.com/sitemap-ktk-content.xml'],
  ['https://foodtourkrakow.com', 'https://foodtourkrakow.com/sitemap.xml'],
]);
const maxBytes = 512 * 1024;
const reserved = /\/(?:store2?|api|staging|admin|wp-[^/]+|private|login|account|my-account|cart|checkout|book|bookings?|payments?|confirmation|success)(?:\/|$)/i;
type Entry = { paths: string[]; expires: number; pending?: Promise<string[]> };
const cache = new Map<string, Entry>();

function publicPaths(xml: string, origin: string): string[] {
  const paths = new Set<string>();
  const stack: string[] = [];
  let loc = '';
  let complete = false;
  const parser = new Parser({
    onopentag(name) {
      if (stack.length > 12 || complete) throw new Error('Invalid sitemap');
      stack.push(name);
      if (name === 'loc') loc = '';
    },
    ontext(text) {
      if (stack.at(-1) === 'loc') loc += text;
    },
    onclosetag(name, implied) {
      if (name === 'loc' && stack.join('/') === 'urlset/url/loc') {
        const url = loc.trim();
        const path = url.slice(origin.length);
        // The two sites publish ASCII slugs. Keep their exact trailing slash.
        if (url.startsWith(origin) && url.length <= 2048 &&
            /^\/[a-z0-9_-]+(?:\/[a-z0-9_-]+)*\/?$/i.test(path) && !reserved.test(path)) paths.add(path);
      }
      stack.pop();
      if (!stack.length && name === 'urlset' && !implied) complete = true;
    },
  }, { xmlMode: true });
  parser.end(xml);
  if (!complete || !paths.size) throw new Error('No usable sitemap');
  return [...paths];
}

async function loadPaths(endpoint: string, origin: string) {
  const response = await fetch(endpoint, { redirect: 'error', signal: AbortSignal.timeout(2000) });
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new Error('Sitemap unavailable');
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
        throw new Error('Sitemap too large');
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return publicPaths(Buffer.concat(chunks).toString('utf8'), origin);
}

export async function affiliateSitemapPaths(origin: string): Promise<string[]> {
  const endpoint = sitemaps.get(origin);
  if (!endpoint) return [];
  const entry: Entry = cache.get(origin) ?? { paths: [], expires: 0 };
  if (entry.expires > Date.now()) return [...entry.paths];
  cache.set(origin, entry);
  entry.pending ??= loadPaths(endpoint, origin).then(paths => {
    entry.paths = paths;
    entry.expires = Date.now() + 60 * 60_000;
    return paths;
  }).catch(() => {
    // Keep the last good set, or let callers use their curated defaults.
    entry.expires = Date.now() + 60_000;
    return entry.paths;
  }).finally(() => { entry.pending = undefined; });
  return [...await entry.pending];
}
