/** ValueTrack may be absent (for example on non-keyword inventory). Never turn
 * an unresolved template into apparently measured attribution. IDs stay strings. */
export const normalizeBookingAttribution = (value: unknown, maxLength: number): string | null => {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  return text && !/[{}]/.test(text) ? text.slice(0, maxLength) : null;
};

export const normalizeGoogleAdsAdId = (value: unknown): string | null =>
  typeof value === 'string' && /^\d{1,20}$/.test(value.trim()) ? value.trim() : null;

export const readBookingAdAttribution = (attribution: Record<string, unknown> | null | undefined) => ({
  utmTerm: normalizeBookingAttribution(attribution?.utm_term, 512),
  utmContent: normalizeBookingAttribution(attribution?.utm_content, 255),
  googleAdsAdId: normalizeGoogleAdsAdId(attribution?.ad_id) ?? (String(attribution?.utm_source ?? '').trim().toLowerCase() === 'google ads' ? normalizeGoogleAdsAdId(attribution?.utm_content) : null),
});
