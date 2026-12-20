export const BOOKING_ORIGIN_RULES_KEY = 'BOOKING_ORIGIN_REPORT_RULES';
const FIELDS = ['utmSource', 'utmMedium', 'utmCampaign', 'utmTerm', 'utmContent', 'discountCode'] as const;
type OriginField = typeof FIELDS[number];
export type BookingOriginRule = {
  id: string;
  name: string;
  enabled: boolean;
  match: 'all' | 'any';
  caseSensitive: boolean;
  conditions: Array<{ field: OriginField; values: string[] }>;
};
export const DEFAULT_BOOKING_ORIGIN_RULES: BookingOriginRule[] = [{
  id: 'nomadtable', name: 'Nomadtable', enabled: true, match: 'any', caseSensitive: false,
  conditions: [{ field: 'utmSource', values: ['Nomadtable'] }, { field: 'discountCode', values: ['NOMADTABLE'] }],
}];
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
export function parseBookingOriginRules(value: unknown): BookingOriginRule[] {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value ?? DEFAULT_BOOKING_ORIGIN_RULES;
  if (!Array.isArray(parsed) || parsed.length > 50) throw new Error('Use an array of up to 50 combined origins.');
  const ids = new Set<string>(), names = new Set<string>();
  return parsed.map((raw, index) => {
    if (!object(raw)) throw new Error(`Origin ${index + 1} must be an object.`);
    const id = typeof raw.id === 'string' ? raw.id.trim() : '';
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || ids.has(id)) throw new Error('Each combined origin needs a unique ID (letters, numbers, underscores or hyphens; up to 64 characters).');
    const foldedName = name.normalize('NFKC').toLowerCase();
    if (!name || name.length > 80 || names.has(foldedName)) throw new Error('Each combined origin needs a unique name of up to 80 characters.');
    ids.add(id); names.add(foldedName);
    if (raw.match !== 'all' && raw.match !== 'any') throw new Error(`${name}: choose all (AND) or any (OR).`);
    if (typeof raw.enabled !== 'boolean' || (raw.caseSensitive !== undefined && typeof raw.caseSensitive !== 'boolean')) throw new Error(`${name}: enabled and caseSensitive must be booleans.`);
    if (!Array.isArray(raw.conditions) || raw.conditions.length < 1 || raw.conditions.length > FIELDS.length) throw new Error(`${name}: add between one and six field conditions.`);
    const fields = new Set<string>();
    const conditions = raw.conditions.map(condition => {
      if (!object(condition) || !FIELDS.includes(condition.field as OriginField) || fields.has(String(condition.field))) throw new Error(`${name}: use each supported attribution field at most once.`);
      fields.add(String(condition.field));
      if (!Array.isArray(condition.values) || !condition.values.length || condition.values.length > 20
        || condition.values.some(v => typeof v !== 'string' || !v.trim() || v.trim().length > 200)) throw new Error(`${name}: each condition needs 1–20 nonempty text values, up to 200 characters each.`);
      return { field: condition.field as OriginField, values: [...new Set((condition.values as string[]).map(v => v.trim()))] };
    });
    return { id, name, enabled: raw.enabled, match: raw.match, caseSensitive: raw.caseSensitive === true, conditions };
  });
}
