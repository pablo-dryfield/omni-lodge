import { excludeMergedBookings } from './bookings/canonicalBookingScope.js';
import axios from 'axios';
import dayjs from 'dayjs';
import { google } from 'googleapis';
import { Op } from 'sequelize';
import Booking from '../models/Booking.js';
import Product from '../models/Product.js';
import ProductType from '../models/ProductType.js';
import { MARKETING_PRODUCT_SCOPE_KEY, parseMarketingProductScopes, selectMarketingCampaigns, type MarketingCampaignScope } from '../config/marketingProductConfig.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { DEFAULT_GOOGLE_ADS_API_VERSION, GOOGLE_ADS_API_VERSION_PATTERN } from '../config/googleAdsConfig.js';
import { isBookingRevenueRecognized } from './bookings/bookingRevenuePolicy.js';
import { fetchSuccessSales, type SuccessSalesRow } from './marketingSuccessSales.js';

type MarketingSource = 'Google Ads' | 'Meta Ads';

type BookingRow = {
  id: number;
  platformBookingId: string;
  platform: string;
  productName: string | null;
  guestName: string;
  experienceDate: string | null;
  experienceStartAt: Date | null;
  sourceReceivedAt: Date | null;
  baseAmount: number;
  currency: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmTerm: string | null;
  utmContent: string | null;
  googleAdsAdId: string | null;
  status: string | null;
  productId: number | null;
  productTypeId: number | null;
  marketingSource: MarketingSource | null;
};

type BreakdownRow = {
  label: string;
  bookingCount: number;
  revenue: number;
  cost: number | null;
  clicks: number | null;
};

type MarketingMetricRow = {
  date: string;
  marketingSource: MarketingSource;
  medium: string | null;
  campaign: string | null;
  bookingCount: number;
  revenue: number;
};

type DailySeriesPoint = {
  date: string;
  bookingCount: number;
  revenue: number;
  cost: number | null;
  clicks: number | null;
  roas: number | null;
};

type TabData = {
  bookingCount: number;
  clickTotal: number | null;
  revenueTotal: number;
  revenueCurrency: string | null;
  sourceBreakdown: BreakdownRow[];
  mediumBreakdown: BreakdownRow[];
  campaignBreakdown: BreakdownRow[];
  dailySeries: DailySeriesPoint[];
  bookings: BookingRow[];
};

type GoogleCostRow = {
  campaign: string;
  medium: string;
  cost: number;
  clicks: number;
};

type GoogleCampaignCostRow = {
  campaign: string;
  cost: number;
  clicks: number;
};

type GoogleAdsPerformanceRow = {
  campaign: string;
  medium: string | null;
  date: string;
  cost: number;
  clicks: number;
  bookingCount: number;
  revenue: number;
};

type GoogleCostResult = {
  currency: string | null;
  rows: GoogleCostRow[];
  campaignRows: GoogleCampaignCostRow[];
  performanceRows: GoogleAdsPerformanceRow[];
  mediumPerformanceRows: GoogleAdsPerformanceRow[];
  dailyRows: Array<{ date: string; cost: number; clicks: number }>;
  error: string | null;
};

type GoogleAdsStreamResult = {
  campaign?: { name?: string | null } | null;
  adGroup?: { name?: string | null } | null;
  segments?: { date?: string | null } | null;
  metrics?: {
    costMicros?: string | number | null;
    clicks?: string | number | null;
    conversions?: string | number | null;
    conversionsValue?: string | number | null;
  } | null;
};

type GoogleAdsStreamChunk = {
  results?: GoogleAdsStreamResult[] | null;
};

type MarketingOverview = {
  startDate: string;
  endDate: string;
  successSales: SuccessSalesRow[] | null;
  overall: TabData & {
    googleAdsCost: number | null;
    googleCostCurrency: string | null;
    costError: string | null;
  };
  googleAds: TabData & {
    googleAdsCost: number | null;
    costCurrency: string | null;
    costError: string | null;
    googleCostRows: GoogleCostRow[];
  };
  metaAds: TabData;
};

const GOOGLE_ADS_SOURCE_LABEL = 'Google Ads';
const META_ADS_SOURCE_LABEL = 'Meta Ads';
const GOOGLE_ADS_BOOKING_DATA_CUTOFF_DATE = '2026-02-28';
const GOOGLE_ADS_NON_REVENUE_CAMPAIGN_PREFIXES = ['smart campaign'];
const GOOGLE_ADS_MEDIUM_LEFTOVER_IGNORE_THRESHOLD = 0.01;
const MARKETING_OVERVIEW_CACHE_TTL_MS = Number(process.env.MARKETING_OVERVIEW_CACHE_TTL_MS ?? 5 * 60_000);
const MARKETING_OVERVIEW_CACHE_MAX_ENTRIES = Number(process.env.MARKETING_OVERVIEW_CACHE_MAX_ENTRIES ?? 64);

type MarketingOverviewCacheEntry = {
  cachedAtMs: number;
  expiresAtMs: number;
  value: MarketingOverview;
};

const marketingOverviewCache = new Map<string, MarketingOverviewCacheEntry>();
const marketingOverviewInFlight = new Map<string, Promise<MarketingOverview>>();
let activeGoogleAdsApiVersion: string | null = null;
export const invalidateMarketingAttributionCache = () => { marketingOverviewCache.clear(); marketingOverviewInFlight.clear(); };

const parseAmount = (value: unknown): number => {
  const numeric = typeof value === 'number' ? value : Number(value ?? 0);
  return Number.isFinite(numeric) ? numeric : 0;
};

const normalizeText = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const buildGuestName = (firstName: string | null, lastName: string | null): string => {
  const parts = [normalizeText(firstName), normalizeText(lastName)].filter(Boolean);
  return parts.join(' ');
};

