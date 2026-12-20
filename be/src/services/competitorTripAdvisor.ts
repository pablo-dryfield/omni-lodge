import { DomUtils, parseDocument } from 'htmlparser2';
import { DEFAULT_TRIPADVISOR_WIDGET_PATH, listingUrl } from '../config/competitorReviewConfig.js';
import { validateReviewAggregate, type ReviewAggregate } from './competitorReviewParser.js';
import { readCompetitorWidget } from './competitorWidgetFetch.js';

export function tripAdvisorListing(value: string): { locationId: number; referer: string } {
  const url = new URL(listingUrl(value));
  const id = url.pathname.match(/^\/Attraction_Review-(?:g\d+-)?d(\d+)-Reviews(?:-|\.)/)?.[1];
  const locationId = Number(id);
  if (!['tripadvisor.com', 'www.tripadvisor.com'].includes(url.hostname)
    || !Number.isSafeInteger(locationId) || locationId <= 0) {
    throw new Error('Use the exact Tripadvisor attraction listing URL containing its location ID.');
  }
  url.hostname = 'www.tripadvisor.com';
  return { locationId, referer: url.toString() };
}

/** Decode literal markup from the published widget. Never evaluate provider JavaScript. */
function widgetMarkup(script: string): string[] {
  const result: string[] = [];
  for (const match of script.matchAll(/\b(?:holderElement\.innerHTML|var\s+widgetHtml)\s*=\s*/g)) {
    let index = match.index! + match[0].length, html = '';
    const whitespace = () => { while (index < script.length && /\s/.test(script[index])) index++; };
    for (;;) {
      whitespace();
      const quote = script[index++];
      if (quote !== "'" && quote !== '"') throw new Error('Tripadvisor widget markup is not a supported string literal.');
      let closed = false;
      while (index < script.length) {
        const char = script[index++];
        if (char === quote) { closed = true; break; }
        if (char !== '\\') { html += char; continue; }
        const escape = script[index++];
        const simple: Record<string, string> = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', "'": "'", '"': '"', '\\': '\\', '/': '/' };
        if (Object.hasOwn(simple, escape)) html += simple[escape];
        else if (escape === 'u' || escape === 'x') {
          const length = escape === 'u' ? 4 : 2, hex = script.slice(index, index + length);
          if (!new RegExp(`^[a-f0-9]{${length}}$`, 'i').test(hex)) throw new Error('Tripadvisor widget contains an invalid text escape.');
          html += String.fromCharCode(parseInt(hex, 16)); index += length;
        } else throw new Error('Tripadvisor widget contains an unsupported text escape.');
        if (html.length > 512000) throw new Error('Tripadvisor widget markup exceeded the parsing limit.');
      }
      if (!closed || html.length > 512000) throw new Error('Tripadvisor widget markup is incomplete or too large.');
      whitespace();
      if (script[index] === '+') { index++; continue; }
      if (script[index] !== ';') throw new Error('Tripadvisor widget markup is dynamic or incomplete.');
      result.push(html); break;
    }
  }
  if (!result.length) throw new Error('No supported Tripadvisor rating widget markup was found.');
  return result;
}

const normalizedTitle = (value: string) => value.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const hasClass = (value: string | undefined, name: string) => (value ?? '').split(/\s+/).includes(name);

export function parseTripAdvisorWidget(script: string, value: string, expectedTitle: string): ReviewAggregate {
  const { locationId } = tripAdvisorListing(value);
  const aggregates: ReviewAggregate[] = [];
  for (const html of widgetMarkup(script)) {
    const document = parseDocument(html);
    const roots = DomUtils.findAll(element => /^CDSRATINGWIDGET\d+$/.test(element.attribs.id ?? ''), document.children);
    for (const root of roots) {
      const anchors = DomUtils.findAll(element => element.name === 'a' && /-d\d+-Reviews/.test(element.attribs.href ?? ''), [root]);
      if (!anchors.length || anchors.some(anchor => {
        try {
          const url = new URL(anchor.attribs.href);
          return !['http:', 'https:'].includes(url.protocol) || !['tripadvisor.com', 'www.tripadvisor.com'].includes(url.hostname)
            || Number(url.pathname.match(/-d(\d+)-Reviews/)?.[1]) !== locationId
            || normalizedTitle(DomUtils.textContent(anchor)) !== normalizedTitle(expectedTitle);
        } catch { return true; }
      })) throw new Error('Tripadvisor widget listing identity or title does not match the configured listing.');
      const blocks = DomUtils.findAll(element => hasClass(element.attribs.class, 'cdsRating'), [root]);
      for (const block of blocks) {
        const count = DomUtils.textContent(block).trim().match(/^((?:[1-9]\d{0,2}(?:,\d{3})+|0|[1-9]\d*))\s+reviews?$/i)?.[1];
        const ratings = DomUtils.findAll(element => hasClass(element.attribs.class, 'ui_bubble_rating'), [block])
          .map(element => element.attribs.class.match(/(?:^|\s)bubble_(\d{1,2})(?:\s|$)/)?.[1]);
        if (!count || ratings.length !== 1 || ratings[0] === undefined || (Number(count.replace(/,/g, '')) > 0 && Number(ratings[0]) < 10)) throw new Error('Tripadvisor widget did not return one exact overall count and rating.');
        aggregates.push(validateReviewAggregate({ reviewCount: Number(count.replace(/,/g, '')), rating: Number(ratings[0]) / 10, ratingMax: 5 }));
      }
    }
  }
  const unique = new Map(aggregates.map(aggregate => [JSON.stringify(aggregate), aggregate]));
  if (unique.size !== 1) throw new Error('Tripadvisor widget totals are missing or conflicting; no observation was saved.');
  return [...unique.values()][0];
}

export async function fetchTripAdvisorAggregate(value: string, expectedTitle: string, timeoutMs: number, path = DEFAULT_TRIPADVISOR_WIDGET_PATH): Promise<ReviewAggregate> {
  const { locationId } = tripAdvisorListing(value);
  if (!/^\/WidgetEmbed-[A-Za-z0-9_-]+$/.test(path) || path.length > 160) throw new Error('Configure a valid Tripadvisor widget path in Control Panel.');
  const url = new URL(path, 'https://www.tripadvisor.com/');
  for (const [key, setting] of Object.entries({ locationId: String(locationId), display_version: '2', uniq: '1', lang: 'en_US' })) url.searchParams.set(key, setting);
  const script = await readCompetitorWidget(url, timeoutMs, 'Tripadvisor');
  return parseTripAdvisorWidget(script, value, expectedTitle);
}
