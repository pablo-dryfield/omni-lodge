jest.mock('../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../marketingService.js', () => ({ invalidateMarketingAttributionCache: jest.fn() }));
import { ADS_ATTRIBUTION_STARTED_AT, attributionSchedule } from '../../config/adsAttributionConfig.js';
import { missingAttributionFields, recoveryPatch, applyAttributionEvidence } from '../adsAttributionReconciliationService.js';
import database from '../../config/database.js';
import type { AttributionEvidence } from '../adsAttributionLookup.js';

const evidence: AttributionEvidence = { fields: { utm_source: 'Google Ads', utm_medium: 'Nightlife', utm_campaign: 'Verified campaign', utm_term: 'verified keyword', google_ads_ad_id: '123' }, source: 'google_ads_exact_click', apiVersion: 'v26', accountId: '1234567890', campaignId: '1', adGroupId: '2', adId: '123', clickDate: '2026-12-05', keywordUnavailable: false, retrievedAt: '2026-12-05T12:00:00Z' };
it('fills only missing fields and never replaces an existing campaign, keyword or content', () => {
  expect(recoveryPatch({ utm_campaign: 'Captured', utm_term: 'Captured keyword', utm_content: 'book', utm_medium: '' }, evidence)).toEqual({ utm_source: 'Google Ads', utm_medium: 'Nightlife', google_ads_ad_id: '123' });
});
it('does not require content and distinguishes an exact keywordless click from unresolved evidence', () => {
  const row = { utm_source: 'Google Ads', utm_medium: 'Nightlife', utm_campaign: 'Campaign' };
  expect(missingAttributionFields(row)).toEqual(['utm_term']);
  expect(missingAttributionFields(row, true)).toEqual([]);
});
it('uses a fixed start boundary at verified tracking activation', () => {
  expect(ADS_ATTRIBUTION_STARTED_AT).toBe('2026-12-03T15:47:26.694Z');
});
it('evaluates the daily time in the selected timezone across summer/winter and repeated hours', () => {
  expect(attributionSchedule(new Date('2026-12-05T02:59:00Z'), 'Europe/Warsaw', '04:00')).toEqual({ day: '2026-12-05', due: false });
  expect(attributionSchedule(new Date('2026-12-05T03:00:00Z'), 'Europe/Warsaw', '04:00')).toEqual({ day: '2026-12-05', due: true });
  expect(attributionSchedule(new Date('2027-06-05T02:00:00Z'), 'Europe/Warsaw', '04:00')).toEqual({ day: '2027-06-05', due: true });
  expect(attributionSchedule(new Date('2026-12-04T23:30:00Z'), 'Europe/Warsaw', '00:00').day).toBe('2026-12-05');
});

it('re-reads under a transaction lock, preserves concurrent edits, and audits each recovered field', async () => {
  const query = database.query as jest.Mock;
  query.mockReset();
  (database.transaction as jest.Mock).mockImplementation(fn => fn({ id: 'transaction' }));
  query.mockResolvedValue([]).mockResolvedValueOnce([{ id: 8, utm_source: 'Google Ads', utm_medium: 'Manual group', utm_campaign: 'Concurrent edit', utm_term: 'Captured', google_ads_ad_id: null }]);
  expect(await applyAttributionEvidence(8, '4', evidence, null, 14)).toBe(1);
  expect(query.mock.calls[0][0]).toContain('FOR UPDATE');
  expect(query.mock.calls[0][1].replacements.started).toBe(ADS_ATTRIBUTION_STARTED_AT);
  const updates = query.mock.calls.filter(call => call[0].startsWith('UPDATE bookings'));
  expect(updates).toHaveLength(1);
  expect(updates[0][0]).toContain('google_ads_ad_id');
  expect(updates[0][0]).toContain("nullif(btrim(google_ads_ad_id),'') IS NULL");
  const audits = query.mock.calls.filter(call => call[0].startsWith('INSERT INTO booking_attribution_recoveries'));
  expect(audits).toHaveLength(1);
  const saved = audits[0][1].replacements;
  expect(saved).toMatchObject({ bookingId: 8, runId: '4', field: 'google_ads_ad_id', previous: null, value: '123' });
  expect(JSON.parse(saved.evidence)).toMatchObject({ source: 'google_ads_exact_click', accountId: '1234567890', clickDate: '2026-12-05' });
});
it('does not update or audit a row outside the locked cutoff selection', async () => {
  const query = database.query as jest.Mock;
  query.mockReset().mockResolvedValueOnce([]);
  (database.transaction as jest.Mock).mockImplementation(fn => fn({}));
  expect(await applyAttributionEvidence(1, '4', evidence, null, 14)).toBe(0);
  expect(query).toHaveBeenCalledTimes(1);
});