const normalizeMarketingSource = (value: string | null): MarketingSource | null => {
  const normalized = value?.trim().toLowerCase() ?? '';
  if (!normalized) {
    return null;
  }
  if (normalized === 'google ads') {
    return GOOGLE_ADS_SOURCE_LABEL;
  }
  if (normalized === 'meta ads') {
    return META_ADS_SOURCE_LABEL;
  }
  return null;
};

const shouldIgnoreGoogleAdsConversionValue = (campaign: string | null): boolean => {
  const normalized = campaign?.trim().toLowerCase() ?? '';
  if (!normalized) {
    return false;
  }
  return GOOGLE_ADS_NON_REVENUE_CAMPAIGN_PREFIXES.some((prefix) => normalized.startsWith(prefix));
};

const buildPairKey = (campaign: string | null, medium: string | null): string | null => {
  const normalizedCampaign = normalizeText(campaign);
  const normalizedMedium = normalizeText(medium);
  if (!normalizedCampaign || !normalizedMedium) {
    return null;
  }
  return `${normalizedCampaign}\u0000${normalizedMedium}`;
};

const formatBreakdownLabel = (value: string | null): string => value ?? '(missing)';

const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
const roundMetricCount = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const aggregateCostByLabel = (
  rows: GoogleCostRow[],
  selector: (row: GoogleCostRow) => string | null,
): Map<string, number> => {
  const map = new Map<string, number>();

  rows.forEach((row) => {
    const label = formatBreakdownLabel(selector(row));
    map.set(label, roundMoney((map.get(label) ?? 0) + row.cost));
  });

  return map;
};

const aggregateCampaignCostByLabel = (
  rows: GoogleCampaignCostRow[],
  selector: (row: GoogleCampaignCostRow) => string | null,
): Map<string, number> => {
  const map = new Map<string, number>();

  rows.forEach((row) => {
    const label = formatBreakdownLabel(selector(row));
    map.set(label, roundMoney((map.get(label) ?? 0) + row.cost));
  });

  return map;
};

const aggregateClicksByLabel = <TRow extends { clicks: number }>(
  rows: TRow[],
  selector: (row: TRow) => string | null,
): Map<string, number> => {
  const map = new Map<string, number>();

  rows.forEach((row) => {
    const label = formatBreakdownLabel(selector(row));
    map.set(label, roundMetricCount((map.get(label) ?? 0) + row.clicks));
  });

  return map;
};

const buildDateList = (startDate: string, endDate: string): string[] => {
  const dates: string[] = [];
  let cursor = dayjs(startDate);
  const last = dayjs(endDate);

  while (cursor.isBefore(last, 'day') || cursor.isSame(last, 'day')) {
    dates.push(cursor.format('YYYY-MM-DD'));
    cursor = cursor.add(1, 'day');
  }

  return dates;
};

const buildDailySeries = (
  metricRows: MarketingMetricRow[],
  startDate: string,
  endDate: string,
  costByDate?: Map<string, number>,
  clickByDate?: Map<string, number>,
): DailySeriesPoint[] => {
  const revenueByDate = new Map<string, { bookingCount: number; revenue: number }>();

  metricRows.forEach((metricRow) => {
    const date = normalizeText(metricRow.date);
    if (!date) {
      return;
    }
    const entry = revenueByDate.get(date) ?? { bookingCount: 0, revenue: 0 };
    entry.bookingCount += metricRow.bookingCount;
    entry.revenue += metricRow.revenue;
    revenueByDate.set(date, entry);
  });

  return buildDateList(startDate, endDate).map((date) => {
    const revenueEntry = revenueByDate.get(date) ?? { bookingCount: 0, revenue: 0 };
    const rawCost = costByDate?.get(date);
    const cost = typeof rawCost === 'number' ? roundMoney(rawCost) : null;
    const rawClicks = clickByDate?.get(date);
    const clicks = typeof rawClicks === 'number' ? roundMetricCount(rawClicks) : null;
    const revenue = roundMoney(revenueEntry.revenue);

    return {
      date,
      bookingCount: roundMetricCount(revenueEntry.bookingCount),
      revenue,
      cost,
      clicks,
      roas: typeof cost === 'number' && cost > 0 ? roundMoney(revenue / cost) : null,
    };
  });
};

const buildBreakdown = (
  metricRows: MarketingMetricRow[],
  selector: (metricRow: MarketingMetricRow) => string | null,
  costByLabel?: Map<string, number>,
  clickByLabel?: Map<string, number>,
): BreakdownRow[] => {
  const map = new Map<string, { bookingCount: number; revenue: number; cost: number | null; clicks: number | null }>();

  metricRows.forEach((metricRow) => {
    const label = formatBreakdownLabel(selector(metricRow));
    const entry = map.get(label) ?? { bookingCount: 0, revenue: 0, cost: null, clicks: null };
    entry.bookingCount += metricRow.bookingCount;
    entry.revenue += metricRow.revenue;
    map.set(label, entry);
  });

  costByLabel?.forEach((cost, label) => {
    const entry = map.get(label) ?? { bookingCount: 0, revenue: 0, cost: null, clicks: null };
    entry.cost = roundMoney(cost);
    map.set(label, entry);
  });

  clickByLabel?.forEach((clicks, label) => {
    const entry = map.get(label) ?? { bookingCount: 0, revenue: 0, cost: null, clicks: null };
    entry.clicks = roundMetricCount(clicks);
    map.set(label, entry);
  });

  return Array.from(map.entries())
    .map(([label, entry]) => ({
      label,
      bookingCount: roundMetricCount(entry.bookingCount),
      revenue: roundMoney(entry.revenue),
      cost: entry.cost,
      clicks: entry.clicks,
    }))
    .sort((left, right) => {
      const leftPrimary = left.cost ?? left.revenue;
      const rightPrimary = right.cost ?? right.revenue;
      if (rightPrimary !== leftPrimary) {
        return rightPrimary - leftPrimary;
      }
      if (right.revenue !== left.revenue) {
        return right.revenue - left.revenue;
      }
      return left.label.localeCompare(right.label);
    });
};

