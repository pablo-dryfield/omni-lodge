import { emailGroupFor, parseProductGroups, publicProductGroups, successGroupFor } from '../productGroups.js';

const group = { name: 'Recommended', key: 'recommended', productIds: [48, 34, 29, 30], enabled: true };
const other = { name: 'After purchase', key: 'after-purchase', productIds: [30, 34], enabled: true };
const rule = { minGuests: 8, maxGuests: null, groupKey: other.key };
const config = { version: 1, groups: [group, other], successRules: [rule], defaultGroupKey: group.key };

test('optional promotion pair is independent of group ranges and never exposed by the public feed', () => {
  const disabled = { successPromotionId: null, emailPromotionId: null };
  expect(parseProductGroups(config)).toMatchObject(disabled);
  const assigned = parseProductGroups({ ...config, successPromotionId: 1, emailPromotionId: 2147483647,
    emailRules: [rule], emailDefaultGroupKey: other.key });
  expect(parseProductGroups(config, assigned)).toEqual(assigned);
  expect(parseProductGroups({ ...config, ...disabled }, assigned)).toEqual({ ...assigned, ...disabled });
  expect(publicProductGroups(assigned, new Set(group.productIds))).toEqual(config);
});

test.each([
  { successPromotionId: null }, { emailPromotionId: 2 },
  { successPromotionId: undefined, emailPromotionId: null }, { successPromotionId: null, emailPromotionId: 0 },
  { successPromotionId: -1, emailPromotionId: 1 }, { successPromotionId: 1, emailPromotionId: '23' },
  { successPromotionId: 3.2, emailPromotionId: 3 }, { successPromotionId: 3, emailPromotionId: 2147483648 },
])('rejects partial or malformed placement promotions %#', patch => {
  expect(() => parseProductGroups({ ...config, ...patch })).toThrow();
});

test('legacy input starts with email off and both placements can independently target the same guests', () => {
  const old = parseProductGroups(config);
  expect(emailGroupFor(old, 8)).toBeNull();
  const settings = parseProductGroups({
    ...config, emailDefaultGroupKey: other.key,
    emailRules: [{ ...rule, maxGuests: 12, groupKey: group.key }],
  });
  for (const n of [8, 12]) {
    expect(emailGroupFor(settings, n)).toEqual(group);
    expect(successGroupFor(settings, n)).toEqual(other);
  }
  for (const n of [2, 13]) expect(emailGroupFor(settings, n)).toEqual(other);
  expect(successGroupFor(settings, 2)).toEqual(group);
  expect(publicProductGroups(settings, new Set(group.productIds))).toEqual(config);
  expect(parseProductGroups(config, settings)).toEqual(settings);
  const off = parseProductGroups({ ...settings, emailRules: [], emailDefaultGroupKey: null }, settings);
  expect(emailGroupFor(off, 8)).toBeNull();
  expect(successGroupFor(off, 8)).toEqual(other);
});

test('email placement rejects incomplete, overlapping, missing, or disabled assignments', () => {
  const active = { ...config, emailDefaultGroupKey: null, emailRules: [rule] };
  expect(() => parseProductGroups({ ...config, emailDefaultGroupKey: null })).toThrow();
  expect(() => parseProductGroups({ ...config, emailRules: [] })).toThrow();
  expect(() => parseProductGroups({ ...active, emailDefaultGroupKey: 'missing' })).toThrow();
  expect(() => parseProductGroups({ ...active, emailRules: [rule, { ...rule, minGuests: 1, maxGuests: 8 }] })).toThrow();
  expect(() => parseProductGroups({ ...active, successRules: [], groups: [group, { ...other, enabled: false }] })).toThrow();
  expect(() => parseProductGroups({ ...config, successRules: [], groups: [group] }, parseProductGroups(active))).toThrow();
});

test('ordered groups can share products, rename labels and resolve inclusive rules before the default', () => {
  const ranges = [rule, { minGuests: 2, maxGuests: 4, groupKey: other.key }];
  const parsed = parseProductGroups({ ...config, groups: [group, { ...other, name: ' After booking ' }], successRules: ranges });
  expect(parsed.groups[1]).toEqual({ ...other, name: 'After booking' });
  expect(parsed.successRules).toEqual(ranges);
  for (const n of [1, 5, 7]) expect(successGroupFor(parsed, n)).toEqual(group);
  for (const n of [2, 4, 8, 999]) expect(successGroupFor(parsed, n)?.key).toBe(other.key);
});

test('the public projection exposes only enabled groups and active product IDs, keeping the configured order', () => {
  const parsed = parseProductGroups({ ...config, groups: [...config.groups,
    { ...group, enabled: false, key: 'draft', name: 'Draft' }] });
  const result = publicProductGroups(parsed, new Set([30, 48, 34]));
  expect(result.groups.map(item => item.productIds)).toEqual([[48, 34, 30], [30, 34]]);
  expect(result.groups.map(item => item.key)).toEqual([group.key, other.key]);
  expect(parsed.groups[0].productIds).toEqual([48, 34, 29, 30]);
});

test('disabled default, no groups, and deliberate empty placements stay empty', () => {
  const off = parseProductGroups({ version: 9, groups: [], successRules: [], defaultGroupKey: null });
  expect(successGroupFor(off, 4)).toBeNull();
  const noDefault = parseProductGroups({ ...config, defaultGroupKey: null });
  expect(successGroupFor(noDefault, 2)).toBeNull();
  expect(successGroupFor(noDefault, 8)).toEqual(other);
  expect(successGroupFor(publicProductGroups(noDefault, new Set()), 8)?.productIds).toEqual([]);
});

test.each([
  { version: 0 }, { version: 1.5 }, { actor: 2 }, { groups: null },
  { groups: [group, { ...other, key: group.key }] }, { groups: [group, { ...other, name: ' recommended ' }] },
  { groups: [{ ...group, enabled: false }, other] }, { groups: [group, { ...other, enabled: false }] },
  { groups: [{ ...group, name: '' }, other] }, { groups: [{ ...group, name: '<img>' }, other] },
  { groups: [{ ...group, productIds: [34, 34] }, other] }, { groups: [{ ...group, productIds: ['34'] }, other] },
  { groups: [{ ...group, unexpected: 123 }, other] }, { groups: [{ ...group, enabled: 'yes' }, other] },
  { defaultGroupKey: 'none' }, { successRules: [{ ...rule, groupKey: 'missing' }] },
  { successRules: [rule, { ...rule, minGuests: 3, maxGuests: 8 }] },
  { successRules: [{ ...rule, minGuests: 4 }, rule] },
  { successRules: [{ ...rule, minGuests: 0 }] }, { successRules: [{ ...rule, maxGuests: 7 }] },
  { successRules: [{ ...rule, minGuests: 2.5 }] }, { successRules: [{ ...rule, maxGuests: '100' }] },
])('rejects invalid group settings %#', patch => {
  expect(() => parseProductGroups({ ...config, ...patch })).toThrow();
});
