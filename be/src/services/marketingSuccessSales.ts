import dayjs from 'dayjs';
import { QueryTypes, type Sequelize } from 'sequelize';
import { canonicalBookingSql } from './bookings/canonicalBookingScope.js';
import { META_ADS_SOURCE_LABEL, normalizeMarketingSource } from './marketingSource.js';

type Results = {
  originalOrders: number;
  directRevenue: number;
  views: number;
  clicks: number;
  crossSellOrders: number;
  crossSellRevenue: number;
  combinedRevenue: number;
  conversionRate: number | null;
};

type Acquisition = { campaign: string | null; keyword: string | null; adId: string | null };
type Channel = { source: string; currency: string };
export type SuccessSalesRow = Channel & Results & {
  adCost: number | null;
  directRoas: number | null;
  combinedRoas: number | null;
  details: Array<Acquisition & Results>;
};

type Totals = Pick<Results, 'originalOrders' | 'directRevenue' | 'views' | 'clicks' | 'crossSellOrders' | 'crossSellRevenue'>;
type SalesRecord = Channel & Acquisition & { medium?: string | null; content?: string | null }
  & { [K in keyof Totals]: string | number };
type GoogleCost = { cost: number | null; currency: string | null };

// First aggregate booking lines to one order. A receipt can contain several
// bookings, and a chain of subsequent receipts can share the same root.
const paidBooking = `
  b.platform = 'omnilodge' AND b.payment_status = 'paid'
  AND b.status IN ('confirmed', 'amended', 'completed', 'no_show')
  AND ${canonicalBookingSql('b')}`;

const successSalesSQL = `
  WITH roots AS (
    SELECT o.id, o.currency,
      COALESCE(NULLIF(TRIM(o.attribution->>'utm_source'), ''), MAX(NULLIF(TRIM(b.utm_source), '')), 'Unattributed') AS source,
      CASE WHEN NULLIF(TRIM(o.attribution->>'utm_source'), '') IS NOT NULL
        THEN NULLIF(TRIM(o.attribution->>'utm_medium'), '') ELSE MAX(NULLIF(TRIM(b.utm_medium), '')) END AS medium,
      COALESCE(NULLIF(TRIM(o.attribution->>'utm_content'), ''), MAX(NULLIF(TRIM(b.utm_content), ''))) AS content,
      COALESCE(NULLIF(TRIM(o.attribution->>'utm_campaign'), ''), MAX(NULLIF(TRIM(b.utm_campaign), ''))) AS campaign,
      COALESCE(MAX(NULLIF(TRIM(b.utm_term), '')), CASE WHEN o.attribution->>'utm_term' !~ '[{}]'
        THEN NULLIF(TRIM(o.attribution->>'utm_term'), '') END) AS keyword,
      COALESCE(MAX(NULLIF(TRIM(b.google_ads_ad_id), '')), CASE WHEN o.attribution->>'ad_id' ~ '^[0-9]{1,20}$'
        THEN o.attribution->>'ad_id' END) AS ad_id,
      SUM(b.base_amount) AS direct_revenue
    FROM storefront_orders o
    JOIN bookings b ON b.platform_order_id = o.public_id::text AND b.currency = o.currency
    WHERE o.created_at >= $start AND o.created_at < $endExclusive
      AND o.order_source = 'storefront' AND o.payment_status = 'paid' AND o.status = 'confirmed'
      AND ${paidBooking}
      AND ($products::integer[] IS NULL OR b.product_id = ANY($products::integer[]))
      AND NOT EXISTS (SELECT 1 FROM storefront_success_referrals incoming WHERE incoming.child_order_id = o.id)
    GROUP BY o.id
  ), receipts AS (
    SELECT r.root_order_id, r.parent_order_id, r.first_clicked_at, r.child_order_id, roots.currency
    FROM roots
    JOIN storefront_success_referrals r ON r.root_order_id = roots.id
    JOIN storefront_orders parent ON parent.id = r.parent_order_id
    WHERE r.first_viewed_at IS NOT NULL AND parent.payment_status = 'paid'
      AND parent.status = 'confirmed' AND parent.order_source = 'storefront'
      AND parent.currency = roots.currency
      AND (parent.id = roots.id OR EXISTS (
        SELECT 1 FROM bookings b WHERE b.platform_order_id = parent.public_id::text AND ${paidBooking}
      ))
  ), sales AS (
    SELECT r.child_order_id, SUM(b.base_amount) AS revenue
    FROM receipts r
    JOIN storefront_orders child ON child.id = r.child_order_id AND child.currency = r.currency
    JOIN bookings b ON b.platform_order_id = child.public_id::text AND b.currency = child.currency
    WHERE r.first_clicked_at IS NOT NULL AND child.id <> r.root_order_id AND child.id <> r.parent_order_id
      AND child.payment_status = 'paid' AND child.status = 'confirmed' AND child.order_source = 'storefront'
      AND ${paidBooking}
    GROUP BY r.child_order_id
  ), followups AS (
    SELECT r.root_order_id, COUNT(*) AS views, COUNT(r.first_clicked_at) AS clicks,
      COUNT(s.child_order_id) AS orders, SUM(s.revenue) AS revenue
    FROM receipts r LEFT JOIN sales s ON s.child_order_id = r.child_order_id
    GROUP BY r.root_order_id
  )
  SELECT roots.source, roots.medium, roots.content, roots.currency, roots.campaign, roots.keyword, roots.ad_id AS "adId",
    COUNT(*) AS "originalOrders", SUM(roots.direct_revenue) AS "directRevenue",
    COALESCE(SUM(f.views), 0) AS views, COALESCE(SUM(f.clicks), 0) AS clicks,
    COALESCE(SUM(f.orders), 0) AS "crossSellOrders", COALESCE(SUM(f.revenue), 0) AS "crossSellRevenue"
  FROM roots LEFT JOIN followups f ON f.root_order_id = roots.id
  GROUP BY roots.source, roots.medium, roots.content, roots.currency, roots.campaign, roots.keyword, roots.ad_id
`;