const detectRevenueCurrency = (bookings: BookingRow[]): string | null => {
  const currencies = Array.from(
    new Set(bookings.map((booking) => normalizeText(booking.currency)).filter((value): value is string => Boolean(value))),
  );
  return currencies.length === 1 ? currencies[0] : null;
};

const buildMetricRowsFromBookings = (bookings: BookingRow[], options: { excludeHistoricalGoogleAds?: boolean } = {}): MarketingMetricRow[] =>
  bookings
    .map((booking) => {
      const date = booking.sourceReceivedAt ? dayjs(booking.sourceReceivedAt).format('YYYY-MM-DD') : null;
      if (!date || !booking.marketingSource) {
        return null;
      }
      if (
        options.excludeHistoricalGoogleAds &&
        booking.marketingSource === GOOGLE_ADS_SOURCE_LABEL &&
        dayjs(date).isBefore(dayjs(GOOGLE_ADS_BOOKING_DATA_CUTOFF_DATE), 'day')
      ) {
        return null;
      }
      return {
        date,
        marketingSource: booking.marketingSource,
        medium: booking.utmMedium,
        campaign: booking.utmCampaign,
        bookingCount: 1,
        revenue: booking.baseAmount,
      };
    })
    .filter((row): row is MarketingMetricRow => Boolean(row));

const buildHistoricalGoogleMetricRows = (performanceRows: GoogleAdsPerformanceRow[]): MarketingMetricRow[] =>
  performanceRows
    .filter((row) => dayjs(row.date).isBefore(dayjs(GOOGLE_ADS_BOOKING_DATA_CUTOFF_DATE), 'day'))
    .map((row) => ({
      date: row.date,
      marketingSource: GOOGLE_ADS_SOURCE_LABEL,
      medium: row.medium,
      campaign: row.campaign,
      bookingCount: row.bookingCount,
      revenue: row.revenue,
    }));

const buildHistoricalGoogleMediumMetricRows = (
  mediumPerformanceRows: GoogleAdsPerformanceRow[],
  campaignPerformanceRows: GoogleAdsPerformanceRow[],
): MarketingMetricRow[] => {
  const historicalMediumRows = buildHistoricalGoogleMetricRows(mediumPerformanceRows);
  const adGroupTotalsByCampaignDate = new Map<string, { bookingCount: number; revenue: number }>();

  mediumPerformanceRows
    .filter((row) => dayjs(row.date).isBefore(dayjs(GOOGLE_ADS_BOOKING_DATA_CUTOFF_DATE), 'day'))
    .forEach((row) => {
      const key = `${row.campaign}\u0000${row.date}`;
      const current = adGroupTotalsByCampaignDate.get(key) ?? { bookingCount: 0, revenue: 0 };
      current.bookingCount += row.bookingCount;
      current.revenue += row.revenue;
      adGroupTotalsByCampaignDate.set(key, current);
    });

  campaignPerformanceRows
    .filter((row) => dayjs(row.date).isBefore(dayjs(GOOGLE_ADS_BOOKING_DATA_CUTOFF_DATE), 'day'))
    .forEach((row) => {
      const key = `${row.campaign}\u0000${row.date}`;
      const adGroupTotals = adGroupTotalsByCampaignDate.get(key) ?? { bookingCount: 0, revenue: 0 };
      const missingBookingCount = roundMetricCount(row.bookingCount - adGroupTotals.bookingCount);
      const missingRevenue = roundMoney(row.revenue - adGroupTotals.revenue);
      if (Math.abs(missingBookingCount) < 0.005 && Math.abs(missingRevenue) < 0.005) {
        return;
      }
      historicalMediumRows.push({
        date: row.date,
        marketingSource: GOOGLE_ADS_SOURCE_LABEL,
        medium: null,
        campaign: row.campaign,
        bookingCount: missingBookingCount,
        revenue: missingRevenue,
      });
    });

  return historicalMediumRows;
};

const buildMediumCostByLabel = (
  adGroupRows: GoogleCostRow[],
  campaignRows: GoogleCampaignCostRow[],
): Map<string, number> => {
  const byMedium = aggregateCostByLabel(adGroupRows, (row) => row.medium);
  const adGroupCostByCampaign = new Map<string, number>();
  const campaignCostByCampaign = new Map<string, number>();

  adGroupRows.forEach((row) => {
    adGroupCostByCampaign.set(row.campaign, roundMoney((adGroupCostByCampaign.get(row.campaign) ?? 0) + row.cost));
  });

  campaignRows.forEach((row) => {
    campaignCostByCampaign.set(row.campaign, roundMoney((campaignCostByCampaign.get(row.campaign) ?? 0) + row.cost));
  });

  campaignCostByCampaign.forEach((campaignCost, campaign) => {
    const adGroupCost = adGroupCostByCampaign.get(campaign) ?? 0;
    const missingCost = roundMoney(campaignCost - adGroupCost);
    if (Math.abs(missingCost) <= GOOGLE_ADS_MEDIUM_LEFTOVER_IGNORE_THRESHOLD) {
      return;
    }
    byMedium.set(formatBreakdownLabel(null), roundMoney((byMedium.get(formatBreakdownLabel(null)) ?? 0) + missingCost));
  });

  return byMedium;
};

