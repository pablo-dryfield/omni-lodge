export type GroupProduct = { id: number; name: string; isActive?: boolean };
export type GroupPromotion = {
  id: number;
  isPersonalRecovery?: boolean;
  code: string;
  type: "percentage" | "fixed";
  value: number;
  currency: string | null;
  applicationBasis?: "booking" | "person";
  discountScope?: "tour" | "tour_and_addons";
  isActive: boolean;
  productIds: number[];
  minSubtotal: number;
  maxRedemptions: number | null;
  redemptionCount: number;
  validFrom: string | null;
  validTo: string | null;
};
export type ProductGroup = { key: string; name: string; productIds: number[]; enabled: boolean };
export type GuestRule = { minGuests: number; maxGuests: number | null; groupKey: string };
export type GroupConfig = {
  version: number;
  groups: ProductGroup[];
  defaultGroupKey: string | null;
  successRules: GuestRule[];
  emailDefaultGroupKey: string | null;
  emailRules: GuestRule[];
  successPromotionId: number | null;
  emailPromotionId: number | null;
};

export const placements = [
  { id: "page", label: "Success page", fallback: "defaultGroupKey", rules: "successRules", promotion: "successPromotionId" },
  { id: "email", label: "Confirmation email", fallback: "emailDefaultGroupKey", rules: "emailRules", promotion: "emailPromotionId" },
] as const;
export type Placement = (typeof placements)[number];

export function withPlacementDefaults(config: GroupConfig): GroupConfig {
  // An older configuration must never inherit another placement's groups or discounts.
  return {
    ...config,
    emailDefaultGroupKey: config.emailDefaultGroupKey ?? null,
    emailRules: config.emailRules ?? [],
    successPromotionId: config.successPromotionId ?? null,
    emailPromotionId: config.emailPromotionId ?? null,
  };
}

// Once assigned, keys stay stable across renames so other pages can keep using them.
export function newGroupKey(name: string, groups: ProductGroup[]): string {
  const slug = name.trim().toLowerCase().normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "").replace(/ł/g, "l")
    .replace(/[^a-z0-9]+/g, "-").slice(0, 60).replace(/^-|-$/g, "") || "group";
  const used = new Set(groups.map(group => group.key));
  let key = slug;
  for (let n = 2; used.has(key); n++) key = slug + "-" + n;
  return key;
}

export function groupForGuests(config: GroupConfig, placement: Placement, guests: number) {
  const rule = config[placement.rules].find(({ minGuests, maxGuests }) =>
    guests >= minGuests && (maxGuests === null || guests <= maxGuests));
  return config.groups.find(group => group.enabled && group.key === (rule?.groupKey ?? config[placement.fallback]));
}

export function groupError(config: GroupConfig): string | null {
  const names = new Set<string>();
  for (const group of config.groups) {
    const name = group.name.trim().toLowerCase();
    if (!name) return "Enter a name for every group.";
    if (names.has(name)) return "Each group needs a different name.";
    names.add(name);
  }
  for (const placement of placements) {
    const error = placementError(config, placement);
    if (error) return `Check the ${placement.label} tab. ${error}`;
  }
  return null;
}

export function placementError(config: GroupConfig, placement: Placement): string | null {
  const enabled = new Set(config.groups.filter(group => group.enabled).map(group => group.key));
  const fallback = config[placement.fallback];
  if (fallback !== null && !enabled.has(fallback)) {
    return "Choose an enabled default group or turn the default off.";
  }
  let previousEnd = 0;
  for (const rule of [...config[placement.rules]].sort((a, b) => a.minGuests - b.minGuests)) {
    if (!enabled.has(rule.groupKey)) return "Choose an enabled group for each guest range.";
    const { minGuests, maxGuests } = rule;
    if (!Number.isInteger(minGuests) || minGuests < 1 || minGuests > 10000
      || (maxGuests !== null && (!Number.isInteger(maxGuests) || maxGuests < minGuests || maxGuests > 10000))) {
      return "Use whole guest counts from 1 to 10,000. The maximum must be at least the minimum.";
    }
    if (minGuests <= previousEnd) return "Guest ranges overlap. Each guest count can match only one group.";
    previousEnd = maxGuests ?? Infinity;
  }
  return null;
}
