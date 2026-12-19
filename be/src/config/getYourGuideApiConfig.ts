import type { ConfigDefinition } from './appConfigRegistry.js';

export const GYG_CATEGORIES = ['ADULT', 'CHILD', 'YOUTH', 'INFANT', 'SENIOR', 'STUDENT', 'EU_CITIZEN', 'MILITARY', 'EU_CITIZEN_STUDENT'] as const;
export type GygCategory = typeof GYG_CATEGORIES[number];
export type GygApiMode = 'test' | 'prod';
export const GYG_CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
export type GygProductMapping = {
  externalProductId: string;
  productId: number;
  categories: GygCategory[];
  startTimes: string[];
  weekdays: number[];
  capacity: number;
  maxParticipants: number;
  cutoffMinutes: number;
  priceMode: 'manual' | 'flat' | 'tiered';
  currency?: string;
  prices?: Array<{ category: GygCategory; price: number }>;
  tieredPrices?: Array<{ category: GygCategory; tiers: Array<{ lowerBound: number; upperBound: number | null; price: number }> }>;
};

const fail = (message: string): never => { throw new Error(`GetYourGuide mapping: ${message}`); };
const record = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail('expected an object');
  return value as Record<string, unknown>;
};
const integer = (value: unknown, min: number, max: number, label: string): number => {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) return fail(`${label} must be ${min}–${max}`);
  return value;
};
const category = (value: unknown): GygCategory => {
  if (!GYG_CATEGORIES.includes(value as GygCategory)) return fail('unsupported Individual ticket category');
  return value as GygCategory;
};

/** Empty by default: publishing an unconfigured product must never invent capacity or pricing. */
export function parseGygProductMappings(input: unknown): GygProductMapping[] {
  const parsed = typeof input === 'string' ? JSON.parse(input) : input;
  if (!Array.isArray(parsed) || parsed.length > 100) return fail('expected an array of up to 100 products');
  const ids = new Set<string>();
  return parsed.map((entry) => {
    const r = record(entry);
    const externalProductId = typeof r.externalProductId === 'string' ? r.externalProductId.trim() : '';
    if (!/^[A-Za-z0-9._:-]{1,192}$/.test(externalProductId) || ids.has(externalProductId)) return fail('externalProductId must be unique and URL safe');
    ids.add(externalProductId);
    const categories = Array.isArray(r.categories) ? r.categories.map(category) : [];
    if (!categories.length || new Set(categories).size !== categories.length) return fail('choose distinct supported categories');
    const startTimes = Array.isArray(r.startTimes) ? r.startTimes as string[] : [];
    if (!startTimes.length || startTimes.length > 48 || startTimes.some((t) => typeof t !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(t)) || new Set(startTimes).size !== startTimes.length) return fail('startTimes must contain distinct HH:mm departures');
    const weekdays = Array.isArray(r.weekdays) ? r.weekdays.map((d) => integer(d, 1, 7, 'weekday')) : [1, 2, 3, 4, 5, 6, 7];
    if (!weekdays.length || new Set(weekdays).size !== weekdays.length) return fail('choose distinct weekdays');
    const priceMode = r.priceMode ?? 'manual';
    if (!['manual', 'flat', 'tiered'].includes(String(priceMode))) return fail('priceMode must be manual, flat or tiered');
    const mapping: GygProductMapping = {
      externalProductId, productId: integer(r.productId, 1, 2147483647, 'productId'), categories,
      startTimes: [...startTimes].sort(), weekdays,
      capacity: integer(r.capacity, 1, 5000, 'capacity'),
      maxParticipants: integer(r.maxParticipants ?? 99, 1, 5000, 'maxParticipants'),
      cutoffMinutes: integer(r.cutoffMinutes ?? 0, 0, 10080, 'cutoffMinutes'), priceMode: priceMode as GygProductMapping['priceMode'],
    };
    if (priceMode !== 'manual') {
      if (typeof r.currency !== 'string' || !/^[A-Z]{3}$/.test(r.currency)) return fail('pricing requires an ISO currency');
      if (!GYG_CURRENCIES.has(r.currency)) return fail('invalid currency');
      mapping.currency = r.currency;
      const key = priceMode === 'flat' ? 'prices' : 'tieredPrices';
      if (!Array.isArray(r[key]) || (r[key] as unknown[]).length !== categories.length) return fail('pricing must cover every configured category exactly once');
      const seen = new Set<string>();
      const prices = (r[key] as unknown[]).map((value) => {
        const priceRecord = record(value), c = category(priceRecord.category);
        if (!categories.includes(c) || seen.has(c)) return fail('pricing categories must match availability');
        seen.add(c);
        if (priceMode === 'flat') return { category: c, price: integer(priceRecord.price, 0, 2147483647, 'minor-unit price') };
        if (!Array.isArray(priceRecord.tiers) || !priceRecord.tiers.length || priceRecord.tiers.length > 50) return fail('tiered pricing requires tiers');
        let next = 1;
        const tiers = priceRecord.tiers.map((value, index, list) => {
          const tier = record(value);
          const lowerBound = integer(tier.lowerBound, 1, 5000, 'lowerBound');
          const upperBound = tier.upperBound === null ? null : integer(tier.upperBound, lowerBound, 5000, 'upperBound');
          if (lowerBound !== next || (upperBound === null && index !== list.length - 1)) return fail('tiers must be ordered and contiguous from one guest');
          next = upperBound === null ? 5001 : upperBound + 1;
          return { lowerBound, upperBound, price: integer(tier.price, 0, 2147483647, 'minor-unit price') };
        });
        if (next <= mapping.maxParticipants) return fail('tiers must cover maxParticipants');
        return { category: c, tiers };
      });
      if (priceMode === 'flat') mapping.prices = prices as GygProductMapping['prices'];
      else mapping.tieredPrices = prices as GygProductMapping['tieredPrices'];
    }
    return mapping;
  });
}