const amount = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
const summarize = (records: Array<Totals | SalesRecord>): Results => {
  const total = (key: keyof Totals) => amount(records.reduce((sum, item) => sum + Number(item[key]), 0));
  const views = total('views');
  const crossSellOrders = total('crossSellOrders');
  const directRevenue = total('directRevenue');
  const crossSellRevenue = total('crossSellRevenue');
  return {
    originalOrders: total('originalOrders'), directRevenue, views, clicks: total('clicks'), crossSellOrders, crossSellRevenue,
    combinedRevenue: amount(directRevenue + crossSellRevenue),
    conversionRate: views ? crossSellOrders / views : null,
  };
};

export function summarizeSuccessSales(records: SalesRecord[], google: GoogleCost): SuccessSalesRow[] {
  const channels = new Map<string, SalesRecord[]>();
  for (const record of records) {
    const source = normalizeMarketingSource(record.source, record.medium)
      ?? (record.source.toLowerCase() === 'success_page' ? 'Unlinked success page' : record.source);
    // Meta ad IDs use utm_content. Never project them into google_ads_ad_id.
    const adId = source === META_ADS_SOURCE_LABEL && record.content && /^\d{1,20}$/.test(record.content)
      ? record.content : record.adId;
    const key = JSON.stringify([source, record.currency]);
    if (!channels.has(key)) channels.set(key, []);
    channels.get(key)!.push({ ...record, source, adId });
  }
  return [...channels.values()].map(group => {
    const source = group[0].source;
    const currency = group[0].currency;
    const totals = summarize(group);
    const adCost = source === 'Google Ads' && currency === google.currency ? google.cost : null;
    // Multiple platforms can serve the same ad. Recombine SQL splits before
    // calculating the acquisition's conversion rate, including non-Meta rows.
    const acquisitions = new Map<string, SalesRecord[]>();
    for (const row of group) {
      const key = JSON.stringify([row.campaign, row.keyword, row.adId]);
      if (!acquisitions.has(key)) acquisitions.set(key, []);
      acquisitions.get(key)!.push(row);
    }
    const details = [...acquisitions.values()].map(rows => ({
      campaign: rows[0].campaign, keyword: rows[0].keyword, adId: rows[0].adId, ...summarize(rows),
    })).sort((a, b) => b.combinedRevenue - a.combinedRevenue
      || (a.campaign ?? '').localeCompare(b.campaign ?? '')
      || (a.keyword ?? '').localeCompare(b.keyword ?? '')
      || (a.adId ?? '').localeCompare(b.adId ?? ''));
    return {
      source, currency, ...totals, adCost, details,
      directRoas: adCost && adCost > 0 ? amount(totals.directRevenue / adCost) : null,
      combinedRoas: adCost && adCost > 0 ? amount(totals.combinedRevenue / adCost) : null,
    };
  }).sort((a, b) => b.originalOrders - a.originalOrders || a.source.localeCompare(b.source));
}

export async function fetchSuccessSales(
  database: Sequelize | undefined, startDate: string, endDate: string, productIds: number[] | undefined, google: GoogleCost,
): Promise<SuccessSalesRow[] | null> {
  if (productIds?.length === 0) return [];
  if (!database) return null;
  const rows = await database.query<SalesRecord>(successSalesSQL, {
    type: QueryTypes.SELECT,
    bind: {
      start: `${startDate}T00:00:00.000Z`,
      endExclusive: `${dayjs(endDate).add(1, 'day').format('YYYY-MM-DD')}T00:00:00.000Z`,
      products: productIds ?? null,
    },
  });
  return summarizeSuccessSales(rows, google);
}
