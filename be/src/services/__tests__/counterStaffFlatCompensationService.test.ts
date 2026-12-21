import {
  calculateCounterStaffFlatEarnings,
  counterStaffFlatPolicy,
  replacesCounterGuideCommission,
  validateCounterStaffFlatConfig,
  type CounterStaffFlatComponent,
  type CounterStaffFlatCounter,
} from '../counterStaffFlatCompensationService.js';

const guide: CounterStaffFlatComponent = { id: 20, calculationMethod: 'flat', config: {
  counterStaffFlat: { productIds: [32], roles: ['guide'], excludedUserIds: [1],
    excludedRoles: ['assistant_manager'], replaceGuideCommission: true },
}, assignments: [{ id: 30, targetScope: 'global', isActive: true,
  effectiveStart: '2026-12-31', effectiveEnd: '2026-12-31', baseAmount: '400.00' }] };
const leading: CounterStaffFlatComponent = { id: 21, calculationMethod: 'flat', config: {
  counterStaffFlat: { productIds: [32], roles: ['assistant_manager'], excludedUserIds: [1] },
}, assignments: [{ id: 31, targetScope: 'global', isActive: true,
  effectiveStart: '2026-12-31', effectiveEnd: '2026-12-31', baseAmount: '200.00' }] };
const counter: CounterStaffFlatCounter = { id: 900, date: '2026-12-31', productId: 32,
  productName: 'NYE Pub Crawl', status: 'final', customers: 50, staff: [
    { userId: 10, role: 'guide' }, { userId: 11, role: 'guide' },
    { userId: 12, role: 'assistant_manager' }, { userId: 1, role: 'assistant_manager' },
  ] };

it('replaces only the dated product pool, preserving last year and other activities', () => {
  expect(replacesCounterGuideCommission([guide], 32, '2026-12-31')).toBe(true);
  for (const date of ['2025-12-31', '2026-12-30', '2027-01-01']) {
    expect(replacesCounterGuideCommission([guide], 32, date)).toBe(false);
  }
  expect(replacesCounterGuideCommission([guide], 28, '2026-12-31')).toBe(false);
  expect(replacesCounterGuideCommission([guide], null, '2026-12-31')).toBe(false);
  expect(replacesCounterGuideCommission([{ ...guide, assignments: [] }], 32, '2026-12-31')).toBe(false);
  expect(replacesCounterGuideCommission([{ ...guide, assignments: [{ ...guide.assignments![0], isActive: false }] }], 32, '2026-12-31')).toBe(false);
});

it.each([1, 50, 999])('pays each recorded guide400 and assistant200 with %s guests, excluding the managing user', customers => {
  const result = calculateCounterStaffFlatEarnings([guide, leading], [{ ...counter, customers }], new Map());
  expect(result.get(30)?.get(10)).toEqual([{ date: '2026-12-31', amount: 400,
    counterId: 900, productId: 32, productName: 'NYE Pub Crawl' }]);
  expect(result.get(30)?.get(11)?.[0].amount).toBe(400);
  expect(result.get(30)?.has(12)).toBe(false);
  expect(result.get(31)?.get(12)?.[0].amount).toBe(200);
  expect(result.get(30)?.has(1)).toBe(false);
  expect(result.get(31)?.has(1)).toBe(false);
});

it('pays once across both start times and repeated staff rows, regardless of counter order', () => {
  const second = { ...counter, id: 901, staff: [...counter.staff, counter.staff[0]] };
  const result = calculateCounterStaffFlatEarnings([guide, leading], [second, counter], new Map());
  expect(result.get(30)?.get(10)).toHaveLength(1);
  expect(result.get(30)?.get(10)?.[0].counterId).toBe(900);
  expect(result.get(31)?.get(12)).toHaveLength(1);
});

it('gives an assistant200 total if recorded as guide on one counter and assistant on another', () => {
  const second = { ...counter, id: 901, staff: [{ userId: 10, role: 'assistant_manager' }] };
  const result = calculateCounterStaffFlatEarnings([guide, leading], [counter, second], new Map());
  expect(result.get(30)?.has(10)).toBe(false);
  expect(result.get(31)?.get(10)?.[0].amount).toBe(200);
});

it.each([
  { ...counter, status: 'draft' }, { ...counter, customers: 0 },
  { ...counter, productId: 28 }, { ...counter, date: '2025-12-31' },
  { ...counter, date: '2027-01-01' }, { ...counter, staff: [] },
])('does not award flat earnings for an ineligible counter %#', ineligible => {
  const result = calculateCounterStaffFlatEarnings([guide, leading], [ineligible], new Map());
  expect([...result.values()].every(byUser => byUser.size === 0)).toBe(true);
});

it('does not treat an undated assignment as a standing flat entitlement', () => {
  const undated = { ...guide, assignments: [{ ...guide.assignments![0], effectiveEnd: null }] };
  expect(replacesCounterGuideCommission([undated], 32, '2026-12-31')).toBe(false);
  expect(calculateCounterStaffFlatEarnings([undated], [counter], new Map()).get(30)?.size).toBe(0);
});

it('requires explicit eligibility for non-global scopes and never invents missing history', () => {
  const scoped = { ...guide, assignments: [{ ...guide.assignments![0], targetScope: 'staff_type' }] };
  expect(calculateCounterStaffFlatEarnings([scoped], [counter], new Map()).size).toBe(0);
  const eligibility = new Map([[30, new Map([[10, new Set(['2026-12-31'])]])]]);
  expect([...calculateCounterStaffFlatEarnings([scoped], [counter], eligibility).get(30)!.keys()]).toEqual([10]);
});

it('leaves legacy components unchanged and rejects malformed new policies', () => {
  expect(counterStaffFlatPolicy({ id: 17, calculationMethod: 'per_unit', config: {
    guideCommission: { products: [{ productId: 32, rate: 17.86 }] },
  } })).toBeNull();
  expect(validateCounterStaffFlatConfig({})).toBeNull();
  for (const policy of [null, [], { productIds: [], roles: ['guide'] },
    { productIds: [32], roles: ['owner'] }, { productIds: [32], roles: ['guide'], excludedUserIds: [-1] },
    { productIds: [32], roles: ['guide'], excludedRoles: ['owner'] },
    { productIds: [32], roles: ['guide'], replaceGuideCommission: 'yes' }]) {
    expect(validateCounterStaffFlatConfig({ counterStaffFlat: policy })).not.toBeNull();
  }
  expect(() => counterStaffFlatPolicy({ ...guide, calculationMethod: 'per_unit' })).toThrow(/flat calculation/);
  expect(() => calculateCounterStaffFlatEarnings([{ ...guide, assignments: [{ ...guide.assignments![0], baseAmount: -1 }] }], [counter], new Map())).toThrow(/non-negative/);
});
