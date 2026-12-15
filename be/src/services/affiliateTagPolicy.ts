import HttpError from '../errors/HttpError.js';

export const affiliateTagFields = ['utmSource', 'utmMedium', 'utmCampaign'] as const;
export type AffiliateTagField = typeof affiliateTagFields[number];
export type AffiliateTagRule = { id: string; userId: number } & Record<AffiliateTagField, string | null>;
export const affiliateTagValues = (value: string | null): string[] =>
  [...new Set((value ?? '').split(',').map(x => x.trim().toLowerCase()).filter(Boolean))];

export const affiliateRulesOverlap = (a: AffiliateTagRule, b: AffiliateTagRule): boolean =>
  affiliateTagFields.every(field => {
    const left = affiliateTagValues(a[field]), right = affiliateTagValues(b[field]);
    return left.length === 0 || right.length === 0 || left.some(value => right.includes(value));
  });

export const validateAffiliateRuleChanges = (before: AffiliateTagRule[], after: AffiliateTagRule[]): void => {
  const ids = new Set<string>();
  for (const rule of after) {
    if (!rule.id || ids.has(rule.id)) throw new HttpError(400, 'Every assignment needs a unique ID.');
    ids.add(rule.id);
    if (!Number.isSafeInteger(rule.userId) || rule.userId <= 0) throw new HttpError(400, 'Select an affiliate.');
    if (!affiliateTagFields.some(field => affiliateTagValues(rule[field]).length)) throw new HttpError(400, 'Enter at least one tracking tag.');
    const old = before.find(x => x.id === rule.id);
    const unchanged = old?.userId === rule.userId && affiliateTagFields.every(field =>
      JSON.stringify(affiliateTagValues(old[field]).sort()) === JSON.stringify(affiliateTagValues(rule[field]).sort()));
    if (unchanged) continue; // Existing legacy overlaps are not silently reassigned by an unrelated edit.
    const conflict = after.find(other => other.id !== rule.id && other.userId !== rule.userId && affiliateRulesOverlap(rule, other));
    if (conflict) throw new HttpError(409, 'These tags overlap an assignment belonging to another affiliate. Choose a different tracking combination.');
  }
};
