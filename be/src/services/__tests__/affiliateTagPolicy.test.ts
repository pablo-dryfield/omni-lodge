import { affiliateRulesOverlap, validateAffiliateRuleChanges } from '../affiliateTagPolicy';
const rule = (id: string, userId: number, source: string | null, medium: string | null = 'affiliate', campaign: string | null = 'instagram') =>
  ({ id, userId, utmSource: source, utmMedium: medium, utmCampaign: campaign });
describe('affiliate assignment ownership', () => {
  it('allows new tags and shared labels when the complete assignments remain distinct', () => {
    expect(() => validateAffiliateRuleChanges([rule('a',1,'alice')],[rule('a',1,'alice'),rule('b',2,'brand-new-tag')])).not.toThrow();
    expect(affiliateRulesOverlap(rule('a',1,'alice'),rule('b',2,'bob'))).toBe(false);
  });
  it('rejects case-insensitive collisions and wildcard overlaps across affiliates', () => {
    expect(() => validateAffiliateRuleChanges([rule('a',1,'Alice')],[rule('a',1,'Alice'),rule('b',2,' alice ')])).toThrow('another affiliate');
    expect(() => validateAffiliateRuleChanges([rule('a',1,'alice',null,null)],[rule('a',1,'alice',null,null),rule('b',2,'alice')])).toThrow('another affiliate');
  });
  it('detects overlap within a comma-separated legacy rule', () => {
    expect(affiliateRulesOverlap(rule('a',1,'Alice, Bob'),rule('b',2,'bob'))).toBe(true);
  });
  it('permits multiple links for the same owner without transferring attribution', () => {
    expect(() => validateAffiliateRuleChanges([rule('a',1,'alice')],[rule('a',1,'alice'),rule('b',1,'alice')])).not.toThrow();
  });
  it('preserves untouched legacy overlaps while blocking an expansion of their ownership', () => {
    const before=[rule('a',1,'alice',null,null),rule('b',2,'alice')];
    expect(() => validateAffiliateRuleChanges(before,before)).not.toThrow();
    expect(() => validateAffiliateRuleChanges(before,[...before,rule('c',3,'alice')])).toThrow('another affiliate');
  });
  it('rejects duplicated IDs and empty assignments', () => {
    expect(() => validateAffiliateRuleChanges([],[rule('a',1,'alice'),rule('a',2,'bob')])).toThrow('unique ID');
    expect(() => validateAffiliateRuleChanges([],[rule('a',1,null,null,null)])).toThrow('at least one');
  });
});
