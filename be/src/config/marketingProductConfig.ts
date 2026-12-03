export const MARKETING_PRODUCT_SCOPE_KEY = 'GOOGLE_ADS_PRODUCT_SCOPES';
export type MarketingCampaignScope = { customerId: string; campaignId: string; productIds: number[] };

export function parseMarketingProductScopes(raw: unknown): MarketingCampaignScope[] {
  const parsed: unknown = typeof raw === 'string' ? JSON.parse(raw) : raw ?? [];
  if (!Array.isArray(parsed) || parsed.length > 1000) throw new Error('Google Ads product scopes must be an array of at most 1000 campaign mappings.');
  const seen = new Set<string>();
  return parsed.map(value => {
    if (!value || typeof value !== 'object') throw new Error('Each campaign mapping needs customerId, campaignId and productIds.');
    const { customerId, campaignId, productIds } = value;
    if (!/^\d{10}$/.test(customerId) || typeof customerId !== 'string' || typeof campaignId !== 'string' || !/^\d{1,20}$/.test(campaignId)
      || !Array.isArray(productIds) || !productIds.length || productIds.length > 200
      || productIds.some(id => !Number.isSafeInteger(id) || id <= 0)) throw new Error('Use numeric account/campaign ID strings and positive product IDs.');
    const key = `${customerId}/${campaignId}`;
    if (seen.has(key)) throw new Error('Each account/campaign pair may appear only once.');
    seen.add(key);
    return { customerId, campaignId, productIds: [...new Set<number>(productIds)] };
  });
}

export function selectMarketingCampaigns(scopes: MarketingCampaignScope[], productIds: number[], requireEveryProduct = true) {
  const selected = new Set(productIds);
  const relevant = scopes.filter(scope => scope.productIds.some(id => selected.has(id)));
  const shared = relevant.some(scope => scope.productIds.some(id => !selected.has(id)));
  const covered = new Set(relevant.flatMap(scope => scope.productIds));
  const missing = productIds.some(id => !covered.has(id));
  return { scopes: relevant, costUnavailable: shared || (requireEveryProduct && missing) || relevant.length === 0 };
}
