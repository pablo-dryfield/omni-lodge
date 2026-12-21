export const CART_FOLLOWUP_KEY = 'STOREFRONT_CART_FOLLOWUP_RULES';
export const CART_FOLLOWUP_BATCH_KEY = 'STOREFRONT_CART_FOLLOWUP_BATCH_SIZE';

export type CartFollowupConfig = {
  id?: string;
  name?: string;
  additionalRules?: CartFollowupConfig[];
  enabled: boolean;
  startsAt: string | null;
  productIds: number[];
  cartPublicIds: string[];
  delayMinutes: number;
  minGuests: number;
  timeZone: string;
  discount: {
    source?: 'generated' | 'existing'; promotionId?: number | null;
    applicationBasis?: 'booking' | 'person'; discountScope?: 'tour' | 'tour_and_addons';
    type: 'percentage' | 'fixed'; value: number; codePattern: string;
    applyAutomatically: boolean;
    expiry: 'experience_start' | 'hours_after_send' | 'fixed';
    expiryHours: number; expiresAt: string | null;
  };
  email: { subject: string; headline: string; intro: string; buttonLabel: string; showHighlightsVideo?: boolean; videoIntro?: string; finalReminderNote?: string };
};

export const DEFAULT_CART_FOLLOWUP: CartFollowupConfig = {
  enabled: false, startsAt: null, productIds: [], cartPublicIds: [], delayMinutes: 1440,
  minGuests: 1, timeZone: 'Europe/Warsaw',
  discount: {
    type: 'percentage', value: 10, codePattern: '{customerFirstName}-DISCOUNT',
    applyAutomatically: true, expiry: 'experience_start', expiryHours: 24, expiresAt: null,
  },
  email: {
    subject: '{customerFirstName}, a little extra for your {experience} plans',
    headline: 'Your Krakow experience, for less.',
    intro: 'Your experience is still waiting. Here is a personal offer to help make it happen.',
    buttonLabel: 'CLAIM MY OFFER',
    showHighlightsVideo: true,
    videoIntro: "This is what you're missing out on:",
    finalReminderNote: "We won't send you any more automated reminders about this cart.",
  },
};