export const GYG_API_CONFIG: ConfigDefinition[] = [
  {
    key: 'GYG_EMAIL_BOOKING_IMPORT_ENABLED', label: 'Keep GetYourGuide email booking fallback',
    category: 'GetYourGuide Integration', valueType: 'boolean', defaultValue: true, impact: 'high',
    description: 'Keep enabled until every selling GetYourGuide option is connected and incoming booking, amendment and cancellation delivery is verified. Disabling stops GetYourGuide email messages from creating or changing bookings, including reprocessing. Messages remain visible in Message Center. Other platforms and Gmail synchronization are unaffected. Reloaded for each parsed GetYourGuide email.',
  },
  {
    key: 'GYG_API_AVAILABILITY_PUSH_ENABLED', label: 'Send GetYourGuide availability changes',
    category: 'GetYourGuide Integration', valueType: 'boolean', defaultValue: false, impact: 'high',
    description: 'Enable after GetYourGuide approves and connects the live options. Sends queued changes from bookings, holds and product/configuration edits. No periodic full catalog dumps. Failures are retained for retry and visible in integration status. Applies on the next one-minute worker tick.',
  },
  {
    key: 'GYG_API_AVAILABILITY_PUSH_BATCH', label: 'GetYourGuide changes per worker tick',
    category: 'GetYourGuide Integration', valueType: 'number', defaultValue: 3, impact: 'medium',
    description: 'Maximum product/date changes processed each minute. Requests use a lease, bounded retries and a 45-second tick deadline.',
    validation: { required: true, integer: true, min: 1, max: 10 },
  },
  ...(['prod', 'test'] as const).map((mode): ConfigDefinition => ({
    key: mode === 'prod' ? 'GYG_API_PRODUCT_MAPPINGS' : 'GYG_API_TEST_PRODUCT_MAPPINGS',
    label: `GetYourGuide ${mode === 'prod' ? 'live' : 'sandbox'} product mappings`,
    category: 'GetYourGuide Integration', valueType: 'json', defaultValue: '[]', impact: 'high',
    description: 'One externalProductId per GetYourGuide option. Set productId, categories (e.g. ["ADULT"]), startTimes (HH:mm), weekdays (1–7), guest capacity and maxParticipants. Storefront blocked/fixed dates also apply. Manual pricing leaves prices managed in GetYourGuide; flat/tiered pricing requires currency and integer minor-unit prices matching the option. Sandbox credentials never create real bookings. Reloaded per request.',
    validation: { format: 'getyourguide-product-mappings' },
  })),
  {
    key: 'GYG_API_RESERVATION_MINUTES', label: 'GetYourGuide reservation hold (minutes)',
    category: 'GetYourGuide Integration', valueType: 'number', defaultValue: 60, impact: 'high',
    description: 'How long a successful cart reservation guarantees a booking, even after departure cutoff. New reservations use the current value; existing expiry times remain fixed.',
    validation: { required: true, integer: true, min: 60, max: 180 },
  },
];
