import { getConfigValue } from '../configService';
import { recoveryEmailTracking, tagRecoveryEmailUrl, recoveryCampaignMetadata,
  verifiedRecoveryEmailTouch, recoveryAcquisitionAttribution, recoveryOrderAttributionMetadata } from '../storefrontRecoveryAttribution';

jest.mock('../configService.js', () => ({ getConfigValue: jest.fn() }));
const token = 'f2ce385d-b2d7-40d4-8156-ec9681753af1';
const url = `https://example.invalid/cart?recover=25ae7a5a-1dc8-4ef0-a404-5b0e1bf6af8d&rt=${token}`;
const google = { utm_source: 'Google Ads', utm_medium: 'cpc', utm_campaign: 'NYE',
  utm_term: 'krakow nye pub crawl', utm_content: 'creative-123', gclid: 'click-123', ad_id: '123' };
beforeEach(() => jest.resetAllMocks());

it.each(['success_page', 'email_confirmation'])('does not rehydrate a prior %s grant from the cart', utm_source => {
  const saved = { utm_source, utm_campaign: 'post_booking', utm_content: 'food-tour-48' };
  const touch = recoveryEmailTracking('first');
  const previous = { recoveryAcquisitionAttribution: saved, recoveryEmailTouch: touch };
  expect(recoveryAcquisitionAttribution({}, saved, previous)).toBeNull();
  expect(recoveryAcquisitionAttribution(touch, saved, previous)).toBeNull();
  expect(recoveryOrderAttributionMetadata(previous).originalAcquisitionAttribution).toBeNull();
  expect(recoveryAcquisitionAttribution(saved, saved, previous)).toEqual(saved);
  expect(recoveryAcquisitionAttribution({}, google, previous)).toEqual(google);
});

it('distinguishes both emails while preserving cart identity and encoding configurable tags once', () => {
  (getConfigValue as jest.Mock).mockImplementation(key => key === 'STOREFRONT_RECOVERY_UTM_CAMPAIGN' ? 'NYE & recovery' : null);
  for (const stage of ['first', 'followup'] as const) {
    const tagged = tagRecoveryEmailUrl(`${url}&utm_source=old`, stage);
    const params = new URL(tagged).searchParams;
    expect(params.getAll('utm_source')).toEqual(['omnilodge']);
    expect(params.get('rt')).toBe(token);
    expect(params.get('utm_campaign')).toBe('NYE & recovery');
    expect(params.get('utm_content')).toBe(stage === 'first' ? 'first_recovery_email' : 'personal_discount_followup');
  }
});

it('records email contribution only for the sent token version and matching saved tags, including older links', () => {
  const firstUrl = tagRecoveryEmailUrl(url, 'first');
  const first = recoveryCampaignMetadata(null, firstUrl, 'first');
  const version = 'a'.repeat(64);
  const secondUrl = tagRecoveryEmailUrl(`${url}.${version}`, 'followup');
  const both = recoveryCampaignMetadata(first, secondUrl, 'followup');
  expect(JSON.stringify(both)).not.toContain(token);
  const query = Object.fromEntries(new URL(firstUrl).searchParams);
  expect(verifiedRecoveryEmailTouch(both, token, token, query)).toMatchObject({ stage: 'first', utm_content: 'first_recovery_email' });
  const secondQuery = Object.fromEntries(new URL(secondUrl).searchParams);
  expect(verifiedRecoveryEmailTouch(both, token, `${token}.${version}`, secondQuery)).toMatchObject({ stage: 'followup' });
  expect(verifiedRecoveryEmailTouch(both, token, 'wrong-token', query)).toBeNull();
  expect(verifiedRecoveryEmailTouch(both, token, `${token}.${'b'.repeat(64)}`, secondQuery)).toBeNull();
  expect(verifiedRecoveryEmailTouch(both, token, token, { ...query, utm_source: 'fake' })).toBeNull();
  expect(verifiedRecoveryEmailTouch(null, token, token, query)).toBeNull();
});

it('keeps acquisition and all click/creative fields separate from the recovery email and accepts a later external campaign', () => {
  const touch = { ...recoveryEmailTracking('followup'), stage: 'followup', firstOpenedAt: '2026-12-21T11:00:00Z' };
  const metadata = { recoveryEmailTouch: touch, recoveryAcquisitionAttribution: google };
  expect(recoveryAcquisitionAttribution(touch, google, metadata)).toEqual(google);
  expect(recoveryAcquisitionAttribution({}, google, metadata)).toEqual(google);
  const affiliate = { utm_source: 'partner', utm_medium: 'affiliate', utm_campaign: 'instagram' };
  expect(recoveryAcquisitionAttribution(touch, affiliate, metadata)).toEqual(affiliate);
  expect(recoveryAcquisitionAttribution(affiliate, google, metadata)).toEqual(affiliate);
  expect(recoveryAcquisitionAttribution(touch, null, metadata)).toBeNull();
  expect(recoveryOrderAttributionMetadata(metadata)).toEqual({ recoveryEmailAttribution: touch, originalAcquisitionAttribution: google });
  expect(recoveryOrderAttributionMetadata({})).toEqual({});
});
