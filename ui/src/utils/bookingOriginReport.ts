import type { RevenueBookingRow } from '../components/bookings/RevenueBookingsTable';

export const ORIGIN_FIELDS = [
  { key: 'utmSource', label: 'Source' },
  { key: 'utmMedium', label: 'Medium' },
  { key: 'utmCampaign', label: 'Campaign' },
  { key: 'utmTerm', label: 'Term' },
  { key: 'utmContent', label: 'Content' },
  { key: 'discountCode', label: 'Discount Code' },
] as const;
export type OriginField = typeof ORIGIN_FIELDS[number]['key'];
export type OriginGroupField = OriginField | 'origin' | 'recordedOrigin';
export type OriginRule = {
  id: string;
  name: string;
  enabled: boolean;
  match: 'all' | 'any';
  caseSensitive: boolean;
  conditions: Array<{ field: OriginField; values: string[] }>;
};
export type ResolvedOrigin = { id: string; label: string; rule?: OriginRule };
export type OriginMoney = Record<string, number>;
export type OriginFilters = {
  values: Partial<Record<OriginField, string[]>>;
  match: 'all' | 'any';
  statuses: string[];
  currencies: string[];
};
export type OriginSelection = {
  filters: OriginFilters;
  group?: Partial<Record<OriginField, string | null>>;
  currency?: string;
  origin?: { id: string; label: string; rules: OriginRule[] };
  recordedOrigin?: { id: string; label: string };
  origins?: { ids: string[]; labels: string[]; rules: OriginRule[] };
};
export type OriginTotals = {
  bookings: number;
  guests: number;
  cancelled: number;
  revenue: OriginMoney;
  discounts: OriginMoney;
  processingFees: OriginMoney;
  missingProcessingFees: number;
  platformCommissions: OriginMoney;
  missingPlatformCommissions: number;
  tips: OriginMoney;
  refunded: OriginMoney;
};
export type OriginGroup = OriginTotals & {
  key: string;
  dimensions: Partial<Record<OriginField, string | null>>;
  currency: string;
  origin: ResolvedOrigin;
  recordedOrigin: ResolvedOrigin;
};

export const emptyOriginFilters = (): OriginFilters => ({ values: {}, match: 'all', statuses: [], currencies: [] });
export const cloneOriginFilters = (filters: OriginFilters): OriginFilters => ({ ...filters,
  values: Object.fromEntries(Object.entries(filters.values).map(([field, values]) => [field, [...(values ?? [])]])),
  statuses: [...filters.statuses], currencies: [...filters.currencies] });
export const cloneOriginRules = (rules: readonly OriginRule[]): OriginRule[] => rules.map(rule => ({ ...rule,
  conditions: rule.conditions.map(condition => ({ ...condition, values: [...condition.values] })) }));
export const originValue = (row: RevenueBookingRow, field: OriginField): string | null => String(row[field] ?? '').trim() || null;
// JSON encoding keeps a missing value distinct from any literal UTM/coupon string.
export const originValueKey = (value: string | null): string => JSON.stringify(value);
export const originValueLabel = (value: string | null): string => value ?? 'Not recorded';
export const originCurrency = (value: unknown, fallback = 'PLN'): string => String(value ?? '').trim().toUpperCase() || fallback;
export const roundOriginMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;
const amount = (value: unknown): number => Number.isFinite(Number(value)) ? Number(value) : 0;
const cancelled = (row: RevenueBookingRow): boolean => ['cancelled', 'canceled'].includes(row.status.toLowerCase());

export const uniqueOriginBookings = (rows: readonly RevenueBookingRow[]): RevenueBookingRow[] =>
  [...new Map(rows.map(row => [String(row.bookingId), row])).values()];