export const parseCartFollowupConfig = (raw: unknown, nested = false): CartFollowupConfig => {
  const c = (typeof raw === 'string' ? JSON.parse(raw) : raw) as CartFollowupConfig;
  const fail = (message: string): never => { throw new Error(message); };
  const instant = (v: unknown) => typeof v === 'string' && /^\d{4}-\d\d-\d\dT.*(?:Z|[+-]\d\d:\d\d)$/.test(v) && Number.isFinite(Date.parse(v));
  if (!c || typeof c !== 'object' || Array.isArray(c)) fail('Provide cart follow-up settings.');
  if ((nested || c.id !== undefined) && (typeof c.id !== 'string' || !/^[A-Za-z0-9_-]{1,80}$/.test(c.id))) fail('Each additional rule needs a unique ID.');
  if ((nested || c.name !== undefined) && (typeof c.name !== 'string' || !c.name.trim() || c.name.length > 120)) fail('Each additional rule needs a name of up to 120 characters.');
  if (nested && c.additionalRules !== undefined) fail('Additional rules cannot contain nested rules.');
  if (c.additionalRules !== undefined && (!Array.isArray(c.additionalRules) || c.additionalRules.length > 24)) fail('Configure up to 25 follow-up rules.');
  if (typeof c.enabled !== 'boolean') fail('Choose whether the follow-up is enabled.');
  if (c.startsAt !== null && !instant(c.startsAt)) fail('Start sending from must include a date, time and time zone.');
  if (c.enabled && !c.startsAt) fail('Set a start date before enabling the follow-up.');
  if (!Array.isArray(c.productIds) || c.productIds.length > 200 || c.productIds.some(id => !Number.isSafeInteger(id) || id < 1)) fail('Choose up to 200 products.');
  if (!Array.isArray(c.cartPublicIds) || c.cartPublicIds.length > 200 || c.cartPublicIds.some(id => typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(id))) fail('Choose up to 200 valid cart IDs.');
  if (!Number.isSafeInteger(c.delayMinutes) || c.delayMinutes < 15 || c.delayMinutes > 43200) fail('Follow-up delay must be 15–43,200 whole minutes after the first reminder.');
  if (!Number.isSafeInteger(c.minGuests) || c.minGuests < 1 || c.minGuests > 10000) fail('Minimum group size must be 1–10,000.');
  try { new Intl.DateTimeFormat('en', { timeZone: c.timeZone }).format(); } catch { fail('Choose a valid experience time zone.'); }
  if (typeof c.timeZone !== 'string' || !c.timeZone) fail('Choose an experience time zone.');
  const d = c.discount;
  if (d?.source !== undefined && !['generated', 'existing'].includes(d.source)) fail('Choose an existing coupon or a generated personal code.');
  if (d?.source === 'existing' && (!Number.isSafeInteger(d.promotionId) || Number(d.promotionId) < 1)) fail('Select a discount code.');
  if (d?.applicationBasis !== undefined && !['booking', 'person'].includes(d.applicationBasis)) fail('Choose per booking or per guest.');
  if (d?.discountScope !== undefined && !['tour', 'tour_and_addons'].includes(d.discountScope)) fail('Choose the experience or experience and extras.');
  if (!d || !['percentage', 'fixed'].includes(d.type) || !Number.isFinite(d.value) || d.value <= 0 || d.value > (d.type === 'percentage' ? 100 : 100000)) fail('Enter a valid discount amount.');
  if (typeof d.codePattern !== 'string' || !/^(?:[A-Za-z0-9_-]|\{customerFirstName\}){1,64}$/.test(d.codePattern)) fail('Code pattern supports letters, digits, hyphens, underscores and {customerFirstName}.');
  if (typeof d.applyAutomatically !== 'boolean') fail('Choose whether the recovery link applies the code.');
  if (!['experience_start', 'hours_after_send', 'fixed'].includes(d.expiry)) fail('Choose when the coupon expires.');
  if (!Number.isFinite(d.expiryHours) || d.expiryHours < 1 || d.expiryHours > 8760) fail('Expiry hours must be 1–8,760.');
  if (d.expiresAt !== null && !instant(d.expiresAt)) fail('Coupon expiry must include a date, time and time zone.');
  if (d.expiry === 'fixed' && !d.expiresAt) fail('Choose a fixed coupon expiry date.');
  const e = { ...c.email, videoIntro: c.email?.videoIntro ?? DEFAULT_CART_FOLLOWUP.email.videoIntro!,
    finalReminderNote: c.email?.finalReminderNote ?? DEFAULT_CART_FOLLOWUP.email.finalReminderNote! };
  if (e?.showHighlightsVideo !== undefined && typeof e.showHighlightsVideo !== 'boolean') fail('Choose whether to show the experience highlight video.');
  for (const [key, max] of Object.entries({ subject: 200, headline: 150, intro: 2000, buttonLabel: 60, videoIntro: 140, finalReminderNote: 500 })) {
    const value = e?.[key as keyof typeof e];
    if (typeof value !== 'string') return fail(`Email ${key} must be text.`);
    if ((!['videoIntro', 'finalReminderNote'].includes(key) && !value.trim()) || value.length > max || /[\r\n\0]/.test(value)) fail(`Email ${key} is required and must be at most ${max} characters on one line.`);
    if ((value.match(/\{[^}]*\}/g) ?? []).some(token => !['{customerFirstName}', '{experience}'].includes(token))) fail('Email variables support {customerFirstName} and {experience}.');
  }
  const additionalRules = c.additionalRules?.map(rule => parseCartFollowupConfig(rule, true));
  const ids = [c.id ?? 'primary', ...(additionalRules ?? []).map(rule => rule.id!)];
  if (new Set(ids).size !== ids.length) fail('Follow-up rule IDs must be unique.');
  return { ...c, ...(additionalRules ? { additionalRules } : {}), productIds: [...new Set(c.productIds)], cartPublicIds: [...new Set(c.cartPublicIds)], discount: { ...d }, email: { ...e, showHighlightsVideo: e.showHighlightsVideo ?? true } };
};

export const cartFollowupRules = (config: CartFollowupConfig): CartFollowupConfig[] => {
  const { additionalRules = [], ...primary } = config;
  return [primary, ...additionalRules];
};
