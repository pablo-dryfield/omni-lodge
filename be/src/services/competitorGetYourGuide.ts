import { DomUtils, parseDocument } from 'htmlparser2';
import { DEFAULT_GYG_WIDGET_PATH, listingUrl } from '../config/competitorReviewConfig.js';
import { validateReviewAggregate, type ReviewAggregate } from './competitorReviewParser.js';
import { readCompetitorWidget } from './competitorWidgetFetch.js';

export function getYourGuideListing(value: string): { activityId: number } {
  const url = new URL(listingUrl(value));
  const activityId = Number(url.pathname.match(/-t(\d+)(?:\/|$)/)?.[1]);
  if (!['getyourguide.com', 'www.getyourguide.com'].includes(url.hostname) || !Number.isSafeInteger(activityId) || activityId <= 0) {
    throw new Error('Use the exact GetYourGuide activity listing URL containing its activity ID.');
  }
  return { activityId };
}

const tuple = (value: unknown, type: number): unknown => {
  if (!Array.isArray(value) || value.length !== 2 || value[0] !== type) throw new Error('GetYourGuide widget metadata format changed; no observation was saved.');
  return value[1];
};
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('GetYourGuide widget activity metadata is unavailable.');
  return value as Record<string, unknown>;
};
const title = (value: unknown) => String(value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function parseGetYourGuideWidget(html: string, value: string, expectedTitle: string): ReviewAggregate {
  const { activityId } = getYourGuideListing(value);
  const document = parseDocument(html);
  const islands = DomUtils.findAll(element => element.name === 'astro-island' && Boolean(element.attribs.props), document.children);
  const found: ReviewAggregate[] = [];
  for (const island of islands) {
    let component: URL;
    try { component = new URL(island.attribs['component-url']); } catch { continue; }
    if (component.protocol !== 'https:' || component.hostname !== 'cdn.getyourguide.com' || !/\/ActivityWidget\.[A-Za-z0-9_-]+\.js$/.test(component.pathname)) continue;
    let props: Record<string, unknown>;
    try { props = record(JSON.parse(island.attribs.props)); } catch { throw new Error('GetYourGuide widget activity metadata is invalid.'); }
    const widget = record(tuple(props.widgetJson, 0));
    const activities = tuple(widget.activities, 1);
    if (!Array.isArray(activities)) throw new Error('GetYourGuide widget activities are unavailable.');
    for (const item of activities) {
      const activity = record(tuple(item, 0));
      if (tuple(activity.tourId, 0) !== activityId) continue;
      const activityUrl = tuple(activity.urlToAdp, 0);
      if (typeof activityUrl !== 'string' || getYourGuideListing(activityUrl).activityId !== activityId
        || title(tuple(activity.title, 0)) !== title(expectedTitle)) {
        throw new Error('GetYourGuide widget activity identity or title does not match the configured listing.');
      }
      const count = tuple(activity.reviewCount, 0), rating = tuple(activity.stars, 0);
      if (typeof count !== 'number' || typeof rating !== 'number' || (count > 0 && rating < 1)) throw new Error('GetYourGuide widget did not return an exact overall review count and rating.');
      found.push(validateReviewAggregate({ reviewCount: count, rating, ratingMax: 5 }));
    }
  }
  const unique = new Map(found.map(aggregate => [JSON.stringify(aggregate), aggregate]));
  if (unique.size !== 1) throw new Error('GetYourGuide widget totals are missing or conflicting; no observation was saved.');
  return [...unique.values()][0];
}

export async function fetchGetYourGuideAggregate(value: string, expectedTitle: string, timeoutMs: number, path = DEFAULT_GYG_WIDGET_PATH): Promise<ReviewAggregate> {
  const { activityId } = getYourGuideListing(value);
  if (!/^\/default\/[A-Za-z0-9_-]+\.frame$/.test(path) || path.length > 160) throw new Error('Configure a valid GetYourGuide widget path in Control Panel.');
  const url = new URL(path, 'https://widget.getyourguide.com');
  for (const [key, setting] of Object.entries({ tour_ids: String(activityId), locale_code: 'en-US', number_of_items: '1' })) url.searchParams.set(key, setting);
  return parseGetYourGuideWidget(await readCompetitorWidget(url, timeoutMs, 'GetYourGuide'), value, expectedTitle);
}
