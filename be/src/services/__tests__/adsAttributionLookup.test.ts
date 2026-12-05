jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
import { getConfigValue } from '../configService.js';
import { declaredAdLabels, makeAdsAttributionLookup } from '../adsAttributionLookup.js';
const config = getConfigValue as jest.Mock;
const originalFetch = global.fetch;
beforeEach(() => {
  config.mockImplementation(key => ({ GOOGLE_ADS_API_VERSION: 'v26', GOOGLE_ADS_CUSTOMER_ID: '1234567890', GOOGLE_ADS_DEVELOPER_TOKEN: 'test-token', GOOGLE_ADS_PRODUCT_SCOPES: '[]' }[key as string]));
});
afterEach(() => { global.fetch = originalFetch; jest.useRealTimers(); });

const ad = { campaign: { id: '10', finalUrlSuffix: 'utm_campaign={_campaign}&utm_medium={_group}&utm_term={keyword}', urlCustomParameters: [{ key: 'campaign', value: 'New%20campaign' }] }, adGroup: { id: '20', urlCustomParameters: [{ key: 'group', value: 'Nightlife' }] }, adGroupAd: { ad: { id: '30', finalUrls: ['https://example.test/?utm_source=Google%20Ads&utm_campaign=Old&utm_content=book'] } } };
it('uses declared names and last usable suffix values while keeping content separate', () => {
  expect(declaredAdLabels(ad)).toEqual({ utm_source: 'Google Ads', utm_medium: 'Nightlife', utm_campaign: 'New campaign', utm_content: 'book' });
});
it('does not replace missing UTMs with campaign/ad-group names or guess a keyword', () => {
  expect(declaredAdLabels({ campaign: { id: '10', name: 'Current name' }, adGroup: { id: '20', name: 'Current group' }, adGroupAd: { ad: { finalUrls: ['https://example.test/'] } } })).toEqual({});
  expect(declaredAdLabels({ adGroupAd: { ad: { finalUrls: ['https://example.test/?utm_campaign=A', 'https://example.test/?utm_campaign=B'] } } })).toEqual({});
});
function fakeApi(exact: boolean) {
  global.fetch = jest.fn(async (_url, init) => {
    const body = String(init?.body);
    if (body.includes('grant_type')) return { ok: true, status: 200, json: async () => ({ access_token: 'fake' }) } as Response;
    const query = JSON.parse(body).query as string;
    let results: unknown[] = [];
    if (query.includes('customer.time_zone')) results = [{ customer: { timeZone: 'Europe/Warsaw' } }];
    if (query.includes('FROM click_view') && exact) results = [{ clickView: { adGroupAd: 'customers/1234567890/adGroupAds/20~30', keywordInfo: { text: 'pub crawl krakow' } }, campaign: { id: '10' }, adGroup: { id: '20' }, segments: { date: '2026-12-05' } }];
    if (query.includes('FROM ad_group_ad')) results = [ad];
    return { ok: true, status: 200, json: async () => ({ results }) } as Response;
  });
}
it('recovers keyword only from an exact click, using the provider click keyword field', async () => {
  jest.useFakeTimers().setSystemTime(new Date('2026-12-05T12:00:00Z')); fakeApi(true);
  const lookup = await makeAdsAttributionLookup();
  const evidence = await lookup({ id: 1, created_at: '2026-12-05T11:00:00Z', attribution: { gclid: 'exact-click', capturedAt: '2026-12-05T10:00:00Z' } }, Date.now() + 45000);
  expect(evidence).toMatchObject({ source: 'google_ads_exact_click', fields: { utm_term: 'pub crawl krakow', google_ads_ad_id: '30', utm_campaign: 'New campaign' } });
  const requests = (global.fetch as jest.Mock).mock.calls.map(call => String(call[1].body));
  expect(requests.some(q => q.includes('click_view.keyword_info.text'))).toBe(true);
  expect(requests.some(q => q.includes('segments.keyword.info.text'))).toBe(false);
});
it('ad-only evidence never invents the matched keyword', async () => {
  fakeApi(false); const lookup = await makeAdsAttributionLookup();
  const evidence = await lookup({ id: 1, created_at: '2026-12-05', google_ads_ad_id: '30', attribution: null }, Date.now() + 45000);
  expect(evidence?.source).toBe('google_ads_ad_configuration');
  expect(evidence?.fields.utm_term).toBeUndefined();
  expect(evidence?.fields.utm_content).toBeUndefined();
});
it('fails closed on provider errors without exposing credentials or click IDs', async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 403, json: async () => ({ error: 'sensitive body' }) } as Response));
  const lookup = await makeAdsAttributionLookup();
  await expect(lookup({ id: 1, created_at: '2026-12-05', google_ads_ad_id: '30', attribution: null }, Date.now() + 45000)).rejects.toThrow('Google authorization unavailable (HTTP 403).');
});