const buildTabData = (
  bookings: BookingRow[],
  totalMetricRows: MarketingMetricRow[],
  startDate: string,
  endDate: string,
  options: {
    sourceCostByLabel?: Map<string, number>;
    sourceClickByLabel?: Map<string, number>;
    mediumCostByLabel?: Map<string, number>;
    mediumClickByLabel?: Map<string, number>;
    campaignCostByLabel?: Map<string, number>;
    campaignClickByLabel?: Map<string, number>;
    dailyCostByDate?: Map<string, number>;
    dailyClickByDate?: Map<string, number>;
    revenueCurrencyFallback?: string | null;
    mediumMetricRows?: MarketingMetricRow[];
    clickTotal?: number | null;
  } = {},
): TabData => {
  const mediumMetricRows = options.mediumMetricRows ?? totalMetricRows;
  const bookingCount = roundMetricCount(totalMetricRows.reduce((sum, metricRow) => sum + metricRow.bookingCount, 0));
  const revenueTotal = roundMoney(totalMetricRows.reduce((sum, metricRow) => sum + metricRow.revenue, 0));

  return {
    bookingCount,
    clickTotal: options.clickTotal ?? null,
    revenueTotal,
    revenueCurrency: detectRevenueCurrency(bookings) ?? options.revenueCurrencyFallback ?? null,
    sourceBreakdown: buildBreakdown(
      totalMetricRows,
      (metricRow) => metricRow.marketingSource,
      options.sourceCostByLabel,
      options.sourceClickByLabel,
    ),
    mediumBreakdown: buildBreakdown(
      mediumMetricRows,
      (metricRow) => metricRow.medium,
      options.mediumCostByLabel,
      options.mediumClickByLabel,
    ),
    campaignBreakdown: buildBreakdown(
      totalMetricRows,
      (metricRow) => metricRow.campaign,
      options.campaignCostByLabel,
      options.campaignClickByLabel,
    ),
    dailySeries: buildDailySeries(totalMetricRows, startDate, endDate, options.dailyCostByDate, options.dailyClickByDate),
    bookings,
  };
};

const buildOauthClient = () => {
  const clientId = normalizeText(getConfigValue('GOOGLE_CLIENT_ID') as string | null);
  const clientSecret = normalizeText(getConfigValue('GOOGLE_CLIENT_SECRET') as string | null);
  const refreshToken = normalizeText(getConfigValue('GOOGLE_REFRESH_TOKEN') as string | null);
  if (!clientId || !clientSecret || !refreshToken) {
    throw new Error('Google OAuth credentials are not configured');
  }

  const client = new google.auth.OAuth2(clientId, clientSecret);
  client.setCredentials({ refresh_token: refreshToken });
  return client;
};

const resolveGoogleAdsSettings = (): {
  developerToken: string;
  customerId: string;
  loginCustomerId: string | null;
} => {
  const developerToken = normalizeText(getConfigValue('GOOGLE_ADS_DEVELOPER_TOKEN') as string | null);
  const customerIdRaw = normalizeText(getConfigValue('GOOGLE_ADS_CUSTOMER_ID') as string | null);
  const loginCustomerIdRaw = normalizeText(getConfigValue('GOOGLE_ADS_LOGIN_CUSTOMER_ID') as string | null);

  if (!developerToken || !customerIdRaw) {
    throw new Error('Google Ads settings are not configured');
  }

  const customerId = customerIdRaw.replace(/\D+/g, '');
  const normalizedLoginCustomerId = loginCustomerIdRaw ? loginCustomerIdRaw.replace(/\D+/g, '') : null;
  if (!customerId) {
    throw new Error('Google Ads customer ID is invalid');
  }

  return {
    developerToken,
    customerId,
    loginCustomerId:
      normalizedLoginCustomerId && normalizedLoginCustomerId !== customerId ? normalizedLoginCustomerId : null,
  };
};

const extractGoogleAdsErrorMessage = (error: unknown): string => {
  if (!axios.isAxiosError(error)) {
    return error instanceof Error ? error.message : 'Unable to load Google Ads costs';
  }

  const requestId = normalizeText(error.response?.headers?.['request-id']);
  const details = Array.isArray(error.response?.data?.error?.details) ? error.response?.data?.error?.details : [];
  const nestedMessages = details.flatMap((detail: unknown) => {
    if (!detail || typeof detail !== 'object') {
      return [];
    }
    const errors = Array.isArray((detail as { errors?: unknown }).errors)
      ? ((detail as { errors?: unknown[] }).errors ?? [])
      : [];
    return errors
      .map((entry) => {
        if (!entry || typeof entry !== 'object') {
          return null;
        }
        return normalizeText((entry as { message?: unknown }).message);
      })
      .filter((value): value is string => Boolean(value));
  });

  const baseMessage =
    nestedMessages.length > 0
      ? nestedMessages.join(' | ')
      : normalizeText(error.response?.data?.error?.message) ?? error.message;

  return requestId ? `${baseMessage} (request-id: ${requestId})` : baseMessage;
};

const fetchGoogleAdsCurrency = async (
  accessToken: string,
  settings: { developerToken: string; customerId: string; loginCustomerId: string | null },
  apiVersion: string,
): Promise<string | null> => {
  const response = await axios.post(
    `https://googleads.googleapis.com/${apiVersion}/customers/${settings.customerId}/googleAds:search`,
    {
      query: 'SELECT customer.currency_code FROM customer LIMIT 1',
    },
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'developer-token': settings.developerToken,
        ...(settings.loginCustomerId ? { 'login-customer-id': settings.loginCustomerId } : {}),
      },
      timeout: 15000,
    },
  );

  const currency = response.data?.results?.[0]?.customer?.currencyCode;
  return normalizeText(currency);
};

