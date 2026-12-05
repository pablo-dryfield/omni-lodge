import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { parseMarketingProductScopes } from '../config/marketingProductConfig.js';
import { GOOGLE_ADS_API_VERSION_PATTERN } from '../config/googleAdsConfig.js';
import { ADS_ATTRIBUTION_STARTED_AT } from '../config/adsAttributionConfig.js';
import { normalizeBookingAttribution, normalizeGoogleAdsAdId } from '../utils/bookingAttribution.js';

export const attributionFields = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'google_ads_ad_id'] as const;
export type AttributionField = typeof attributionFields[number];
export type AttributionValues = Partial<Record<AttributionField, string | null>>;
export type AttributionCandidate = AttributionValues & { id: number; created_at: Date | string; attribution: Record<string, unknown> | null };
export type AttributionEvidence = { fields: AttributionValues; source: 'google_ads_exact_click' | 'google_ads_ad_configuration'; accountId: string; campaignId: string; adGroupId: string; adId: string; apiVersion: string; clickDate: string | null; keywordUnavailable: boolean; retrievedAt: string };
type UrlEntity = { id?: string; name?: string; finalUrlSuffix?: string; urlCustomParameters?: Array<{ key: string; value: string }> };
type AdRow = { campaign?: UrlEntity; adGroup?: UrlEntity; adGroupAd?: { ad?: UrlEntity & { finalUrls?: string[] } }; clickView?: { adGroupAd?: string; keywordInfo?: { text?: string } }; segments?: { date?: string; keyword?: { info?: { text?: string } } } };

// Reconstruct only declared tracking labels. API entity names are not assumed
// to equal historical UTMs. Content is never invented from an ad/keyword list.
export function declaredAdLabels(row: AdRow): AttributionValues {
  const ad = row.adGroupAd?.ad;
  const entities = [row.campaign, row.adGroup, ad].filter((v): v is NonNullable<typeof v> => Boolean(v));
  const custom = Object.fromEntries(entities.flatMap(e => (e.urlCustomParameters ?? []).map(p => [p.key, p.value])));
  const suffix = entities.map(e => e.finalUrlSuffix).filter(Boolean).at(-1) ?? '';
  const labels = (ad?.finalUrls ?? []).map(url => {
    const expanded = `${url}${suffix ? `${url.includes('?') ? '&' : '?'}${suffix}` : ''}`.replace(/\{_([a-zA-Z0-9]+)\}/g, (_match, key: string) => custom[key] ?? '');
    try {
      const query = new URL(expanded).searchParams;
      return Object.fromEntries(['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'].map(key => [key, query.getAll(key).map(v => normalizeBookingAttribution(v, key === 'utm_campaign' ? 512 : 255)).filter(Boolean).at(-1) ?? null]));
    } catch { return {}; }
  });
  const result: AttributionValues = {};
  for (const key of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const) {
    const values = [...new Set(labels.map(v => v[key]).filter((v): v is string => Boolean(v)))];
    if (values.length === 1 && labels.every(v => v[key] === values[0])) result[key] = values[0];
  }
  return result;
}

