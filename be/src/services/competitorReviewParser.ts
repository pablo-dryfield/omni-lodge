import {competitorListingIdentity as identity} from '../config/competitorReviewConfig.js';
export type ReviewAggregate = { reviewCount: number; rating: number | null; ratingMax: number };
const numeric = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v !== 'string' || !/^\d+(?:\.\d+)?$/.test(v.trim())) return null;
  return Number(v);
};
export function validateReviewAggregate(value: Record<string, unknown>): ReviewAggregate {
  const reviewCount = numeric(value.reviewCount ?? value.ratingCount);
  const rating = numeric(value.ratingValue ?? value.rating);
  const ratingMax = numeric(value.bestRating ?? value.ratingMax ?? 5);
  if (reviewCount === null || !Number.isSafeInteger(reviewCount) || reviewCount < 0 || reviewCount > 2147483647) throw new Error('The exact review count is unavailable. Rounded values are not stored.');
  if (ratingMax === null || ratingMax < 1 || ratingMax > 100 || (reviewCount > 0 && rating === null) || (rating !== null && (rating < 0 || rating > ratingMax))) throw new Error('The rating or its scale is unavailable or invalid.');
  return { reviewCount, rating: reviewCount === 0 ? null : rating, ratingMax };
}
/** Only explicit aggregateRating metadata on the listing entity, never individual reviews. */
export function parseListingAggregate(html: string, url: string, expectedTitle: string): ReviewAggregate {
  const candidates: Array<{ aggregate: ReviewAggregate; matchesUrl: boolean; matchesTitle: boolean; hasUrl: boolean }> = [];
  let nodes = 0;
  const normalizeTitle = (value: unknown) => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const title = normalizeTitle(expectedTitle);
  function walk(value: unknown, depth = 0): void {
    if (++nodes > 10000 || depth > 24 || !value || typeof value !== 'object') return;
    if (Array.isArray(value)) { value.forEach(v => walk(v, depth + 1)); return; }
    const r = value as Record<string, unknown>;
    const types = ([] as unknown[]).concat(r['@type'] ?? []);
    if (types.some(t => ['Review', 'ItemList', 'BreadcrumbList'].includes(String(t)))) return;
    if (r.aggregateRating && typeof r.aggregateRating === 'object' && !Array.isArray(r.aggregateRating)) {
      try {
        const urls=[r.url,r['@id']].map(x=>identity(x)).filter(Boolean);
        candidates.push({ aggregate: validateReviewAggregate(r.aggregateRating as Record<string, unknown>), matchesUrl: urls.includes(identity(url)), hasUrl:urls.length>0, matchesTitle: normalizeTitle(r.name) === title });
      } catch { /* Invalid metadata cannot become a successful snapshot. */ }
    }
    for (const [k,v] of Object.entries(r)) if (!['review', 'reviews', 'aggregateRating', 'itemListElement', 'relatedLink', 'isRelatedTo'].includes(k)) walk(v, depth + 1);
  }
  for (const script of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (!/\btype\s*=\s*["']application\/ld\+json["']/i.test(script[1])) continue;
    try { walk(JSON.parse(script[2])); } catch { /* Unrelated malformed scripts are ignored. */ }
  }
  const byUrl = candidates.filter(c => c.matchesUrl);
  if (byUrl.length && !byUrl.some(c => c.matchesTitle)) throw new Error('The listing title does not match the configured title. Verify the company and exact public listing title before collecting totals.');
  const identified = byUrl.length ? byUrl.filter(c => c.matchesTitle) : candidates.filter(c => c.matchesTitle&&!c.hasUrl);
  // Do not select a recommendation when the requested listing cannot be identified.
  if (!identified.length) {
    if(new URL(url).hostname.replace(/^www\./,'')==='freetour.com'&&/\btour-rating__empty\b/.test(html)&&/\bdata-count=["'][1-9]\d*["']/.test(html))throw new Error('The FreeTour page contains conflicting review information: an empty rating and a positive review count. Verify the total and rating manually; no observation was saved.');
    throw new Error('No identifiable listing rating/count was found. This source may need manual observation or a supported data provider.');
  }
  const unique = new Map(identified.map(c => [JSON.stringify(c.aggregate), c.aggregate]));
  if (unique.size !== 1) throw new Error('Conflicting listing totals were found; no observation was saved.');
  return [...unique.values()][0];
}

export function competitorDay(now = new Date(), timeZone = 'Europe/Warsaw'): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}

export function competitorCheckSlot(now: Date, timeZone: string, checksPerDay: number, hour: number): { key: string; times: string[] } {
  if (!Number.isInteger(checksPerDay) || checksPerDay < 1 || checksPerDay > 24 || !Number.isInteger(hour) || hour < 0 || hour > 23) throw new Error('Invalid check schedule.');
  const slots = Array.from({length:checksPerDay},(_,i)=>Math.round((hour*60+i*1440/checksPerDay)%1440)).sort((a,b)=>a-b);
  const parts = new Intl.DateTimeFormat('en-GB',{timeZone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).formatToParts(now);
  const minute=Number(parts.find(p=>p.type==='hour')!.value)*60+Number(parts.find(p=>p.type==='minute')!.value);
  const due=slots.filter(s=>s<=minute).at(-1);
  let day=competitorDay(now,timeZone);
  if(due===undefined){const date=new Date(day+'T12:00:00Z');date.setUTCDate(date.getUTCDate()-1);day=date.toISOString().slice(0,10);}
  const time=(m:number)=>`${String(Math.floor(m/60)).padStart(2,'0')}:${String(m%60).padStart(2,'0')}`;
  return {key:`${day}@${time(due??slots[slots.length-1])}/${checksPerDay}/${hour}`,times:slots.map(time)};
}