const fetchGoogleAdsCosts = async (startDate: string, endDate: string, apiVersion: string, scope?: { customerId: string; campaignIds?: string[] }): Promise<GoogleCostResult> => {
  try {
    // Also validate environment/database values that bypassed Control Panel validation.
    if (!new RegExp(GOOGLE_ADS_API_VERSION_PATTERN).test(apiVersion)) {
      throw new Error('GOOGLE_ADS_API_VERSION must be a Google Ads API major version such as v26');
    }
    const oauthClient = buildOauthClient();
    const baseSettings = resolveGoogleAdsSettings();
    const settings = { ...baseSettings, customerId: scope?.customerId ?? baseSettings.customerId };
    const campaignFilter = scope?.campaignIds ? ` AND campaign.id IN (${scope.campaignIds.join(",")})` : "";
    const accessTokenResponse = await oauthClient.getAccessToken();
    const accessToken = normalizeText(
      typeof accessTokenResponse === 'string' ? accessTokenResponse : accessTokenResponse?.token ?? null,
    );
    if (!accessToken) {
      throw new Error('Unable to obtain Google Ads access token');
    }

    const headers = {
      Authorization: `Bearer ${accessToken}`,
      'developer-token': settings.developerToken,
      ...(settings.loginCustomerId ? { 'login-customer-id': settings.loginCustomerId } : {}),
    };

    const [currency, campaignResponse, adGroupResponse] = await Promise.all([
      fetchGoogleAdsCurrency(accessToken, settings, apiVersion),
      axios.post(
        `https://googleads.googleapis.com/${apiVersion}/customers/${settings.customerId}/googleAds:searchStream`,
        {
          query: [
            'SELECT campaign.id, campaign.name, metrics.cost_micros, metrics.clicks, metrics.conversions, metrics.conversions_value, segments.date',
            'FROM campaign',
            `WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'${campaignFilter}`,
          ].join(' '),
        },
        { headers, timeout: 20000 },
      ),
      axios.post(
        `https://googleads.googleapis.com/${apiVersion}/customers/${settings.customerId}/googleAds:searchStream`,
        {
          query: [
            'SELECT campaign.id, campaign.name, ad_group.name, metrics.cost_micros, metrics.clicks, metrics.conversions, metrics.conversions_value, segments.date',
            'FROM ad_group',
            `WHERE segments.date BETWEEN '${startDate}' AND '${endDate}'${campaignFilter}`,
          ].join(' '),
        },
        { headers, timeout: 20000 },
      ),
    ]);

    const campaignChunks: GoogleAdsStreamChunk[] = Array.isArray(campaignResponse.data) ? campaignResponse.data : [];
    const adGroupChunks: GoogleAdsStreamChunk[] = Array.isArray(adGroupResponse.data) ? adGroupResponse.data : [];
    const campaignRowsMap = new Map<string, GoogleCampaignCostRow>();
    const dailyMap = new Map<string, { cost: number; clicks: number }>();
    const campaignPerformanceMap = new Map<string, GoogleAdsPerformanceRow>();
    const adGroupRowsMap = new Map<string, GoogleCostRow>();
    const adGroupPerformanceMap = new Map<string, GoogleAdsPerformanceRow>();

    campaignChunks.forEach((chunk) => {
      const results: GoogleAdsStreamResult[] = Array.isArray(chunk?.results) ? chunk.results : [];
      results.forEach((result) => {
        const campaign = normalizeText(result?.campaign?.name);
        const date = normalizeText(result?.segments?.date);
        const micros = Number(result?.metrics?.costMicros ?? 0);
        const clicks = Number(result?.metrics?.clicks ?? 0);
        const conversions = Number(result?.metrics?.conversions ?? 0);
        const rawConversionValue = Number(result?.metrics?.conversionsValue ?? 0);
        const conversionValue = shouldIgnoreGoogleAdsConversionValue(campaign) ? 0 : rawConversionValue;
        if (
          !campaign ||
          !date ||
          !Number.isFinite(micros) ||
          !Number.isFinite(clicks) ||
          !Number.isFinite(conversions) ||
          !Number.isFinite(conversionValue)
        ) {
          return;
        }
        const current = campaignRowsMap.get(campaign) ?? { campaign, cost: 0, clicks: 0 };
        current.cost += micros / 1_000_000;
        current.clicks += clicks;
        campaignRowsMap.set(campaign, current);
        const currentDaily = dailyMap.get(date) ?? { cost: 0, clicks: 0 };
        currentDaily.cost += micros / 1_000_000;
        currentDaily.clicks += clicks;
        dailyMap.set(date, currentDaily);

        const performanceKey = `${campaign}\u0000${date}`;
        const performanceEntry = campaignPerformanceMap.get(performanceKey) ?? {
          campaign,
          medium: null,
          date,
          cost: 0,
          clicks: 0,
          bookingCount: 0,
          revenue: 0,
        };
        performanceEntry.cost += micros / 1_000_000;
        performanceEntry.clicks += clicks;
        performanceEntry.bookingCount += conversions;
        performanceEntry.revenue += conversionValue;
        campaignPerformanceMap.set(performanceKey, performanceEntry);
      });
    });

    adGroupChunks.forEach((chunk) => {
      const results: GoogleAdsStreamResult[] = Array.isArray(chunk?.results) ? chunk.results : [];
      results.forEach((result) => {
        const campaign = normalizeText(result?.campaign?.name);
        const medium = normalizeText(result?.adGroup?.name);
        const date = normalizeText(result?.segments?.date);
        const micros = Number(result?.metrics?.costMicros ?? 0);
        const clicks = Number(result?.metrics?.clicks ?? 0);
        const conversions = Number(result?.metrics?.conversions ?? 0);
        const rawConversionValue = Number(result?.metrics?.conversionsValue ?? 0);
        const conversionValue = shouldIgnoreGoogleAdsConversionValue(campaign) ? 0 : rawConversionValue;
        if (
          !campaign ||
          !medium ||
          !date ||
          !Number.isFinite(micros) ||
          !Number.isFinite(clicks) ||
          !Number.isFinite(conversions) ||
          !Number.isFinite(conversionValue)
        ) {
          return;
        }
        const key = buildPairKey(campaign, medium);
        if (!key) {
          return;
        }
        const current = adGroupRowsMap.get(key) ?? { campaign, medium, cost: 0, clicks: 0 };
        current.cost += micros / 1_000_000;
        current.clicks += clicks;
        adGroupRowsMap.set(key, current);

        const performanceKey = `${key}\u0000${date}`;
        const performanceEntry = adGroupPerformanceMap.get(performanceKey) ?? {
          campaign,
          medium,
          date,
          cost: 0,
          clicks: 0,
          bookingCount: 0,
          revenue: 0,
        };
        performanceEntry.cost += micros / 1_000_000;
        performanceEntry.clicks += clicks;
        performanceEntry.bookingCount += conversions;
        performanceEntry.revenue += conversionValue;
        adGroupPerformanceMap.set(performanceKey, performanceEntry);
      });
    });

    return {
      currency,
      rows: Array.from(adGroupRowsMap.values())
        .map((row) => ({ ...row, cost: roundMoney(row.cost), clicks: roundMetricCount(row.clicks) }))
        .sort((left, right) => right.cost - left.cost || left.campaign.localeCompare(right.campaign)),
      campaignRows: Array.from(campaignRowsMap.values())
        .map((row) => ({ ...row, cost: roundMoney(row.cost), clicks: roundMetricCount(row.clicks) }))
        .sort((left, right) => right.cost - left.cost || left.campaign.localeCompare(right.campaign)),
      performanceRows: Array.from(campaignPerformanceMap.values())
        .map((row) => ({
          ...row,
          cost: roundMoney(row.cost),
          clicks: roundMetricCount(row.clicks),
          bookingCount: roundMetricCount(row.bookingCount),
          revenue: roundMoney(row.revenue),
        }))
        .sort((left, right) => left.date.localeCompare(right.date) || right.cost - left.cost),
      mediumPerformanceRows: Array.from(adGroupPerformanceMap.values())
        .map((row) => ({
          ...row,
          cost: roundMoney(row.cost),
          clicks: roundMetricCount(row.clicks),
          bookingCount: roundMetricCount(row.bookingCount),
          revenue: roundMoney(row.revenue),
        }))
        .sort((left, right) => left.date.localeCompare(right.date) || right.cost - left.cost),
      dailyRows: Array.from(dailyMap.entries())
        .map(([date, metrics]) => ({
          date,
          cost: roundMoney(metrics.cost),
          clicks: roundMetricCount(metrics.clicks),
        }))
        .sort((left, right) => left.date.localeCompare(right.date)),
      error: null,
    };
  } catch (error) {
    const message = extractGoogleAdsErrorMessage(error);
    return { currency: null, rows: [], campaignRows: [], performanceRows: [], mediumPerformanceRows: [], dailyRows: [], error: message };
  }
};

