export const GOOGLE_ADS_SOURCE_LABEL = 'Google Ads';
export const META_ADS_SOURCE_LABEL = 'Meta Ads';
export type MarketingSource = typeof GOOGLE_ADS_SOURCE_LABEL | typeof META_ADS_SOURCE_LABEL;

// Meta's site_source_name expands to a platform, which on its own does not
// establish paid acquisition. Keep the original UTMs intact for drill-downs.
const metaPlatforms = new Set(['fb', 'facebook', 'ig', 'instagram', 'an', 'msg']);

export function normalizeMarketingSource(
  source: string | null | undefined, medium: string | null | undefined,
): MarketingSource | null {
  const platform = source?.trim().toLowerCase() ?? '';
  if (platform === 'google ads') return GOOGLE_ADS_SOURCE_LABEL;
  if (platform === 'meta ads') return META_ADS_SOURCE_LABEL;
  return medium?.trim().toLowerCase() === 'paid_social' && metaPlatforms.has(platform)
    ? META_ADS_SOURCE_LABEL : null;
}
