import type { ConfigDefinition } from './appConfigRegistry.js';

export const COMPETITOR_CONFIG_KEY = 'COMPETITOR_REVIEW_TRACKING';
export const COMPETITOR_SITES_KEY = 'COMPETITOR_REVIEW_PLATFORM_SITES';
export const COMPETITOR_TRIPADVISOR_WIDGET_PATH_KEY = 'COMPETITOR_REVIEW_TRIPADVISOR_WIDGET_PATH';
export const DEFAULT_TRIPADVISOR_WIDGET_PATH = '/WidgetEmbed-cdsratingsonlywide';
export const COMPETITOR_GYG_WIDGET_PATH_KEY = 'COMPETITOR_REVIEW_GYG_WIDGET_PATH';
export const DEFAULT_GYG_WIDGET_PATH = '/default/activities.frame';
export const DEFAULT_COMPETITOR_PLATFORM_SITES: Record<string,string> = { google:'https://www.google.com/', tripadvisor:'https://www.tripadvisor.com/', 'reviews-from-getyourguide':'https://www.getyourguide.com/', getyourguide:'https://www.getyourguide.com/', freetour:'https://www.freetour.com/', airbnb:'https://www.airbnb.com/', civitatis:'https://www.civitatis.com/' };
export type CompetitorListing = { platformId: number; url: string; label: string; method: 'public-page' | 'google-maps' | 'manual'; enabled: boolean };
export type TrackedCompetitor = { id: string; name: string; isOwn: boolean; enabled: boolean; listings: CompetitorListing[] };
export type CompetitorTrackingConfig = { enabled: boolean; hour: number; checksPerDay: number; competitors: TrackedCompetitor[] };
export const DEFAULT_COMPETITOR_TRACKING: CompetitorTrackingConfig = {
  enabled: true, hour: 8, checksPerDay: 1,
  competitors: [
    { id: 'krawl-through-krakow', name: 'Krawl Through Krakow', isOwn: true, enabled: true, listings: [] },
    { id: 'party-animals-crawl', name: 'Animals Crawl', isOwn: false, enabled: true, listings: [] },
    { id: 'krakow-crawl', name: 'Krakow Crawl', isOwn: false, enabled: true, listings: [] },
    { id: 'city-pub-crawl', name: 'City Pub Crawl', isOwn: false, enabled: true, listings: [] },
  ],
};
/** Business priority, independent of directory IDs and alphabetical ordering. */
export function competitorPlatformPriority(platform:{slug:string;sourceKey?:string|null;name:string}):number {
  const key=(platform.sourceKey||platform.slug).toLowerCase().replace(/[^a-z0-9]/g,'');
  if(key==='google'||key==='googlemaps')return 0;
  if(key==='tripadvisor')return 1;
  if(key==='getyourguide'||key==='reviewsfromgetyourguide')return 2;
  if(key==='airbnb')return 3;
  return 4;
}
const object = (v: unknown): Record<string, unknown> => {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('Expected a configuration object.');
  return v as Record<string, unknown>;
};
export function competitorListingIdentity(value:unknown):string {
  try {
    const url=new URL(String(value)),host=url.hostname.replace(/^www\./,'').toLowerCase();
    if(['google.com','maps.google.com'].includes(host)){
      const cid=url.searchParams.get('cid'),placeId=url.searchParams.get('query_place_id')??url.searchParams.get('place_id');
      if(cid&&/^\d+$/.test(cid))return `google.com:cid:${cid}`;
      if(placeId)return `google.com:place:${placeId}`;
    }
    if(host==='tripadvisor.com') {const id=url.pathname.match(/-d(\d+)(?:-|$)/i)?.[1];if(id)return `${host}:${id}`;}
    if(host==='getyourguide.com') {const id=url.pathname.match(/-t(\d+)(?:[/-]|$)/i)?.[1];if(id)return `${host}:${id}`;}
    url.hash='';url.searchParams.sort();
    return host+url.pathname.replace(/\/$/,'')+url.search;
  }catch{return '';}
}
export function listingUrl(value: unknown): string {
  if (typeof value !== 'string' || value.length > 1800) throw new Error('Enter a public HTTPS listing URL.');
  const url = new URL(value);
  if (url.protocol !== 'https:' || url.username || url.password || url.hash || (url.port && url.port !== '443') || !url.hostname.includes('.')) throw new Error('Use an HTTPS listing URL without credentials, fragments or custom ports.');
  if ([...url.searchParams.keys()].some(k => /token|secret|api.?key|authorization|cookie|password/i.test(k))) throw new Error('Listing URLs must not contain credentials or access tokens.');
  for (const key of [...url.searchParams.keys()]) if (/^utm_|^(gclid|fbclid|ranking_uuid)$/i.test(key)) url.searchParams.delete(key);
  url.searchParams.sort();
  return url.toString();
}
/** Localized Civitatis listings remain independent sources, never summed together. */
export function competitorListingLanguage(value: string): string | null {
  try {
    const url = new URL(value);
    if (!['civitatis.com', 'www.civitatis.com'].includes(url.hostname)) return null;
    const locale = url.pathname.split('/')[1];
    return ({ en:'en', es:'es', ar:'es', mx:'es', fr:'fr', it:'it', pt:'pt', br:'pt' } as Record<string,string>)[locale] ?? null;
  } catch { return null; }
}
export function parseCompetitorTracking(value: unknown): CompetitorTrackingConfig {
  const input = object(typeof value === 'string' ? JSON.parse(value) : value);
  if (typeof input.enabled !== 'boolean' || !Number.isInteger(input.hour) || Number(input.hour) < 0 || Number(input.hour) > 23) throw new Error('Set enabled and a daily check hour from 0 to 23.');
  if (!Number.isInteger(input.checksPerDay) || Number(input.checksPerDay) < 1 || Number(input.checksPerDay) > 24) throw new Error('Choose between 1 and 24 checks per day.');
  if (!Array.isArray(input.competitors) || input.competitors.length > 20) throw new Error('Configure up to 20 competitors.');
  const ids = new Set<string>(); const urls = new Set<string>(); let total = 0; let own = 0;
  const competitors = input.competitors.map(value => {
    const c = object(value);
    if (typeof c.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(c.id) || ids.has(c.id)) throw new Error('Competitor IDs must be unique lowercase slugs.');
    ids.add(c.id);
    if (typeof c.name !== 'string' || !c.name.trim() || c.name.length > 120 || typeof c.enabled !== 'boolean' || typeof c.isOwn !== 'boolean') throw new Error('Each competitor needs a name, enabled flag and own-business flag.');
    if (c.isOwn) own++;
    if (!Array.isArray(c.listings) || c.listings.length > 20) throw new Error('Configure up to 20 platform listings per competitor.');
    const platforms = new Set<string>();
    const listings = c.listings.map(value => {
      const l = object(value); total++;
      const language = competitorListingLanguage(String(l.url));
      if (typeof l.url === 'string' && /^https:\/\/(?:www\.)?civitatis\.com\//i.test(l.url) && !language) throw new Error('Use a Civitatis listing in English, Spanish, French, Italian or Portuguese.');
      const platformScope = `${l.platformId}:${language ?? ''}`;
      if (!Number.isSafeInteger(l.platformId) || Number(l.platformId) < 1 || platforms.has(platformScope)) throw new Error('Choose each platform only once per competitor and Civitatis language.');
      platforms.add(platformScope);
      if (!['public-page', 'google-maps', 'manual'].includes(String(l.method)) || typeof l.enabled !== 'boolean' || typeof l.label !== 'string' || !l.label.trim() || l.label.length > 200) throw new Error('Each listing needs its exact title, method and enabled flag.');
      const url = listingUrl(l.url), identity = `${l.platformId}:${competitorListingIdentity(url)}`;
      if (urls.has(identity)) throw new Error('The same listing cannot be assigned to two competitors.');
      urls.add(identity);
      return { platformId: Number(l.platformId), url, label: l.label.trim(), method: l.method as CompetitorListing['method'], enabled: l.enabled };
    });
    return { id: c.id, name: c.name.trim(), isOwn: c.isOwn, enabled: c.enabled, listings };
  });
  if (own > 1 || total > 100) throw new Error('Use at most one own business and 100 listings.');
  return { enabled: input.enabled, hour: Number(input.hour), checksPerDay: Number(input.checksPerDay), competitors };
}
export function parseCompetitorPlatformSites(value:unknown):Record<string,string>{
  const input=object(typeof value==='string'?JSON.parse(value):value);
  if(Object.keys(input).length>100)throw new Error('Configure at most 100 platform websites.');
  return Object.fromEntries(Object.entries(input).map(([key,url])=>{
    if(!/^[a-z0-9-]{1,160}$/.test(key))throw new Error('Platform website keys must be platform slugs.');
    return [key,listingUrl(url)];
  }));
}
export const competitorReviewConfigDefinitions: ConfigDefinition[] = [
  { key: COMPETITOR_GYG_WIDGET_PATH_KEY, label: 'GetYourGuide activity widget path', category: 'Competitors', valueType: 'string', defaultValue: DEFAULT_GYG_WIDGET_PATH, validation: { required: true, pattern: '^/default/[A-Za-z0-9_-]+\\.frame$', maxLength: 160, patternDescription: 'a GetYourGuide /default/*.frame path without a host, query or fragment' }, impact: 'medium', description: 'Public GetYourGuide activity widget used only by Competitors for exact activity-level review count and rating. Host is fixed to widget.getyourguide.com; activity ID and title come from each verified listing. Reads server-rendered summary metadata without executing scripts, tracking visitors or importing individual reviews. No supplier API credentials or affiliate ID are sent. Changes refresh on the next check and require compatible widget markup.' },
  { key: COMPETITOR_TRIPADVISOR_WIDGET_PATH_KEY, label: 'Tripadvisor overall rating widget path', category: 'Competitors', valueType: 'string', defaultValue: DEFAULT_TRIPADVISOR_WIDGET_PATH, validation: { required: true, pattern: '^/WidgetEmbed-[A-Za-z0-9_-]+$', maxLength: 160, patternDescription: 'a Tripadvisor /WidgetEmbed- path without a host, query or fragment' }, impact: 'medium', description: 'Public Tripadvisor ratings widget used only by Competitors for paired overall review counts and ratings. The host is fixed to Tripadvisor; the exact listing ID comes from each configured listing URL. English widget output is parsed without executing JavaScript. Changes refresh on the next check and require compatible widget markup. Does not change the Reviews archive scraper or its language filter.' },
  { key: COMPETITOR_CONFIG_KEY, label: 'Competitor review tracking', category: 'Competitors', valueType: 'json', defaultValue: JSON.stringify(DEFAULT_COMPETITOR_TRACKING), validation: { required: true, format: 'competitor-review-tracking' }, impact: 'medium', description: 'Competitors and exact platform listings, 1–24 checks per day spaced evenly from the configured anchor hour in the scheduling timezone, and public-page, Google Maps (SerpApi) or manual collection. Editable as a form on Competitors. Changes apply on the next one-minute tick; missed slots are not backfilled. URL changes start a new history; no individual review text is collected.' },
  { key: 'COMPETITOR_REVIEW_TIMEOUT_MS', label: 'Competitor listing request timeout (ms)', category: 'Competitors', valueType: 'number', defaultValue: 12000, validation: { required: true, integer: true, min: 1000, max: 20000 }, impact: 'low', description: 'Read-only listing and robots requests. Failed checks preserve earlier observations and never record zero. Applies on the next check.' },
  { key: 'COMPETITOR_REVIEW_GOOGLE_TIMEOUT_MS', label: 'Google competitor totals request timeout (ms)', category: 'Competitors', valueType: 'number', defaultValue: 45000, validation: {required:true,integer:true,min:5000,max:60000}, impact:'low', description:'Timeout for Google Maps totals through the existing SerpApi integration. Uses SERPAPI_API_KEY from Control Panel and shares its search quota with SEO analysis. One provider search per configured Google listing and check; no automatic purchase of credits. Applies on the next check.' },
  { key: COMPETITOR_SITES_KEY, label: 'Competitor review platform websites', category: 'Competitors', valueType: 'json', defaultValue: JSON.stringify(DEFAULT_COMPETITOR_PLATFORM_SITES), validation: { required:true,format:'competitor-platform-sites' }, impact:'medium',description:'Public HTTPS website per review-platform slug. A platform website set in Review Platforms takes precedence. Automatic listing requests and redirects are restricted to the resulting host and its subdomains, with public DNS validation. Add new configured platforms here when needed. Changes apply on the next check.' },
];