export async function makeAdsAttributionLookup() {
  await refreshConfigCacheKeys(['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REFRESH_TOKEN', 'GOOGLE_ADS_DEVELOPER_TOKEN', 'GOOGLE_ADS_CUSTOMER_ID', 'GOOGLE_ADS_LOGIN_CUSTOMER_ID', 'GOOGLE_ADS_API_VERSION', 'GOOGLE_ADS_PRODUCT_SCOPES']);
  const value = (key: string) => String(getConfigValue(key) ?? '').trim();
  const version = value('GOOGLE_ADS_API_VERSION');
  if (!new RegExp(GOOGLE_ADS_API_VERSION_PATTERN).test(version)) throw new Error('Unsupported Google Ads API version configuration.');
  const accounts = [...new Set([value('GOOGLE_ADS_CUSTOMER_ID').replace(/\D/g, ''), ...parseMarketingProductScopes(getConfigValue('GOOGLE_ADS_PRODUCT_SCOPES')).map(s => s.customerId)])].filter(v => /^\d{10}$/.test(v));
  if (!accounts.length || !value('GOOGLE_ADS_DEVELOPER_TOKEN')) throw new Error('Google Ads attribution account configuration is missing.');
  const login = value('GOOGLE_ADS_LOGIN_CUSTOMER_ID').replace(/\D/g, '');
  let token: string | null = null;
  const cache = new Map<string, Promise<AdRow[]>>();
  const zones = new Map<string, string>();
  const search = (account: string, query: string): Promise<AdRow[]> => {
    const key = `${account}/${query}`;
    if (!cache.has(key)) cache.set(key, (async () => {
      if (!token) {
        const response = await fetch('https://oauth2.googleapis.com/token', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ client_id: value('GOOGLE_CLIENT_ID'), client_secret: value('GOOGLE_CLIENT_SECRET'), refresh_token: value('GOOGLE_REFRESH_TOKEN'), grant_type: 'refresh_token' }), signal: AbortSignal.timeout(12000) });
        const data = await response.json() as { access_token?: string };
        if (!response.ok || !data.access_token) throw new Error(`Google authorization unavailable (HTTP ${response.status}).`);
        token = data.access_token;
      }
      const results: AdRow[] = [];
      let pageToken: string | undefined;
      for (let page = 0; page < 10; page++) {
        const response = await fetch(`https://googleads.googleapis.com/${version}/customers/${account}/googleAds:search`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'developer-token': value('GOOGLE_ADS_DEVELOPER_TOKEN'), 'Content-Type': 'application/json', ...(login && login !== account ? { 'login-customer-id': login } : {}) }, body: JSON.stringify({ query, ...(pageToken ? { pageToken } : {}) }), signal: AbortSignal.timeout(10000) });
        const data = await response.json() as { results?: AdRow[]; nextPageToken?: string };
        // Never log provider request bodies, click IDs, OAuth data or error objects.
        if (!response.ok) throw new Error(`Google Ads lookup unavailable for account …${account.slice(-4)} (HTTP ${response.status}).`);
        results.push(...(data.results ?? []));
        pageToken = data.nextPageToken;
        if (!pageToken) return results;
      }
      throw new Error('Google Ads lookup pagination limit reached.');
    })());
    return cache.get(key)!;
  };
  return async (booking: AttributionCandidate, deadline: number): Promise<AttributionEvidence | null> => {
    const attribution = booking.attribution ?? {};
    const storedAdId = normalizeGoogleAdsAdId(booking.google_ads_ad_id) ?? normalizeGoogleAdsAdId(attribution.ad_id);
    const gclid = typeof attribution.gclid === 'string' && /^[A-Za-z0-9_.-]{1,1024}$/.test(attribution.gclid) ? attribution.gclid : null;
    const found: AttributionEvidence[] = [];
    for (const account of accounts) {
      if (Date.now() > deadline - 12000) throw new Error('Run deadline reached; booking will retry.');
      let adId = storedAdId, click: AdRow | null = null;
      if (gclid) {
        if (!zones.has(account)) {
          const response = await search(account, 'SELECT customer.time_zone FROM customer LIMIT 1');
          zones.set(account, (response[0] as unknown as { customer?: { timeZone?: string } })?.customer?.timeZone ?? 'UTC');
        }
        const rawCapture = typeof attribution.capturedAt === 'string' ? Date.parse(attribution.capturedAt) : NaN;
        const captured = Number.isFinite(rawCapture) ? rawCapture : new Date(booking.created_at).getTime();
        const days = Number.isFinite(rawCapture) ? [0, -1, 1] : [0, -1, -2, -3, -4, -5, -6];
        for (const offset of days) {
          const instant = captured + offset * 86400000;
          if (instant < Date.parse(ADS_ATTRIBUTION_STARTED_AT) || instant > Date.now() || instant < Date.now() - 89 * 86400000) continue;
          if (Date.now() > deadline - 12000) throw new Error('Run deadline reached; booking will retry.');
          const date = new Intl.DateTimeFormat('en-CA', { timeZone: zones.get(account), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));
          const clicks = await search(account, `SELECT click_view.ad_group_ad,campaign.id,ad_group.id,segments.date,click_view.keyword_info.text FROM click_view WHERE segments.date='${date}' AND click_view.gclid='${gclid}'`);
          if (clicks.length > 1) throw new Error('Ambiguous click evidence; no values changed.');
          if (clicks.length === 1) {
            click = clicks[0];
            const matchedAd = click.clickView?.adGroupAd?.split('/').at(-1)?.split('~').at(-1);
            if (!normalizeGoogleAdsAdId(matchedAd) || (storedAdId && matchedAd !== storedAdId)) throw new Error('Click/ad evidence conflict; no values changed.');
            adId = matchedAd!;
            break;
          }
        }
      }
      if (!adId) continue;
      const ads = await search(account, `SELECT campaign.id,campaign.final_url_suffix,campaign.url_custom_parameters,ad_group.id,ad_group.final_url_suffix,ad_group.url_custom_parameters,ad_group_ad.ad.id,ad_group_ad.ad.final_urls,ad_group_ad.ad.final_url_suffix,ad_group_ad.ad.url_custom_parameters FROM ad_group_ad WHERE ad_group_ad.ad.id=${adId}`);
      if (ads.length > 1) throw new Error('Ambiguous ad evidence; no values changed.');
      if (ads.length === 0) continue;
      const ad = ads[0];
      if (click && (click.campaign?.id !== ad.campaign?.id || click.adGroup?.id !== ad.adGroup?.id)) throw new Error('Click/campaign evidence conflict; no values changed.');
      const fields = declaredAdLabels(ad);
      // Content can identify the particular sitelink. The ad's URL is not
      // proof that this content label was present on the actual click path.
      delete fields.utm_content;
      fields.utm_source ??= 'Google Ads';
      fields.google_ads_ad_id = adId;
      if (click) fields.utm_term = normalizeBookingAttribution(click.clickView?.keywordInfo?.text, 512);
      found.push({ fields, source: click ? 'google_ads_exact_click' : 'google_ads_ad_configuration', accountId: account, campaignId: ad.campaign!.id!, adGroupId: ad.adGroup!.id!, adId, apiVersion: version, clickDate: click?.segments?.date ?? null, keywordUnavailable: Boolean(click && !fields.utm_term), retrievedAt: new Date().toISOString() });
    }
    if (found.length > 1) throw new Error('Ad ID matches multiple accounts; no values changed.');
    return found[0] ?? null;
  };
}