const fetchMarketingBookings = async (startDate: string, endDate: string, productIds?: number[]): Promise<BookingRow[]> => {
  const rangeStart = `${startDate}T00:00:00.000Z`;
  const rangeEndExclusive = `${dayjs(endDate).add(1, 'day').format('YYYY-MM-DD')}T00:00:00.000Z`;
  const rows = await Booking.findAll({
    where: excludeMergedBookings({
      ...(productIds ? { productId: { [Op.in]: productIds } } : {}),
      sourceReceivedAt: {
        [Op.gte]: rangeStart,
        [Op.lt]: rangeEndExclusive,
      },
    }),
    attributes: [
      'id',
      'platformBookingId',
      'platform',
      'productName',
      'guestFirstName',
      'guestLastName',
      'experienceDate',
      'experienceStartAt',
      'sourceReceivedAt',
      'baseAmount',
      'currency',
      'paymentStatus',
      'utmSource',
      'utmMedium',
      'utmCampaign',
      'utmTerm',
      'utmContent',
      'googleAdsAdId',
      'status',
      'productId',
    ],
    include: [{ model: Product, as: 'product', attributes: ['name', 'productTypeId'] }],
    order: [
      ['sourceReceivedAt', 'ASC'],
      ['id', 'ASC'],
    ],
  });

  return rows
    .map((row) => ({
      id: row.id,
      platformBookingId: row.platformBookingId,
      platform: row.platform,
      productName: normalizeText(row.product?.name) ?? normalizeText(row.productName) ?? null,
      guestName: buildGuestName(row.guestFirstName ?? null, row.guestLastName ?? null),
      experienceDate: row.experienceDate ?? null,
      experienceStartAt: row.experienceStartAt ?? null,
      sourceReceivedAt: row.sourceReceivedAt ?? null,
      baseAmount: isBookingRevenueRecognized(row) ? parseAmount(row.baseAmount) : 0,
      currency: row.currency ?? null,
      utmSource: normalizeText(row.utmSource),
      utmMedium: normalizeText(row.utmMedium),
      utmCampaign: normalizeText(row.utmCampaign),
      utmTerm: normalizeText(row.utmTerm),
      utmContent: normalizeText(row.utmContent),
      googleAdsAdId: normalizeText(row.googleAdsAdId),
      status: row.status ?? null,
      productId: row.productId ?? null,
      productTypeId: row.product?.productTypeId ?? null,
      marketingSource: normalizeMarketingSource(normalizeText(row.utmSource)),
    }))
    .filter((row) => row.marketingSource !== null)
    .map((row) => ({
      ...row,
      guestName: row.guestName || '-',
    }));
};

const buildMarketingOverviewCacheKey = (startDate: string, endDate: string, apiVersion: string): string =>
  `${apiVersion}\u0000${startDate}\u0000${endDate}`;

const getCachedMarketingOverview = (key: string): MarketingOverview | null => {
  const entry = marketingOverviewCache.get(key);
  if (!entry) {
    return null;
  }
  if (entry.expiresAtMs <= Date.now()) {
    marketingOverviewCache.delete(key);
    return null;
  }
  return entry.value;
};

