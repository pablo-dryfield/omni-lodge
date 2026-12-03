import { parseMarketingProductScopes, selectMarketingCampaigns } from '../marketingProductConfig.js';
const scopes = [{ customerId: '1234567890', campaignId: '111', productIds: [28, 32] },
  { customerId: '9876543210', campaignId: '222', productIds: [48] }];
it('keeps accounts separate and includes zero-conversion campaigns using explicit mappings', () => {
  expect(selectMarketingCampaigns(parseMarketingProductScopes(JSON.stringify(scopes)), [48]))
    .toEqual({ scopes: [scopes[1]], costUnavailable: false });
});
it('does not assign shared campaign spend to a subset of its products', () => {
  expect(selectMarketingCampaigns(scopes, [28]).costUnavailable).toBe(true);
  expect(selectMarketingCampaigns(scopes, [28, 32]).costUnavailable).toBe(false);
  expect(selectMarketingCampaigns(scopes, [99]).costUnavailable).toBe(true);
});
it.each([{}, [{ customerId: '123', campaignId: '1', productIds: [28] }], [...scopes, scopes[0]],
  [{ ...scopes[0], productIds: [-1] }], [{ ...scopes[0], campaignId: '1) OR 1=1' }]])('rejects invalid mapping %p', raw => {
  expect(() => parseMarketingProductScopes(raw)).toThrow();
});

it('type-wide totals can include legacy ticket variants without assigning them a separate advertising cost', () => {
  expect(selectMarketingCampaigns(scopes, [28, 32, 1, 2, 3], false).costUnavailable).toBe(false);
  expect(selectMarketingCampaigns(scopes, [28, 1, 2], false).costUnavailable).toBe(true);
});
