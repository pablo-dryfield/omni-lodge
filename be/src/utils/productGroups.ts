import HttpError from '../errors/HttpError.js';

export type ProductGroup = {
  key: string;
  name: string;
  productIds: number[];
  enabled: boolean;
};

export type SuccessRule = { minGuests: number; maxGuests: number | null; groupKey: string };

export type ProductGroups = {
  version: number;
  groups: ProductGroup[];
  successRules: SuccessRule[];
  defaultGroupKey: string | null;
};

export type ProductGroupSettings = ProductGroups & {
  emailRules: SuccessRule[];
  emailDefaultGroupKey: string | null;
  successPromotionId?: number | null;
  emailPromotionId?: number | null;
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new HttpError(400, message);
}

function fields(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  check(value && typeof value === 'object' && !Array.isArray(value)
    && keys.length === Object.keys(value).length
    && keys.every(key => Object.prototype.hasOwnProperty.call(value, key)), 'Unexpected product group fields.');
}

const positiveInteger = (value: unknown, max: number): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= max;

export function hasEmailPlacement(input: unknown): boolean {
  return input !== null && typeof input === 'object'
    && (Object.hasOwn(input, 'emailRules') || Object.hasOwn(input, 'emailDefaultGroupKey'));
}

export function parseProductGroups(input: unknown, previous?: ProductGroupSettings): ProductGroupSettings {
  const withEmail = hasEmailPlacement(input);
  const withPromotions = input !== null && typeof input === 'object'
    && (Object.hasOwn(input, 'successPromotionId') || Object.hasOwn(input, 'emailPromotionId'));
  const required = ['version', 'groups', 'successRules', 'defaultGroupKey'];
  if (withEmail) required.push('emailRules', 'emailDefaultGroupKey');
  if (withPromotions) required.push('successPromotionId', 'emailPromotionId');
  fields(input, required);
  const { version, groups, successRules, defaultGroupKey } = input;
  const emailRules = withEmail ? input.emailRules : previous?.emailRules ?? [];
  const emailDefaultGroupKey = withEmail ? input.emailDefaultGroupKey : previous?.emailDefaultGroupKey ?? null;
  const successPromotionId = withPromotions ? input.successPromotionId : previous?.successPromotionId ?? null;
  const emailPromotionId = withPromotions ? input.emailPromotionId : previous?.emailPromotionId ?? null;
  check(successPromotionId === null || positiveInteger(successPromotionId, 2147483647),
    'Select a success page promotion or turn it off.');
  check(emailPromotionId === null || positiveInteger(emailPromotionId, 2147483647),
    'Select a confirmation email promotion or turn it off.');
  check(positiveInteger(version, 2147483646), 'A valid group version is required.');
  check(Array.isArray(groups) && groups.length <= 100, 'Choose up to 100 groups.');

  const enabled = new Set<string>();
  const names = new Set<string>();
  const keys = new Set<string>();
  const parsedGroups = groups.map((group: unknown): ProductGroup => {
    fields(group, ['key', 'name', 'enabled', 'productIds']);
    const { key, name, productIds } = group;
    check(typeof key === 'string' && key.length <= 64 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(key)
      && !keys.has(key), 'Group keys must be unique lowercase slugs up to 64 characters.');
    check(typeof name === 'string' && name.trim().length > 0 && name.trim().length <= 80
      && !/[\u0000-\u001f\u007f<>]/.test(name), 'Use a plain group name up to 80 characters.');
    const label = name.trim().normalize('NFC');
    check(!names.has(label.toLowerCase()), 'Group names must be unique.');
    check(typeof group.enabled === 'boolean', 'Choose whether the group is enabled.');
    check(Array.isArray(productIds) && productIds.length <= 100
      && productIds.every(id => positiveInteger(id, 2147483647))
      && new Set(productIds).size === productIds.length, 'Choose up to 100 distinct products per group.');
    names.add(label.toLowerCase());
    keys.add(key);
    if (group.enabled) enabled.add(key);
    return { key, name: label, enabled: group.enabled, productIds };
  });

  check(defaultGroupKey === null || (typeof defaultGroupKey === 'string' && enabled.has(defaultGroupKey)),
    'Select an enabled default group or turn the default off.');
  check(emailDefaultGroupKey === null || (typeof emailDefaultGroupKey === 'string' && enabled.has(emailDefaultGroupKey)),
    'Select an enabled confirmation email group or turn the email default off.');
  return {
    version, groups: parsedGroups, defaultGroupKey, emailDefaultGroupKey, successPromotionId, emailPromotionId,
    successRules: parseRules(successRules, enabled, 'success page'),
    emailRules: parseRules(emailRules, enabled, 'confirmation email'),
  };
}

function parseRules(input: unknown, enabled: ReadonlySet<string>, placement: string): SuccessRule[] {
  check(Array.isArray(input) && input.length <= 100, `Choose up to 100 guest ranges for the ${placement}.`);
  const rules = input.map((rule: unknown): SuccessRule => {
    fields(rule, ['minGuests', 'maxGuests', 'groupKey']);
    const { minGuests, maxGuests, groupKey } = rule;
    check(positiveInteger(minGuests, 10000)
      && (maxGuests === null || (positiveInteger(maxGuests, 10000) && maxGuests >= minGuests)),
    'Choose a guest range from 1 to 10,000, or leave the upper limit open.');
    check(typeof groupKey === 'string' && enabled.has(groupKey), `Each ${placement} range needs an enabled group.`);
    return { minGuests, maxGuests, groupKey };
  });
  const ordered = [...rules].sort((a, b) => a.minGuests - b.minGuests);
  for (let i = 1; i < ordered.length; i++) {
    check(ordered[i].minGuests > (ordered[i - 1].maxGuests ?? Infinity), `Guest ranges cannot overlap on the ${placement}.`);
  }
  return rules;
}

export function publicProductGroups(config: ProductGroups, activeIds: ReadonlySet<number>): ProductGroups {
  return {
    version: config.version,
    groups: config.groups.filter(group => group.enabled).map(group => ({
      key: group.key, name: group.name, enabled: true,
      productIds: group.productIds.filter(id => activeIds.has(id)),
    })),
    successRules: config.successRules,
    defaultGroupKey: config.defaultGroupKey,
  };
}

function groupFor(groups: ProductGroup[], rules: SuccessRule[], fallback: string | null, guests: number): ProductGroup | null {
  const match = rules.find(rule =>
    guests >= rule.minGuests && (rule.maxGuests === null || guests <= rule.maxGuests));
  const key = match?.groupKey ?? fallback;
  return groups.find(group => group.enabled && group.key === key) ?? null;
}

export function successGroupFor(config: ProductGroups, guests: number): ProductGroup | null {
  return groupFor(config.groups, config.successRules, config.defaultGroupKey, guests);
}

export function emailGroupFor(config: ProductGroupSettings, guests: number): ProductGroup | null {
  return groupFor(config.groups, config.emailRules, config.emailDefaultGroupKey, guests);
}