const setCachedMarketingOverview = (key: string, value: MarketingOverview): void => {
  const now = Date.now();
  marketingOverviewCache.set(key, {
    cachedAtMs: now,
    expiresAtMs: now + Math.max(5_000, MARKETING_OVERVIEW_CACHE_TTL_MS),
    value,
  });

  if (marketingOverviewCache.size <= MARKETING_OVERVIEW_CACHE_MAX_ENTRIES) {
    return;
  }

  const oldest = Array.from(marketingOverviewCache.entries()).sort(
    (left, right) => left[1].cachedAtMs - right[1].cachedAtMs,
  )[0];
  if (oldest) {
    marketingOverviewCache.delete(oldest[0]);
  }
};

const buildMarketingOverview = async (startDate: string, endDate: string, apiVersion: string, filters: MarketingProductFilters, scopes: MarketingCampaignScope[]): Promise<MarketingOverview> => {
  const normalizedStartDate = dayjs(startDate).format('YYYY-MM-DD');
  const normalizedEndDate = dayjs(endDate).format('YYYY-MM-DD');
  const filtered = Boolean(filters.productIds?.length || filters.productTypeIds?.length);
  let selectedIds: number[] | undefined;
  if (filtered) {
    const products = await Product.findAll({ attributes: ['id'], where: {
      ...(filters.productIds?.length ? { id: { [Op.in]: filters.productIds } } : {}),
      ...(filters.productTypeIds?.length ? { productTypeId: { [Op.in]: filters.productTypeIds } } : {}),
    } });
    selectedIds = products.map(product => product.id);
  }
  const bookings = await fetchMarketingBookings(normalizedStartDate, normalizedEndDate, selectedIds);

  const googleBookings = bookings.filter((booking) => booking.marketingSource === GOOGLE_ADS_SOURCE_LABEL);
  const metaBookings = bookings.filter((booking) => booking.marketingSource === META_ADS_SOURCE_LABEL);
  const selectedScope = selectedIds ? selectMarketingCampaigns(scopes, selectedIds, Boolean(filters.productIds?.length)) : null;
  const scopeError = selectedScope?.costUnavailable
    ? 'Product-level ad costs cannot be isolated. Configure complete campaign product mappings in Control Panel; shared campaigns require all their products to be selected. Booking revenue remains filtered.' : null;
  const accounts = new Map<string, string[] | undefined>();
  if (!scopeError) {
    if (selectedScope) {
      selectedScope.scopes.forEach(scope => accounts.set(scope.customerId, [...(accounts.get(scope.customerId) ?? []), scope.campaignId]));
    } else {
      // Preserve the established primary account and include explicitly mapped additional accounts.
      const primary = String(getConfigValue('GOOGLE_ADS_CUSTOMER_ID') ?? '').replace(/\D/g, '');
      accounts.set(primary, undefined);
      scopes.forEach(scope => accounts.set(scope.customerId, undefined));
    }
  }
  const costResults = await Promise.all([...accounts].map(([customerId, campaignIds]) =>
    fetchGoogleAdsCosts(normalizedStartDate, normalizedEndDate, apiVersion, { customerId, campaignIds })));
  const currencies = new Set(costResults.map(result => result.currency).filter(Boolean));
  const costError = scopeError || costResults.find(result => result.error)?.error
    || (currencies.size > 1 ? 'The selected advertising accounts use different currencies. Costs cannot be combined.' : null);
  const googleCostResult: GoogleCostResult = {
    currency: currencies.size === 1 ? [...currencies][0]! : null,
    rows: costError ? [] : costResults.flatMap(result => result.rows),
    campaignRows: costError ? [] : costResults.flatMap(result => result.campaignRows),
    performanceRows: costError ? [] : costResults.flatMap(result => result.performanceRows),
    mediumPerformanceRows: costError ? [] : costResults.flatMap(result => result.mediumPerformanceRows),
    dailyRows: [], error: costError,
  };
  if (!costError) {
    const daily = new Map<string, { cost: number; clicks: number }>();
    costResults.flatMap(result => result.dailyRows).forEach(row => {
      const current = daily.get(row.date) ?? { cost: 0, clicks: 0 };
      current.cost += row.cost; current.clicks += row.clicks; daily.set(row.date, current);
    });
    googleCostResult.dailyRows = [...daily].map(([date, value]) => ({ date, ...value }));
  }
  const googleHistoricalMetricRows = filtered ? [] : buildHistoricalGoogleMetricRows(googleCostResult.performanceRows);
  const googleHistoricalMediumMetricRows = filtered ? [] : buildHistoricalGoogleMediumMetricRows(
    googleCostResult.mediumPerformanceRows,
    googleCostResult.performanceRows,
  );
  const overallMetricRows = [
    ...buildMetricRowsFromBookings(bookings, { excludeHistoricalGoogleAds: !filtered }),
    ...googleHistoricalMetricRows,
  ];
  const overallMediumMetricRows = [
    ...buildMetricRowsFromBookings(bookings, { excludeHistoricalGoogleAds: !filtered }),
    ...googleHistoricalMediumMetricRows,
  ];
  const googleMetricRows = [
    ...buildMetricRowsFromBookings(googleBookings, { excludeHistoricalGoogleAds: !filtered }),
    ...googleHistoricalMetricRows,
  ];
  const googleMediumMetricRows = [
    ...buildMetricRowsFromBookings(googleBookings, { excludeHistoricalGoogleAds: !filtered }),
    ...googleHistoricalMediumMetricRows,
  ];
  const metaMetricRows = buildMetricRowsFromBookings(metaBookings);
  const totalGoogleCost = googleCostResult.error ? null : roundMoney(googleCostResult.campaignRows.reduce((sum, row) => sum + row.cost, 0));
  const totalGoogleClicks = googleCostResult.error ? null : roundMetricCount(googleCostResult.campaignRows.reduce((sum, row) => sum + row.clicks, 0));
  const dailyCostByDate = new Map<string, number>(googleCostResult.dailyRows.map((row) => [row.date, row.cost]));
  const dailyClickByDate = new Map<string, number>(googleCostResult.dailyRows.map((row) => [row.date, row.clicks]));
  const sourceCostByLabel = totalGoogleCost === null ? undefined : new Map<string, number>([[GOOGLE_ADS_SOURCE_LABEL, totalGoogleCost]]);
  const sourceClickByLabel = totalGoogleClicks === null ? undefined : new Map<string, number>([[GOOGLE_ADS_SOURCE_LABEL, totalGoogleClicks]]);
  const mediumCostByLabel = buildMediumCostByLabel(googleCostResult.rows, googleCostResult.campaignRows);
  const mediumClickByLabel = aggregateClicksByLabel(googleCostResult.rows, (row) => row.medium);
  const campaignCostByLabel = aggregateCampaignCostByLabel(googleCostResult.campaignRows, (row) => row.campaign);
  const campaignClickByLabel = aggregateClicksByLabel(googleCostResult.campaignRows, (row) => row.campaign);

  const googleAds = buildTabData(googleBookings, googleMetricRows, normalizedStartDate, normalizedEndDate, {
    sourceCostByLabel,
    sourceClickByLabel,
    mediumCostByLabel,
    mediumClickByLabel,
    campaignCostByLabel,
    campaignClickByLabel,
    dailyCostByDate,
    dailyClickByDate,
    revenueCurrencyFallback: googleCostResult.currency,
    mediumMetricRows: googleMediumMetricRows,
    clickTotal: totalGoogleClicks,
  });
  const metaAds = buildTabData(metaBookings, metaMetricRows, normalizedStartDate, normalizedEndDate);
  const overall = buildTabData(bookings, overallMetricRows, normalizedStartDate, normalizedEndDate, {
    sourceCostByLabel,
    sourceClickByLabel,
    mediumCostByLabel,
    mediumClickByLabel,
    campaignCostByLabel,
    campaignClickByLabel,
    dailyCostByDate,
    dailyClickByDate,
    revenueCurrencyFallback: googleCostResult.currency,
    mediumMetricRows: overallMediumMetricRows,
    clickTotal: totalGoogleClicks,
  });

  // Keep the existing direct reports intact even if referral reporting is unavailable.
  const successSales = await fetchSuccessSales(Booking.sequelize, normalizedStartDate, normalizedEndDate, selectedIds, {
    cost: totalGoogleCost, currency: googleCostResult.currency,
  }).catch(() => null);

  return {
    startDate: normalizedStartDate,
    endDate: normalizedEndDate,
    successSales,
    overall: {
      ...overall,
      googleAdsCost: totalGoogleCost,
      googleCostCurrency: googleCostResult.currency,
      costError: googleCostResult.error,
    },
    googleAds: {
      ...googleAds,
      googleAdsCost: totalGoogleCost,
      costCurrency: googleCostResult.currency,
      costError: googleCostResult.error,
      googleCostRows: googleCostResult.rows,
    },
    metaAds,
  };
};