export function matchesOriginRule(row: RevenueBookingRow, rule: OriginRule): boolean {
  if (!rule.enabled || !rule.conditions.length) return false;
  const normalize = (value: string) => rule.caseSensitive ? value.trim() : value.trim().normalize('NFKC').toLowerCase();
  const comparisons = rule.conditions.map(condition => {
    const actual = originValue(row, condition.field);
    return actual !== null && condition.values.some(value => normalize(value) === normalize(actual));
  });
  return rule.match === 'any' ? comparisons.some(Boolean) : comparisons.every(Boolean);
}

export function resolveBookingOrigin(row: RevenueBookingRow, rules: readonly OriginRule[]): ResolvedOrigin {
  // Exactly one bucket per booking, even when it matches both routes or multiple rules.
  const rule = rules.find(candidate => matchesOriginRule(row, candidate));
  if (rule) return { id: `rule:${rule.id}`, label: rule.name, rule };
  const source = originValue(row, 'utmSource');
  if (source !== null) return { id: `source:${originValueKey(source)}`, label: source };
  const discount = originValue(row, 'discountCode');
  if (discount !== null) return { id: `discount:${originValueKey(discount)}`, label: `Discount: ${discount}` };
  return { id: 'unattributed', label: 'Not recorded' };
}

export const describeOriginRule = (rule: OriginRule): string => rule.conditions.map(condition => {
  const label = ORIGIN_FIELDS.find(field => field.key === condition.field)?.label ?? condition.field;
  return `${label} = ${condition.values.join(' or ')}`;
}).join(rule.match === 'any' ? ' OR ' : ' AND ');

export function matchesOriginSelection(row: RevenueBookingRow, selection: OriginSelection): boolean {
  const { filters, group, currency } = selection;
  if (filters.statuses.length && !filters.statuses.includes(row.status)) return false;
  const rowCurrency = originCurrency(row.currency);
  if (filters.currencies.length && !filters.currencies.includes(rowCurrency)) return false;
  if (currency && rowCurrency !== currency) return false;
  if (selection.origin && resolveBookingOrigin(row, selection.origin.rules).id !== selection.origin.id) return false;
  if (selection.recordedOrigin && resolveBookingOrigin(row, []).id !== selection.recordedOrigin.id) return false;
  if (selection.origins?.ids.length
    && !selection.origins.ids.includes(resolveBookingOrigin(row, []).id)
    && !selection.origins.ids.includes(resolveBookingOrigin(row, selection.origins.rules).id)) return false;
  if (group && ORIGIN_FIELDS.some(({ key }) => Object.prototype.hasOwnProperty.call(group, key)
    && originValue(row, key) !== group[key])) return false;
  const comparisons = ORIGIN_FIELDS.filter(({ key }) => filters.values[key]?.length)
    .map(({ key }) => filters.values[key]!.includes(originValueKey(originValue(row, key))));
  return comparisons.length === 0 || (filters.match === 'any' ? comparisons.some(Boolean) : comparisons.every(Boolean));
}

export function selectOriginBookings(rows: readonly RevenueBookingRow[], selection: OriginSelection): RevenueBookingRow[] {
  return uniqueOriginBookings(rows).filter(row => matchesOriginSelection(row, selection));
}

const emptyTotals = (): OriginTotals => ({ bookings: 0, guests: 0, cancelled: 0,
  revenue: {}, discounts: {}, processingFees: {}, missingProcessingFees: 0,
  platformCommissions: {}, missingPlatformCommissions: 0, tips: {}, refunded: {} });
