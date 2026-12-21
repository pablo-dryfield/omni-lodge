import { buildDatedGuideRateLookup, validateGuideRateDates, type GuideRateComponent } from '../datedGuideCommissionService.js';
import { filterCompensationEligibilityDates, resolveCompensationEligibilityPolicy,
  validateCompensationEligibilityPolicy } from '../compensationEligibilityPolicyService.js';

const config = (rate: number, productIds: Array<number | null>) => ({ defaultRate: null,
  entries: productIds.map(productId => ({ productId, rate })) });
const assignment = (id: number, rate: number, start: string, end: string | null) => ({ id,
  isActive: true, effectiveStart: start, effectiveEnd: end, config: config(rate, [28, 31, null]) });
const components: GuideRateComponent[] = [
  { config: config(12, [29]), assignments: [] },
  { config: config(0, [32]), assignments: [] },
  { config: { ...config(17.86, [32]), effectiveEnd: '2025-12-31' }, assignments: [] },
  { config: config(6, [28, 31, null]), assignments: [assignment(3, 7, '2027-01-01', null),
    assignment(2, 0, '2026-12-31', '2026-12-31')] },
];
it.each([['2025-12-31', 6, 17.86], ['2026-12-30', 6, 0], ['2026-12-31', 0, 0],
  ['2027-01-01', 7, 0], ['2027-02-01', 7, 0]])('uses the experience date%s for regular=%s and NYE=%s', (date, regular, nye) => {
  const lookup = buildDatedGuideRateLookup(components, date, 6);
  expect(lookup.ratesByProduct.get('28')).toBe(regular);
  expect(lookup.ratesByProduct.get('31')).toBe(regular);
  expect(lookup.ratesByProduct.get('__null__')).toBe(regular);
  expect(lookup.ratesByProduct.get('32')).toBe(nye);
  expect(lookup.ratesByProduct.get('29')).toBe(12);
  expect(lookup.defaultRate).toBe(6);
});
it('preserves undated legacy order and ignores inactive/future overrides', () => {
  const source = [{ config: { defaultRate: 6, entries: [] }, assignments: [
    { ...assignment(1, 8, '2027-01-01', null), isActive: false },
    { ...assignment(2, 9, '2028-01-01', null) },
  ] }];
  expect(buildDatedGuideRateLookup(source, '2027-01-01', 6).ratesByProduct.has('28')).toBe(false);
  expect(buildDatedGuideRateLookup([{ config: config(6, [28]), assignments: [] },
    { config: config(8, [28]), assignments: [] }], '2026-12-31', 6).ratesByProduct.get('28')).toBe(8);
});
it('rejects invalid rate dates and inverted windows', () => {
  expect(validateGuideRateDates({ effectiveStart: '2027-02-30' })).not.toBeNull();
  expect(validateGuideRateDates({ effectiveStart: '2027-01-02', effectiveEnd: '2027-01-01' })).not.toBeNull();
  expect(validateGuideRateDates({ effectiveStart: '2027-01-01' })).toBeNull();
  expect(() => buildDatedGuideRateLookup(components, '2027-02-30', 6)).toThrow();
});
it('excludes user1 from role-based fees while preserving both assistant-manager entitlements', () => {
  const index = new Map([1, 10, 11].map(id => [id, new Set(['2026-12-31'])]));
  const policy = resolveCompensationEligibilityPolicy({ eligibility: { excludedUserIds: [1] } }, {});
  const result = filterCompensationEligibilityDates(index, policy);
  expect([...result.keys()]).toEqual([10, 11]);
  expect(index.has(1)).toBe(true);
  expect([...result.get(10)!]).toEqual(['2026-12-31']);
  expect(filterCompensationEligibilityDates(index, resolveCompensationEligibilityPolicy({}, {}))).toEqual(index);
});
it('rejects malformed exclusions and permits a deliberate assignment override', () => {
  for (const eligibility of [null, [], { excludedUserIds: [-1] }, { excludedUserIds: ['1'] }]) {
    expect(validateCompensationEligibilityPolicy({ eligibility })).not.toBeNull();
  }
  expect(resolveCompensationEligibilityPolicy({ eligibility: { excludedUserIds: [1] } },
    { eligibility: { excludedUserIds: [] } }).excludedUserIds).toEqual([]);
});