export type MarketingProductFilters = { productIds?: number[]; productTypeIds?: number[] };

export const getMarketingOverview = async (startDate: string, endDate: string, filters: MarketingProductFilters = {}): Promise<MarketingOverview> => {
  // Read just this non-secret setting from DB so edits on another process are
  // honored too. Keep the chosen version fixed for all three calls in a report.
  await refreshConfigCacheKeys(['GOOGLE_ADS_API_VERSION', MARKETING_PRODUCT_SCOPE_KEY]);
  const scopes = parseMarketingProductScopes(getConfigValue(MARKETING_PRODUCT_SCOPE_KEY));
  const apiVersion = normalizeText(getConfigValue('GOOGLE_ADS_API_VERSION') as string | null) ?? DEFAULT_GOOGLE_ADS_API_VERSION;
  if (activeGoogleAdsApiVersion !== apiVersion) {
    marketingOverviewCache.clear();
    marketingOverviewInFlight.clear();
    activeGoogleAdsApiVersion = apiVersion;
  }
  const normalizedStartDate = dayjs(startDate).format('YYYY-MM-DD');
  const normalizedEndDate = dayjs(endDate).format('YYYY-MM-DD');
  const cacheKey = buildMarketingOverviewCacheKey(normalizedStartDate, normalizedEndDate, apiVersion) + JSON.stringify({ filters, scopes });
  const cached = getCachedMarketingOverview(cacheKey);
  if (cached) {
    return cached;
  }

  const inFlight = marketingOverviewInFlight.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const pending = buildMarketingOverview(normalizedStartDate, normalizedEndDate, apiVersion, filters, scopes)
    .then((overview) => {
      if (activeGoogleAdsApiVersion === apiVersion) setCachedMarketingOverview(cacheKey, overview);
      return overview;
    })
    .finally(() => {
      if (marketingOverviewInFlight.get(cacheKey) === pending) marketingOverviewInFlight.delete(cacheKey);
    });

  marketingOverviewInFlight.set(cacheKey, pending);
  return pending;
};


export const getMarketingCatalog = async () => {
  const [products, productTypes] = await Promise.all([
    Product.findAll({ attributes: ['id', 'name', 'productTypeId'], order: [['name', 'ASC']] }),
    ProductType.findAll({ attributes: ['id', 'name'], order: [['name', 'ASC']] }),
  ]);
  return { products: products.map(product => ({ id: product.id, name: product.name, productTypeId: product.productTypeId })),
    productTypes: productTypes.map(type => ({ id: type.id, name: type.name })) };
};