const addMoney = (totals: OriginMoney, currency: string, value: unknown) => {
  // Accumulate in minor units to keep displayed groups and overall totals consistent.
  totals[currency] = roundOriginMoney((Math.round((totals[currency] ?? 0) * 100) + Math.round(amount(value) * 100)) / 100);
};
function addBooking(totals: OriginTotals, row: RevenueBookingRow) {
  const currency = originCurrency(row.currency);
  totals.bookings += 1;
  if (cancelled(row)) totals.cancelled += 1;
  else {
    totals.guests += Math.max(0, Math.round(amount(row.guests)));
    // Share the Summary's commission-adjusted booking base. Supplier commissions
    // already included in that base must not be subtracted a second time.
    addMoney(totals.revenue, currency, row.revenueAfterCommission ?? row.revenue);
    if (row.platformCommission == null) totals.missingPlatformCommissions += 1;
    else addMoney(totals.platformCommissions, currency, row.platformCommission);
  }
  addMoney(totals.discounts, currency, row.discountAmount);
  addMoney(totals.tips, currency, row.tipAmount);
  if (row.processingFee == null) totals.missingProcessingFees += 1;
  else addMoney(totals.processingFees, originCurrency(row.processingFeeCurrency, currency), row.processingFee);
  addMoney(totals.refunded, originCurrency(row.refundedCurrency, currency), row.refundedAmount);
}

export function buildOriginReport(rows: readonly RevenueBookingRow[], fields: readonly OriginGroupField[], rules: readonly OriginRule[] = []) {
  const totals = emptyTotals();
  const groups = new Map<string, OriginGroup>();
  const dimensions = [...new Set(fields)];
  for (const row of uniqueOriginBookings(rows)) {
    const currency = originCurrency(row.currency);
    const origin = resolveBookingOrigin(row, rules);
    const recordedOrigin = resolveBookingOrigin(row, []);
    const values = Object.fromEntries(dimensions.filter((field): field is OriginField => field !== 'origin' && field !== 'recordedOrigin')
      .map(field => [field, originValue(row, field)]));
    const key = JSON.stringify([currency, dimensions.map(field => field === 'origin' ? origin.id
      : field === 'recordedOrigin' ? recordedOrigin.id : values[field])]);
    const group = groups.get(key) ?? { ...emptyTotals(), key, dimensions: values, currency, origin, recordedOrigin };
    addBooking(totals, row);
    addBooking(group, row);
    groups.set(key, group);
  }
  return { totals, groups: [...groups.values()] };
}

export function formatOriginMoney(totals: OriginMoney, emptyCurrency?: string, missingCount = 0): string {
  const entries = Object.entries(totals);
  if (!entries.length && missingCount > 0) return 'Not recorded';
  const nonzero = entries.filter(([, value]) => value !== 0);
  const values = nonzero.length ? nonzero : entries;
  if (!values.length) return emptyCurrency ? `0.00 ${emptyCurrency}` : '0.00';
  return values.sort(([a], [b]) => a.localeCompare(b)).map(([currency, value]) =>
    `${value.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${currency}`).join(' · ');
}

export function describeOriginSelection(selection: OriginSelection): string {
  const fields = ORIGIN_FIELDS.flatMap(({ key, label }) => {
    const values = selection.filters.values[key];
    return values?.length ? [`${label}: ${values.map(value => originValueLabel(JSON.parse(value) as string | null)).join(', ')}`] : [];
  });
  const group = ORIGIN_FIELDS.flatMap(({ key, label }) => selection.group && Object.prototype.hasOwnProperty.call(selection.group, key)
    ? [`${label}: ${originValueLabel(selection.group[key] ?? null)}`] : []);
  return [...(selection.origins?.ids.length ? [`Selected Origins: ${selection.origins.labels.join(', ')}`] : []),
    ...(selection.recordedOrigin ? [`Origin: ${selection.recordedOrigin.label}`] : []),
    ...(selection.origin ? [`Combined Origin: ${selection.origin.label}`] : []),
    ...(fields.length ? [`Match ${selection.filters.match}: ${fields.join('; ')}`] : []), ...group,
    ...(selection.filters.statuses.length ? [`Status: ${selection.filters.statuses.join(', ')}`] : []),
    ...(selection.currency ? [`Currency: ${selection.currency}`]
      : selection.filters.currencies.length ? [`Currency: ${selection.filters.currencies.join(', ')}`] : []),
  ].join(' · ') || 'All bookings in the selected Summary dates and products';
}
