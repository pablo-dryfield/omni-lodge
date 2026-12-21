import type { Transaction } from 'sequelize';
import { lockGygEmailDelivery, isGygApiOwnedBooking } from './getYourGuideEmailOwnership.js';
import { literal, Op, where as sequelizeWhere } from 'sequelize';
import axios, { isAxiosError } from 'axios';
import dayjs from 'dayjs';
import { shouldPreserveCustomerPhone } from '../../utils/customerPhone.js';
import customParseFormat from 'dayjs/plugin/customParseFormat.js';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import sequelize from '../../config/database.js';
import BookingEmail from '../../models/BookingEmail.js';
import Booking from '../../models/Booking.js';
import { findNewerLocalBookingOverride } from './localBookingOverrideHistory.js';
import BookingEvent from '../../models/BookingEvent.js';
import BookingAddon from '../../models/BookingAddon.js';
import Channel from '../../models/Channel.js';
import Product from '../../models/Product.js';
import ProductAlias from '../../models/ProductAlias.js';
import AuditLog from '../../models/AuditLog.js';
import HttpError from '../../errors/HttpError.js';
import { assertReprocessedBookingScope } from '../bookingEmailScopeService.js';
import logger from '../../utils/logger.js';
import {
  fetchMessagePayload,
  hasBackupGmailAccount,
  isGmailCooldownError,
  isGmailRateLimitError,
  listMessages,
} from './gmailClient.js';
import { getBookingParsers } from './parsers/index.js';
import type {
  BookingFieldPatch,
  BookingParserContext,
  BookingParserDiagnostics,
  ParsedBookingEvent,
} from './types.js';
import type { GmailAccount, GmailMessagePayload } from './gmailClient.js';
import type {
  BookingPlatform,
  KnownBookingPlatform,
  NormalizedAddonInput,
} from '../../constants/bookings.js';
import { canonicalizeProductLabel, sanitizeProductSource } from '../../utils/productName.js';
import { getConfigValue, refreshConfigCacheKeys } from '../configService.js';
import { syncEcwidBookingUtmByBookingId } from './ecwidUtmSyncService.js';
import { syncEcwidBookingProcessingFeeByBookingId } from './ecwidProcessingFeeSyncService.js';
import { suppressPreparedUpgradeProviderReplay } from './preparedBookingUpgradeService.js';
import { syncEcwidBookingAddonPricingByBookingId } from './ecwidAddonPricingSyncService.js';
import { maybeSendTshirtSizeSelectionEmail } from './tshirtSizeEmailAutomationService.js';
import { normalizeForwardedBackupPayload } from './forwardedEmailNormalizer.js';
import { applyAutomaticBookingReassignmentRules } from './bookingReassignmentRulesService.js';
import { applyRezdyFinancials, getRezdySource, isRezdyLinkedViatorBooking, prepareRezdyLinkedViatorEvent, resolveRezdyBookingIdentity } from './rezdyIngestionPolicy.js';
import { describeBookingIngestionFailure } from './bookingIngestionFailure.js';

dayjs.extend(customParseFormat);
dayjs.extend(utc);
dayjs.extend(timezone);

const FALLBACK_QUERY =
  'in:anywhere (subject:(booking OR reservation OR cancel OR cancellation OR "new order" OR "booking detail change" OR rebooked) OR from:(ecwid.com OR fareharbor.com OR freetour.com OR viator.com OR getyourguide.com OR rezdy.com OR xperiencepoland.com OR pubcrawlkrakow.pl OR civitatis.com OR airbnb.com OR airbnbmail.com))';
const ALL_INCOMING_GMAIL_QUERY = 'in:anywhere -in:sent -in:drafts';

const DEFAULT_BOOKING_TIMEZONE =
  (getConfigValue('BOOKING_PARSER_TIMEZONE') as string | null) ?? 'Europe/Warsaw';
const VIATOR_TIMEZONE =
  (getConfigValue('VIATOR_TIMEZONE') as string | null) ?? DEFAULT_BOOKING_TIMEZONE;

const shouldProcessAllIncomingMessages = (): boolean =>
  getConfigValue('BOOKING_GMAIL_PROCESS_ALL_MESSAGES') !== false;

const resolveDefaultQuery = (): string =>
  shouldProcessAllIncomingMessages()
    ? ALL_INCOMING_GMAIL_QUERY
    : (getConfigValue('BOOKING_GMAIL_QUERY') as string) ?? FALLBACK_QUERY;

const resolveBackupBackfillQuery = (query: string): string => {
  const forwarderAddress = String(
    getConfigValue('BOOKING_GMAIL_FORWARDER_ADDRESS') ?? 'pubthroughkrakow@gmail.com',
  ).trim();
  if (!forwarderAddress) {
    return query;
  }

  const queryWithoutMailboxScope = query.replace(/^\s*in:anywhere\s*/i, '').trim();
  return `in:anywhere (${queryWithoutMailboxScope} OR from:(${forwarderAddress}))`;
};

const resolveDefaultBatch = (): number => {
  const value = Number(getConfigValue('BOOKING_GMAIL_BATCH_SIZE') ?? 20);
  return Number.isFinite(value) ? value : 20;
};

const DEFAULT_PLATFORM_CHANNEL_NAMES: Record<KnownBookingPlatform, string> = {
  fareharbor: 'Fareharbor',
  viator: 'Viator',
  getyourguide: 'GetYourGuide',
  rezdy: 'Rezdy',
  freetour: 'FreeTour',
  ecwid: 'Ecwid',
  airbnb: 'Airbnb',
  xperiencepoland: 'XperiencePoland',
  omnilodge: 'OmniLodge',
  manual: 'Manual',
  unknown: 'Unknown',
};

const channelIdCache = new Map<string, number | null>();

const CANONICAL_TO_PRODUCT_NAME: Record<string, string> = {
  'Krawl Through Krakow Pub Crawl': 'Pub Crawl',
  'NYE Pub Crawl': 'NYE Pub Crawl',
  'Bottomless Brunch': 'Bottomless Brunch',
  'Go-Karting': 'Go-Karting',
  'Shooting Range': 'Shooting Range',
  'Strip Club': 'Strip Club',
  'Polish Vodka Tasting': 'Polish Vodka Tasting',
  'Airsoft Combat': 'Airsoft Combat',
  Paintball: 'Airsoft Combat',
  'Private Pub Crawl': 'Private Pub Crawl',
  'Krawl Through Kazimierz': 'Kazimierz Pub Crawl',
};

const productIdCache = new Map<string, number | null>();
const productNameCache = new Map<number, string | null>();
const PRODUCT_ALIAS_CACHE_TTL_MS = 60 * 1000;
let productAliasCache: { fetchedAt: number; records: ProductAlias[] } | null = null;
const AIRBNB_CANCELLATION_PLACEHOLDER_PREFIX = 'airbnb-cancel-';
const BOOKING_REFUND_FX_TIMEOUT_MS = 5000;
const BOOKING_REFUND_FX_MAX_FALLBACK_DAYS = 10;
const BOOKING_REFUND_FX_NBP_BASE_URL = 'https://api.nbp.pl/api/exchangerates/rates/A';
const refundFxDailyRateCache = new Map<string, number | null>();

const normalizeAliasInput = (value: string): string => sanitizeProductSource(value).toLowerCase();

const loadProductAliases = async (): Promise<ProductAlias[]> => {
  const now = Date.now();
  if (productAliasCache && now - productAliasCache.fetchedAt < PRODUCT_ALIAS_CACHE_TTL_MS) {
    return productAliasCache.records;
  }
  const records = await ProductAlias.findAll({
    where: { active: true },
    order: [
      ['priority', 'ASC'],
      ['id', 'ASC'],
    ],
  });
  productAliasCache = { fetchedAt: now, records };
  return records;
};

const resolveAliasMatch = (aliases: ProductAlias[], raw: string): ProductAlias | null => {
  const normalized = normalizeAliasInput(raw);
  if (!normalized) {
    return null;
  }
  for (const alias of aliases) {
    if (!alias.active) {
      continue;
    }
    if (alias.matchType === 'exact') {
      if (alias.normalizedLabel === normalized) {
        return alias;
      }
      continue;
    }
    if (alias.matchType === 'contains') {
      if (normalized.includes(alias.normalizedLabel)) {
        return alias;
      }
      continue;
    }
    if (alias.matchType === 'regex') {
      try {
        const matcher = new RegExp(alias.label, 'i');
        if (matcher.test(raw)) {
          return alias;
        }
      } catch (error) {
        logger.warn(`Invalid product alias regex: ${alias.label}`, error);
      }
    }
  }
  return null;
};

const recordPendingAlias = async (
  rawLabel: string,
  transaction?: Transaction,
): Promise<void> => {
  const sanitizedLabel = sanitizeProductSource(rawLabel).trim();
  if (!sanitizedLabel) {
    return;
  }
  if (sanitizedLabel.length > 255) {
    logger.warn('Skipping product alias capture; label exceeds 255 chars.', {
      length: sanitizedLabel.length,
    });
    return;
  }
  const normalized = normalizeAliasInput(sanitizedLabel);
  if (!normalized) {
    return;
  }
  if (normalized.length > 255) {
    logger.warn('Skipping product alias capture; normalized label exceeds 255 chars.', {
      length: normalized.length,
    });
    return;
  }
  const now = new Date();
  const existing = await ProductAlias.findOne({
    where: { normalizedLabel: normalized, productId: null },
    transaction,
  });
  if (existing) {
    await existing.update(
      {
        lastSeenAt: now,
        hitCount: (existing.hitCount ?? 0) + 1,
      },
      { transaction },
    );
    return;
  }
  await ProductAlias.create(
    {
      productId: null,
      label: sanitizedLabel,
      normalizedLabel: normalized,
      matchType: 'contains',
      priority: 100,
      active: true,
      hitCount: 1,
      firstSeenAt: now,
      lastSeenAt: now,
      source: 'ingestion',
    },
    { transaction },
  );
};

const decimalKeys = new Set([
  'baseAmount',
  'addonsAmount',
  'discountAmount',
  'tipAmount',
  'processingFee',
  'refundedAmount',
  'priceGross',
  'priceNet',
  'commissionAmount',
  'commissionRate',
  'unitPrice',
  'totalPrice',
  'taxAmount',
]);

const bookingStringLimits: Partial<Record<keyof BookingFieldPatch, number>> = {
  productName: 255,
  productVariant: 255,
  guestFirstName: 255,
  guestLastName: 255,
  guestEmail: 320,
  guestPhone: 64,
  hotelName: 255,
  currency: 3,
  processingFeeCurrency: 3,
  refundedCurrency: 3,
  paymentMethod: 128,
  discountCode: 128,
  rawPayloadLocation: 512,
};

export type ScopedReprocessHint = 'tip' | 'coupon' | 'refund';

const SCOPED_REPROCESS_HINT_FIELDS: Record<ScopedReprocessHint, string[]> = {
  tip: ['tipAmount'],
  coupon: ['discountAmount', 'discountCode', 'baseAmount', 'priceGross', 'priceNet'],
  refund: ['refundedAmount', 'refundedCurrency', 'baseAmount', 'priceGross', 'priceNet'],
};

const VALID_SCOPED_REPROCESS_HINTS = new Set<ScopedReprocessHint>(['tip', 'coupon', 'refund']);

const normalizeScopedReprocessHints = (value: unknown): ScopedReprocessHint[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  const normalized = value
    .map((entry) => String(entry ?? '').trim().toLowerCase())
    .filter((entry): entry is ScopedReprocessHint => VALID_SCOPED_REPROCESS_HINTS.has(entry as ScopedReprocessHint));
  return [...new Set(normalized)];
};

const filterPatchByScopedHints = (
  patch: Record<string, unknown>,
  scopedHints: ScopedReprocessHint[],
): Record<string, unknown> => {
  if (scopedHints.length === 0) {
    return patch;
  }
  const allowedKeys = new Set<string>();
  scopedHints.forEach((hint) => {
    SCOPED_REPROCESS_HINT_FIELDS[hint].forEach((fieldName) => {
      allowedKeys.add(fieldName);
    });
  });
  return Object.entries(patch).reduce<Record<string, unknown>>((acc, [key, value]) => {
    if (allowedKeys.has(key)) {
      acc[key] = value;
    }
    return acc;
  }, {});
};

const normalizePlatformKey = (platform: string): string =>
  platform
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');

const resolvePlatformChannelNames = (): Record<string, string> => {
  const configured = getConfigValue('BOOKING_PLATFORM_CHANNEL_MAP');
  const mapping: Record<string, string> = {};

  for (const [platform, channelName] of Object.entries(DEFAULT_PLATFORM_CHANNEL_NAMES)) {
    const key = normalizePlatformKey(platform);
    const value = channelName.trim();
    if (key && value) {
      mapping[key] = value;
    }
  }

  if (!configured || typeof configured !== 'object' || Array.isArray(configured)) {
    return mapping;
  }

  for (const [platform, channelNameRaw] of Object.entries(configured as Record<string, unknown>)) {
    if (typeof channelNameRaw !== 'string') {
      continue;
    }
    const key = normalizePlatformKey(platform);
    const channelName = channelNameRaw.trim();
    if (!key || !channelName) {
      continue;
    }
    mapping[key] = channelName;
  }

  return mapping;
};

const resolveChannelIdForPlatform = async (platform: BookingPlatform): Promise<number | null> => {
  const platformKey = normalizePlatformKey(platform);
  if (!platformKey) {
    return null;
  }
  const channelName = resolvePlatformChannelNames()[platformKey];
  if (!channelName) {
    return null;
  }
  if (channelIdCache.has(channelName)) {
    return channelIdCache.get(channelName) ?? null;
  }
  const record = await Channel.findOne({
    where: { name: channelName },
    attributes: ['id'],
  });
  const id = record?.id ?? null;
  if (!id && platformKey === 'rezdy') {
    throw new Error('Rezdy channel is missing. Apply the Rezdy channel migration or configure the booking platform-channel map before importing.');
  }
  channelIdCache.set(channelName, id);
  return id;
};

const canonicalProductNameFromFields = (fields: BookingFieldPatch): string | null => {
  const sources: Array<string | null | undefined> = [fields.productName, fields.productVariant, fields.notes];
  for (const source of sources) {
    const canonical = canonicalizeProductLabel(source ?? null);
    if (canonical) {
      return canonical;
    }
  }
  return null;
};

const isNyeDate = (value?: string | null): boolean => {
  if (!value) {
    return false;
  }
  return /-12-31$/.test(value.trim());
};

const resolveCanonicalProductName = (fields: BookingFieldPatch): string | null => {
  const canonical = canonicalProductNameFromFields(fields);
  if (!canonical) {
    return null;
  }
  if (canonical === 'Krawl Through Krakow Pub Crawl' && isNyeDate(fields.experienceDate)) {
    return 'NYE Pub Crawl';
  }
  return canonical;
};

const resolveProductIdForCanonical = async (canonicalName: string | null): Promise<number | null> => {
  if (!canonicalName) {
    return null;
  }
  const mappedName = CANONICAL_TO_PRODUCT_NAME[canonicalName] ?? canonicalName;
  const cacheKey = mappedName.toLowerCase();
  if (productIdCache.has(cacheKey)) {
    return productIdCache.get(cacheKey) ?? null;
  }
  const record = await Product.findOne({
    where: { name: { [Op.iLike]: mappedName } },
    attributes: ['id'],
  });
  const id = record?.id ?? null;
  productIdCache.set(cacheKey, id);
  return id;
};

const resolveProductNameById = async (
  productId: number,
  transaction?: Transaction,
): Promise<string | null> => {
  if (!Number.isInteger(productId) || productId <= 0) {
    return null;
  }
  if (productNameCache.has(productId)) {
    return productNameCache.get(productId) ?? null;
  }
  const record = await Product.findByPk(productId, {
    attributes: ['id', 'name'],
    transaction,
  });
  const name = record?.name ?? null;
  productNameCache.set(productId, name);
  return name;
};

const resolveProductIdFromAliases = async (
  bookingFields: BookingFieldPatch,
  transaction?: Transaction,
): Promise<{ productId: number | null; matchedLabel: string | null }> => {
  const candidates = [
    bookingFields.productName,
    bookingFields.productVariant,
    bookingFields.notes,
  ]
    .map((value) => (typeof value === 'string' ? value.trim() : null))
    .filter((value): value is string => Boolean(value));

  if (candidates.length === 0) {
    return { productId: null, matchedLabel: null };
  }

  const aliases = await loadProductAliases();
  const now = new Date();

  for (const candidate of candidates) {
    const match = resolveAliasMatch(aliases, candidate);
    if (match) {
      await match.update(
        {
          lastSeenAt: now,
          hitCount: (match.hitCount ?? 0) + 1,
        },
        { transaction },
      );
      if (match.productId) {
        return { productId: match.productId, matchedLabel: candidate };
      }
      return { productId: null, matchedLabel: candidate };
    }
  }

  return { productId: null, matchedLabel: candidates[0] ?? null };
};

class StaleBookingEventError extends Error {
  public readonly platform: BookingPlatform;

  public readonly platformBookingId: string;

  public readonly messageId: string;

  constructor(platform: BookingPlatform, platformBookingId: string, messageId: string) {
    super('STALE_BOOKING_EVENT');
    this.name = 'StaleBookingEventError';
    this.platform = platform;
    this.platformBookingId = platformBookingId;
    this.messageId = messageId;
  }
}

const clampString = (value: string, maxLength: number): string => {
  if (value.length <= maxLength) {
    return value;
  }
  return value.slice(0, maxLength);
};

const clampNullableString = (value: string | null | undefined, maxLength: number): string | null => {
  if (value === null || value === undefined) {
    return null;
  }
  return clampString(value, maxLength);
};

const decodeHtmlEntities = (input: string): string => {
  return input.replace(/&(#\d+|#x[\da-f]+|\w+);/gi, (entity, match) => {
    if (match.startsWith('#x') || match.startsWith('#X')) {
      const codePoint = Number.parseInt(match.slice(2), 16);
      return Number.isNaN(codePoint) ? entity : String.fromCodePoint(codePoint);
    }
    if (match.startsWith('#')) {
      const codePoint = Number.parseInt(match.slice(1), 10);
      return Number.isNaN(codePoint) ? entity : String.fromCodePoint(codePoint);
    }
    const lookup: Record<string, string> = {
      nbsp: ' ',
      amp: '&',
      quot: '"',
      lt: '<',
      gt: '>',
      apos: "'",
      bull: '*',
      ndash: '-',
      mdash: '-',
      rsquo: "'",
      lsquo: "'",
    };
    return lookup[match.toLowerCase()] ?? entity;
  });
};

const stripHtmlToText = (html: string): string => {
  if (!html) {
    return '';
  }
  const withoutBlocks = html
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<\/(p|div|li|tr|td)>/gi, '$&\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, ' ');
  return decodeHtmlEntities(withoutBlocks);
};

const normalizeWhitespace = (input: string): string => input.replace(/\s+/g, ' ').trim();

const ensurePlainTextBody = (
  textBody?: string | null,
  htmlBody?: string | null,
  snippet?: string | null,
): string => {
  if (textBody && textBody.trim().length > 0) {
    const looksLikeHtml = /<[^>]+>/.test(textBody);
    const candidate = looksLikeHtml ? stripHtmlToText(textBody) : textBody;
    const normalized = normalizeWhitespace(candidate);
    if (normalized) {
      return normalized;
    }
  }
  if (htmlBody) {
    const stripped = normalizeWhitespace(stripHtmlToText(htmlBody));
    if (stripped) {
      return stripped;
    }
  }
  if (snippet && snippet.trim().length > 0) {
    return normalizeWhitespace(snippet);
  }
  return '';
};

const normalizeDecimal = (value: unknown): string | null => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value.toFixed(2);
  }
  return null;
};

const parseDecimalNumber = (value: unknown): number | null => {
  if (value === null || value === undefined) {
    return null;
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = Number.parseFloat(trimmed.replace(/,/g, '.'));
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
};

const normalizeCurrencyCode = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(normalized) ? normalized : null;
};

const formatFxLookupDate = (value: Date): string =>
  dayjs(value).tz(DEFAULT_BOOKING_TIMEZONE).format('YYYY-MM-DD');

const REFUND_RECON_EPSILON = 0.01;

const amountsRoughlyEqual = (left: number, right: number): boolean =>
  Math.abs(left - right) <= REFUND_RECON_EPSILON;

type ParsedRefundConversionPayload = {
  originalAmount: number;
  originalCurrency: string;
  convertedAmount: number;
  convertedCurrency: string;
  fxRate: number | null;
  fxRateDate: string | null;
  fxRateSource: string | null;
};

const parseRefundConversionPayload = (payload: unknown): ParsedRefundConversionPayload | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const root = payload as Record<string, unknown>;
  const raw = root.refundConversion;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  const originalAmount = parseDecimalNumber(record.originalAmount);
  const convertedAmount = parseDecimalNumber(record.convertedAmount);
  const originalCurrency = normalizeCurrencyCode(record.originalCurrency);
  const convertedCurrency = normalizeCurrencyCode(record.convertedCurrency);
  const fxRate = parseDecimalNumber(record.fxRate);
  const fxRateDateRaw = typeof record.fxRateDate === 'string' ? record.fxRateDate.trim() : null;
  const fxRateDate =
    fxRateDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(fxRateDateRaw) ? fxRateDateRaw : null;
  const fxRateSource = typeof record.fxRateSource === 'string' ? record.fxRateSource.trim() : null;

  if (
    originalAmount === null ||
    convertedAmount === null ||
    !originalCurrency ||
    !convertedCurrency ||
    !Number.isFinite(originalAmount) ||
    !Number.isFinite(convertedAmount)
  ) {
    return null;
  }

  return {
    originalAmount,
    originalCurrency,
    convertedAmount,
    convertedCurrency,
    fxRate: fxRate !== null && Number.isFinite(fxRate) && fxRate > 0 ? fxRate : null,
    fxRateDate,
    fxRateSource: fxRateSource && fxRateSource.length > 0 ? fxRateSource : null,
  };
};

const fetchNbpMidRateForDate = async (
  currencyCode: string,
  dateIso: string,
): Promise<{ rate: number; effectiveDate: string } | null> => {
  const cacheKey = `${currencyCode}:${dateIso}`;
  if (refundFxDailyRateCache.has(cacheKey)) {
    const cached = refundFxDailyRateCache.get(cacheKey) ?? null;
    if (cached === null) {
      return null;
    }
    return { rate: cached, effectiveDate: dateIso };
  }

  try {
    const response = await axios.get(
      `${BOOKING_REFUND_FX_NBP_BASE_URL}/${currencyCode}/${dateIso}/?format=json`,
      {
        timeout: BOOKING_REFUND_FX_TIMEOUT_MS,
      },
    );
    const rates = Array.isArray(response.data?.rates)
      ? (response.data.rates as Array<Record<string, unknown>>)
      : [];
    const first = rates[0] ?? null;
    const mid = parseDecimalNumber(first?.mid);
    const effectiveDateRaw = typeof first?.effectiveDate === 'string' ? first.effectiveDate.trim() : dateIso;
    const effectiveDate =
      effectiveDateRaw && /^\d{4}-\d{2}-\d{2}$/.test(effectiveDateRaw) ? effectiveDateRaw : dateIso;

    if (mid === null || !Number.isFinite(mid) || mid <= 0) {
      logger.warn(`[booking-email] NBP returned invalid FX rate for ${currencyCode} ${dateIso}`);
      refundFxDailyRateCache.set(cacheKey, null);
      return null;
    }

    refundFxDailyRateCache.set(cacheKey, mid);
    return { rate: mid, effectiveDate };
  } catch (error) {
    if (isAxiosError(error)) {
      if (error.response?.status === 404) {
        refundFxDailyRateCache.set(cacheKey, null);
        return null;
      }
      logger.warn(
        `[booking-email] NBP FX request failed for ${currencyCode} ${dateIso}: ${error.message}`,
      );
      return null;
    }
    logger.warn(
      `[booking-email] Unexpected NBP FX error for ${currencyCode} ${dateIso}: ${(error as Error).message}`,
    );
    return null;
  }
};

const resolveRefundFxRate = async (
  sourceCurrency: string,
  targetCurrency: string,
  eventDate: Date,
): Promise<{ rate: number; rateDate: string; rateSource: string } | null> => {
  if (sourceCurrency === targetCurrency) {
    return {
      rate: 1,
      rateDate: formatFxLookupDate(eventDate),
      rateSource: 'identity',
    };
  }

  const baseDate = dayjs(eventDate).tz(DEFAULT_BOOKING_TIMEZONE).startOf('day');
  if (!baseDate.isValid()) {
    return null;
  }

  for (let offset = 0; offset <= BOOKING_REFUND_FX_MAX_FALLBACK_DAYS; offset += 1) {
    const candidateDate = baseDate.subtract(offset, 'day').format('YYYY-MM-DD');
    const sourcePerPln =
      sourceCurrency === 'PLN'
        ? { rate: 1, effectiveDate: candidateDate }
        : await fetchNbpMidRateForDate(sourceCurrency, candidateDate);
    if (!sourcePerPln) {
      continue;
    }

    const targetPerPln =
      targetCurrency === 'PLN'
        ? { rate: 1, effectiveDate: candidateDate }
        : await fetchNbpMidRateForDate(targetCurrency, candidateDate);
    if (!targetPerPln) {
      continue;
    }

    if (sourcePerPln.rate <= 0 || targetPerPln.rate <= 0) {
      continue;
    }

    const rate = sourcePerPln.rate / targetPerPln.rate;
    if (!Number.isFinite(rate) || rate <= 0) {
      continue;
    }

    return {
      rate,
      rateDate: candidateDate,
      rateSource: offset === 0 ? 'nbp-mid' : `nbp-mid-fallback-${offset}d`,
    };
  }

  return null;
};

const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const splitNoteSegments = (value: string | null | undefined): string[] => {
  if (!value || typeof value !== 'string') {
    return [];
  }
  return value
    .split('|')
    .map((segment) => segment.trim())
    .filter((segment) => segment.length > 0);
};

const mergeNoteSegments = (...values: Array<string | null | undefined>): string | null => {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const value of values) {
    for (const segment of splitNoteSegments(value)) {
      const key = segment.toLowerCase();
      if (seen.has(key)) {
        continue;
      }
      seen.add(key);
      merged.push(segment);
    }
  }
  return merged.length > 0 ? merged.join(' | ') : null;
};

type ViatorTravellerAdditionPayload = {
  addedCount: number;
  names: string[];
  applied?: boolean;
};

type ViatorTravellerRemovalPayload = {
  removedCount: number;
  names: string[];
  applied?: boolean;
};

type GygTravellerAdditionPayload = {
  addedCount: number;
  names: string[];
  applied?: boolean;
};

type GygTravellerRemovalPayload = {
  removedCount: number;
  names: string[];
  applied?: boolean;
};

const parseViatorTravellerAdditionPayload = (
  payload: unknown,
): ViatorTravellerAdditionPayload | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const root = payload as Record<string, unknown>;
  const raw = root.viatorTravellerAddition;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const addedCountRaw = record.addedCount;
  const addedCount =
    typeof addedCountRaw === 'number'
      ? Math.trunc(addedCountRaw)
      : typeof addedCountRaw === 'string'
        ? Number.parseInt(addedCountRaw, 10)
        : NaN;
  if (!Number.isFinite(addedCount) || addedCount <= 0) {
    return null;
  }

  const names = Array.isArray(record.names)
    ? record.names
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    : [];
  const applied = typeof record.applied === 'boolean' ? record.applied : undefined;

  return {
    addedCount,
    names,
    applied,
  };
};

const parseViatorTravellerRemovalPayload = (
  payload: unknown,
): ViatorTravellerRemovalPayload | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const root = payload as Record<string, unknown>;
  const raw = root.viatorTravellerRemoval;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const removedCountRaw = record.removedCount;
  const removedCount =
    typeof removedCountRaw === 'number'
      ? Math.trunc(removedCountRaw)
      : typeof removedCountRaw === 'string'
        ? Number.parseInt(removedCountRaw, 10)
        : NaN;
  if (!Number.isFinite(removedCount) || removedCount <= 0) {
    return null;
  }

  const names = Array.isArray(record.names)
    ? record.names
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    : [];
  const applied = typeof record.applied === 'boolean' ? record.applied : undefined;

  return {
    removedCount,
    names,
    applied,
  };
};

const parseGygTravellerAdditionPayload = (
  payload: unknown,
): GygTravellerAdditionPayload | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const root = payload as Record<string, unknown>;
  const raw = root.gygTravellerAddition;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const addedCountRaw = record.addedCount;
  const addedCount =
    typeof addedCountRaw === 'number'
      ? Math.trunc(addedCountRaw)
      : typeof addedCountRaw === 'string'
        ? Number.parseInt(addedCountRaw, 10)
        : NaN;
  if (!Number.isFinite(addedCount) || addedCount <= 0) {
    return null;
  }
  const names = Array.isArray(record.names)
    ? record.names
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    : [];
  const applied = typeof record.applied === 'boolean' ? record.applied : undefined;

  return {
    addedCount,
    names,
    applied,
  };
};

const parseGygTravellerRemovalPayload = (
  payload: unknown,
): GygTravellerRemovalPayload | null => {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return null;
  }
  const root = payload as Record<string, unknown>;
  const raw = root.gygTravellerRemoval;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const record = raw as Record<string, unknown>;
  const removedCountRaw = record.removedCount;
  const removedCount =
    typeof removedCountRaw === 'number'
      ? Math.trunc(removedCountRaw)
      : typeof removedCountRaw === 'string'
        ? Number.parseInt(removedCountRaw, 10)
        : NaN;
  if (!Number.isFinite(removedCount) || removedCount <= 0) {
    return null;
  }
  const names = Array.isArray(record.names)
    ? record.names
        .filter((value): value is string => typeof value === 'string')
        .map((value) => value.trim())
        .filter((value) => value.length > 0)
    : [];
  const applied = typeof record.applied === 'boolean' ? record.applied : undefined;

  return {
    removedCount,
    names,
    applied,
  };
};

const deriveNormalizedAddonsFromSnapshot = (
  snapshot: unknown,
): NormalizedAddonInput[] | undefined => {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return undefined;
  }
  const snapshotRecord = snapshot as Record<string, unknown>;
  const extras = snapshotRecord.extras;
  if (!extras || typeof extras !== 'object' || Array.isArray(extras)) {
    return undefined;
  }

  const extrasRecord = extras as Record<string, unknown>;
  const addonDefinitions: Array<{ key: string; name: string }> = [
    { key: 'cocktails', name: 'Cocktails' },
    { key: 'tshirts', name: 'T-Shirts' },
    { key: 'photos', name: 'Photos' },
  ];

  let hasRecognizedKey = false;
  const normalized: NormalizedAddonInput[] = [];
  for (const definition of addonDefinitions) {
    const raw = extrasRecord[definition.key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      continue;
    }
    hasRecognizedKey = true;
    const quantity = Math.max(0, Math.round(raw));
    if (quantity <= 0) {
      continue;
    }
    normalized.push({
      platformAddonName: definition.name,
      quantity,
      metadata: {
        source: 'addons_snapshot.extras',
        key: definition.key,
      },
    });
  }

  if (!hasRecognizedKey) {
    return undefined;
  }
  return normalized;
};

const extractCocktailsQuantityFromSnapshot = (snapshot: unknown): number => {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return 0;
  }
  const snapshotRecord = snapshot as Record<string, unknown>;
  const extras = snapshotRecord.extras;
  if (!extras || typeof extras !== 'object' || Array.isArray(extras)) {
    return 0;
  }
  const cocktailsRaw = (extras as Record<string, unknown>).cocktails;
  if (typeof cocktailsRaw !== 'number' || !Number.isFinite(cocktailsRaw)) {
    return 0;
  }
  return Math.max(0, Math.round(cocktailsRaw));
};

const bookingHasCocktailsAddon = async (
  booking: Booking,
  transaction: Transaction,
): Promise<boolean> => {
  if (extractCocktailsQuantityFromSnapshot(booking.addonsSnapshot) > 0) {
    return true;
  }

  const existingCocktailAddon = await BookingAddon.findOne({
    where: {
      bookingId: booking.id,
      quantity: { [Op.gt]: 0 },
      platformAddonName: { [Op.iLike]: '%cocktail%' },
    },
    attributes: ['id'],
    transaction,
  });

  return Boolean(existingCocktailAddon);
};

const normalizePatch = (patch: BookingFieldPatch | undefined): Record<string, unknown> => {
  if (!patch) {
    return {};
  }
  return Object.entries(patch).reduce<Record<string, unknown>>((acc, [key, value]) => {
    if (value === undefined) {
      return acc;
    }
    if (decimalKeys.has(key)) {
      acc[key] = normalizeDecimal(value);
      return acc;
    }
    if (typeof value === 'string') {
      const limit = bookingStringLimits[key as keyof BookingFieldPatch];
      if (limit) {
        acc[key] = clampString(value, limit);
        return acc;
      }
    }
    acc[key] = value;
    return acc;
  }, {});
};

const parseDateHeader = (value?: string | null): Date | null => {
  if (!value) {
    return null;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
};

const buildParserContext = (email: BookingEmail, payload: GmailMessagePayload): BookingParserContext => {
  const headers = {
    ...payload.headers,
    from: email.fromAddress ?? payload.headers.from ?? '',
    to: email.toAddresses ?? payload.headers.to ?? '',
  };
  const normalizedTextBody = ensurePlainTextBody(payload.textBody, payload.htmlBody, email.snippet);

  return {
    messageId: email.messageId,
    threadId: email.threadId,
    historyId: email.historyId,
    subject: email.subject,
    snippet: email.snippet,
    from: email.fromAddress,
    to: email.toAddresses ?? undefined,
    cc: email.ccAddresses ?? undefined,
    receivedAt: email.receivedAt,
    internalDate: email.internalDate,
    headers,
    textBody: normalizedTextBody,
    rawTextBody: payload.textBody ?? '',
    htmlBody: payload.htmlBody,
  };
};

export const saveEmailRecord = async (payload: GmailMessagePayload): Promise<BookingEmail> => {
  const { message, textBody } = payload;
  const messageId = message.id ?? '';
  const existing = await BookingEmail.findOne({ where: { messageId } });
  const rfcMessageId = String(payload.headers['message-id'] ?? '').trim();
  const forwardedDuplicate = !existing && rfcMessageId
    ? await BookingEmail.findOne({
        where: sequelizeWhere(literal(`headers->>'message-id'`), rfcMessageId),
        order: [['id', 'ASC']],
      })
    : null;
  if (
    forwardedDuplicate
    && ['processed', 'ignored'].includes(forwardedDuplicate.ingestionStatus)
  ) {
    logger.info(
      `[booking-email] Skipping forwarded duplicate ${messageId}; RFC Message-ID ${rfcMessageId} was already stored as ${forwardedDuplicate.messageId}.`,
    );
    return forwardedDuplicate;
  }
  const record =
    existing ??
    (await BookingEmail.findOrCreate({
      where: { messageId },
      defaults: { messageId, ingestionStatus: 'pending' } as BookingEmail,
    }))[0];

  record.threadId = message.threadId ?? null;
  record.historyId = message.historyId ?? null;
  record.fromAddress = clampNullableString(payload.headers.from ?? record.fromAddress ?? null, 512);
  record.toAddresses = payload.headers.to ?? record.toAddresses ?? null;
  record.ccAddresses = payload.headers.cc ?? record.ccAddresses ?? null;
  const subjectHeader = message.payload?.headers?.find((h) => h.name?.toLowerCase() === 'subject')?.value;
  record.subject = clampNullableString(payload.headers.subject ?? subjectHeader ?? record.subject ?? null, 512);
  record.snippet = payload.headers['x-omnilodge-forwarded-manual'] === 'true'
    ? textBody.slice(0, 240)
    : message.snippet ?? textBody.slice(0, 240);
  record.receivedAt = parseDateHeader(payload.headers.date) ?? record.receivedAt ?? null;
  record.internalDate = message.internalDate ? new Date(Number.parseInt(message.internalDate, 10)) : record.internalDate ?? null;
  record.labelIds = message.labelIds ?? record.labelIds ?? null;
  record.headers = payload.headers;
  record.payloadSize = message.sizeEstimate ?? textBody.length;
  record.rawPayload = JSON.stringify(message);

  if (!record.ingestionStatus) {
    record.ingestionStatus = 'pending';
  }

  await record.save();
  return record;
};

const updateEmailStatus = async (email: BookingEmail, status: string, failureReason?: string | null): Promise<void> => {
  email.ingestionStatus = status;
  email.failureReason = failureReason ?? null;
  await email.save();
};

const cleanupIgnoredReprocessArtifacts = async (email: BookingEmail): Promise<void> => {
  await sequelize.transaction(async (transaction) => {
    const normalizeIdToken = (value: unknown): string | null => {
      if (value === null || value === undefined) {
        return null;
      }
      const token = String(value).trim();
      return token.length > 0 ? token : null;
    };

    const emailEvents = await BookingEvent.findAll({
      where: {
        [Op.or]: [{ emailId: email.id }, { emailMessageId: email.messageId }],
      },
      attributes: ['id', 'bookingId'],
      transaction,
    });

    const bookingsByLastEmailMessage = await Booking.findAll({
      where: { lastEmailMessageId: email.messageId },
      attributes: ['id'],
      transaction,
    });
    const forcedBookingIds = Array.from(
      new Set(
        bookingsByLastEmailMessage
          .map((booking) => normalizeIdToken(booking.id))
          .filter((value): value is string => Boolean(value)),
      ),
    );

    if (emailEvents.length === 0 && forcedBookingIds.length === 0) {
      return;
    }

    const eventIds = Array.from(
      new Set(
        emailEvents
          .map((event) => normalizeIdToken(event.id))
          .filter((value): value is string => Boolean(value)),
      ),
    );
    const bookingIds = Array.from(
      new Set(
        emailEvents
          .map((event) => normalizeIdToken(event.bookingId))
          .filter((value): value is string => Boolean(value)),
      ),
    );

    if (eventIds.length > 0) {
      await BookingAddon.destroy({
        where: { sourceEventId: { [Op.in]: eventIds } },
        transaction,
      });
      await BookingEvent.destroy({
        where: { id: { [Op.in]: eventIds } },
        transaction,
      });
    }

    if (forcedBookingIds.length > 0) {
      const forcedBookingEventRows = await BookingEvent.findAll({
        where: { bookingId: { [Op.in]: forcedBookingIds } },
        attributes: ['id'],
        transaction,
      });
      const forcedBookingEventIds = Array.from(
        new Set(
          forcedBookingEventRows
            .map((event) => normalizeIdToken(event.id))
            .filter((value): value is string => Boolean(value)),
        ),
      );
      if (forcedBookingEventIds.length > 0) {
        await BookingAddon.destroy({
          where: { sourceEventId: { [Op.in]: forcedBookingEventIds } },
          transaction,
        });
      }
      await BookingEvent.destroy({
        where: { bookingId: { [Op.in]: forcedBookingIds } },
        transaction,
      });
    }

    const candidateBookingIds = Array.from(new Set([...bookingIds, ...forcedBookingIds]));
    if (candidateBookingIds.length === 0) {
      return;
    }

    const bookingsWithRemainingEvents = await BookingEvent.findAll({
      where: { bookingId: { [Op.in]: candidateBookingIds } },
      attributes: ['bookingId'],
      group: ['bookingId'],
      transaction,
      raw: true,
    });
    const bookingIdsWithRemainingEvents = new Set<string>(
      bookingsWithRemainingEvents
        .map((entry) => normalizeIdToken((entry as { bookingId?: unknown }).bookingId))
        .filter((value): value is string => Boolean(value)),
    );
    const forcedBookingIdSet = new Set(forcedBookingIds);
    const orphanBookingIds = candidateBookingIds.filter(
      (bookingId) => forcedBookingIdSet.has(bookingId) || !bookingIdsWithRemainingEvents.has(bookingId),
    );

    if (orphanBookingIds.length === 0) {
      return;
    }

    await BookingAddon.destroy({
      where: { bookingId: { [Op.in]: orphanBookingIds } },
      transaction,
    });
    await Booking.destroy({
      where: { id: { [Op.in]: orphanBookingIds } },
      transaction,
    });
  });
};

const sanitizeDiagnosticValue = (value?: string | null, maxLength = 160): string | null => {
  if (!value) {
    return null;
  }
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return null;
  }
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength)}...`;
};

const formatDiagnosticChecks = (checks: BookingParserDiagnostics['canParseChecks']): string | null => {
  if (!checks || checks.length === 0) {
    return null;
  }
  const tokens = checks.map((check) => {
    const value = sanitizeDiagnosticValue(check.value ?? null);
    const status = check.passed ? 'yes' : 'no';
    return value ? `${check.label}: ${status} (${value})` : `${check.label}: ${status}`;
  });
  return tokens.join('; ');
};

const buildIgnoredReason = (diagnostics: BookingParserDiagnostics[]): string => {
  if (!diagnostics || diagnostics.length === 0) {
    return 'No parser matched this email.';
  }
  const lines = diagnostics.map((diag) => {
    const segments: string[] = [`canParse=${diag.canParse ? 'yes' : 'no'}`];
    if (diag.canParse) {
      segments.push(`parse=${diag.parseMatched ? 'matched' : 'no match'}`);
    }
    const canParseChecks = formatDiagnosticChecks(diag.canParseChecks);
    if (canParseChecks) {
      segments.push(`checks: ${canParseChecks}`);
    }
    if (diag.parseMatched !== undefined) {
      const parseChecks = formatDiagnosticChecks(diag.parseChecks);
      if (parseChecks) {
        segments.push(`parseChecks: ${parseChecks}`);
      }
    }
    return `${diag.name}: ${segments.join('; ')}`;
  });
  return `No parser matched this email. Parser checks:\n${lines.join('\n')}`;
};

const runParsers = async (
  context: BookingParserContext,
): Promise<{ parsed: ParsedBookingEvent | null; diagnostics: BookingParserDiagnostics[] }> => {
  await refreshConfigCacheKeys(['XPERIENCEPOLAND_RESALE_SENDERS']);
  const parsers = getBookingParsers();
  const diagnostics: BookingParserDiagnostics[] = [];
  for (const parser of parsers) {
    const diag = parser.diagnose
      ? parser.diagnose(context)
      : { name: parser.name, canParse: parser.canParse(context) };
    diagnostics.push(diag);
    try {
      if (!diag.canParse) {
        continue;
      }
      const result = await parser.parse(context);
      if (result) {
        diag.parseMatched = true;
        logger.debug(`[booking-email] ${parser.name} parsed message ${context.messageId} into booking ${result.platformBookingId}`);
        return { parsed: result, diagnostics };
      }
      diag.parseMatched = false;
    } catch (error) {
      diag.parseMatched = false;
      diag.parseChecks = [
        ...(diag.parseChecks ?? []),
        { label: 'parse error', passed: false, value: (error as Error).message },
      ];
      logger.warn(`[booking-email] Parser ${parser.name} failed for ${context.messageId}: ${(error as Error).message}`);
    }
  }
  return { parsed: null, diagnostics };
};

const syncAddons = async (
  bookingId: number,
  eventId: number,
  addons: ParsedBookingEvent['addons'] | undefined,
  transaction: Transaction,
): Promise<void> => {
  if (addons === undefined) {
    return;
  }
  await BookingAddon.destroy({ where: { bookingId }, transaction });
  if (!addons || addons.length === 0) {
    return;
  }

  for (const addon of addons) {
    const record = BookingAddon.build(
      {
        bookingId,
        addonId: addon.addonId ?? null,
        platformAddonId: addon.platformAddonId ?? null,
        platformAddonName: addon.platformAddonName ?? null,
        quantity: addon.quantity ?? 1,
        unitPrice: normalizeDecimal(addon.unitPrice ?? null),
        totalPrice: normalizeDecimal(addon.totalPrice ?? null),
        currency: addon.currency ?? null,
        taxAmount: normalizeDecimal(addon.taxAmount ?? null),
        isIncluded: addon.included ?? false,
        metadata: addon.metadata ?? null,
        sourceEventId: eventId,
      } as BookingAddon,
    );
    await record.save({ transaction });
  }
};

const isValidDateValue = (value: unknown): value is Date =>
  value instanceof Date && Number.isFinite(value.valueOf());

type RefundReconciliationOutcome = {
  originalAmount: string;
  originalCurrency: string;
  convertedAmount: string;
  convertedCurrency: string;
  fxRate: string;
  fxRateDate: string;
  fxRateSource: string;
  reusedPriorConversion?: boolean;
  skippedReason?: string;
};

const reconcileRefundDerivedFields = async (
  booking: Booking,
  event: ParsedBookingEvent,
  patch: Record<string, unknown>,
  options: {
    priorEventPayload?: unknown;
    eventOccurredAt: Date;
  },
): Promise<RefundReconciliationOutcome | null> => {
  const shouldReconcile =
    event.paymentStatus === 'partial' ||
    event.paymentStatus === 'refunded' ||
    patch.refundedAmount !== undefined;
  if (!shouldReconcile) {
    return null;
  }

  const parsedRefundRaw = parseDecimalNumber(patch.refundedAmount);
  if (parsedRefundRaw === null) {
    return null;
  }
  const parsedRefund = roundMoney(Math.max(parsedRefundRaw, 0));

  const sourceCurrency =
    normalizeCurrencyCode(patch.refundedCurrency) ??
    normalizeCurrencyCode(booking.refundedCurrency) ??
    normalizeCurrencyCode(patch.currency) ??
    normalizeCurrencyCode(booking.currency);
  const targetCurrency =
    normalizeCurrencyCode(patch.currency) ??
    normalizeCurrencyCode(booking.currency) ??
    sourceCurrency;
  if (!sourceCurrency || !targetCurrency) {
    return null;
  }

  let convertedRefund = parsedRefund;
  let fxRate = 1;
  let fxRateDate = formatFxLookupDate(options.eventOccurredAt);
  let fxRateSource = sourceCurrency === targetCurrency ? 'identity' : 'unknown';
  let reusedPriorConversion = false;

  if (sourceCurrency !== targetCurrency) {
    const priorConversion = parseRefundConversionPayload(options.priorEventPayload ?? null);
    if (
      priorConversion &&
      priorConversion.originalCurrency === sourceCurrency &&
      priorConversion.convertedCurrency === targetCurrency &&
      amountsRoughlyEqual(priorConversion.originalAmount, parsedRefund)
    ) {
      convertedRefund = roundMoney(Math.max(priorConversion.convertedAmount, 0));
      fxRate = priorConversion.fxRate ?? roundMoney(convertedRefund / Math.max(parsedRefund, REFUND_RECON_EPSILON));
      fxRateDate = priorConversion.fxRateDate ?? fxRateDate;
      fxRateSource = priorConversion.fxRateSource ?? 'prior-event-payload';
      reusedPriorConversion = true;
    } else {
      const resolved = await resolveRefundFxRate(sourceCurrency, targetCurrency, options.eventOccurredAt);
      if (!resolved) {
        logger.warn(
          `[booking-email] Unable to resolve refund FX rate ${sourceCurrency}->${targetCurrency} for ${booking.platform}:${booking.platformBookingId}`,
        );
        delete patch.refundedAmount;
        delete patch.refundedCurrency;
        return {
          originalAmount: normalizeDecimal(parsedRefund) ?? '0.00',
          originalCurrency: sourceCurrency,
          convertedAmount: normalizeDecimal(parsedRefund) ?? '0.00',
          convertedCurrency: sourceCurrency,
          fxRate: '1.000000',
          fxRateDate,
          fxRateSource: 'unresolved',
          skippedReason: 'fx_rate_unavailable',
        };
      }

      fxRate = resolved.rate;
      fxRateDate = resolved.rateDate;
      fxRateSource = resolved.rateSource;
      convertedRefund = roundMoney(Math.max(parsedRefund * fxRate, 0));
    }
  }

  const existingRefund = parseDecimalNumber(booking.refundedAmount);
  const effectiveRefund =
    existingRefund !== null && existingRefund > convertedRefund ? existingRefund : convertedRefund;
  patch.refundedAmount = effectiveRefund;

  const netAmount =
    parseDecimalNumber(patch.priceNet) ??
    parseDecimalNumber(booking.priceNet) ??
    parseDecimalNumber(patch.baseAmount) ??
    parseDecimalNumber(booking.baseAmount);
  if (netAmount === null) {
    return {
      originalAmount: normalizeDecimal(parsedRefund) ?? '0.00',
      originalCurrency: sourceCurrency,
      convertedAmount: normalizeDecimal(convertedRefund) ?? '0.00',
      convertedCurrency: targetCurrency,
      fxRate: fxRate.toFixed(6),
      fxRateDate,
      fxRateSource,
      ...(reusedPriorConversion ? { reusedPriorConversion: true } : {}),
      skippedReason: 'missing_net_amount',
    };
  }

  const remaining = Math.max(netAmount - effectiveRefund, 0);
  patch.baseAmount = remaining;
  patch.refundedCurrency = targetCurrency;

  if (event.paymentStatus === 'partial' || event.paymentStatus === 'refunded') {
    event.paymentStatus = remaining <= 0 ? 'refunded' : 'partial';
  }

  return {
    originalAmount: normalizeDecimal(parsedRefund) ?? '0.00',
    originalCurrency: sourceCurrency,
    convertedAmount: normalizeDecimal(convertedRefund) ?? '0.00',
    convertedCurrency: targetCurrency,
    fxRate: fxRate.toFixed(6),
    fxRateDate,
    fxRateSource,
    ...(reusedPriorConversion ? { reusedPriorConversion: true } : {}),
  };
};

type PendingAddonRefundAction = {
  id: string;
  status: string;
  addonKey: string;
  quantity: number;
};

const normalizePendingAddonRefundActions = (value: unknown): PendingAddonRefundAction[] => {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry): PendingAddonRefundAction | null => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      const record = entry as Record<string, unknown>;
      const addonKey = String(record.addonKey ?? '').trim();
      if (!['cocktails', 'tshirts', 'photos'].includes(addonKey)) {
        return null;
      }
      const quantity = Math.max(0, Math.round(Number(record.quantity ?? 0) || 0));
      if (quantity <= 0) {
        return null;
      }
      return {
        id: String(record.id ?? '').trim(),
        status: String(record.status ?? '').trim() || 'pending',
        addonKey,
        quantity,
      };
    })
    .filter((entry): entry is PendingAddonRefundAction => entry !== null);
};

const consumePendingAddonRefundActionsFromExternalRefund = (
  booking: Booking,
  event: ParsedBookingEvent,
  patch: Record<string, unknown>,
  eventOccurredAt: Date,
): Record<string, unknown> | null => {
  if (event.platform !== 'viator' || getRezdySource(event)) {
    return null;
  }
  if (event.paymentStatus !== 'partial' && event.paymentStatus !== 'refunded' && patch.refundedAmount === undefined) {
    return null;
  }
  if (event.status === 'cancelled' || event.paymentStatus === 'refunded') {
    return null;
  }

  const existingActionsRaw = Array.isArray(booking.addonRefundActions)
    ? (booking.addonRefundActions as Record<string, unknown>[])
    : [];
  const pendingActions = normalizePendingAddonRefundActions(existingActionsRaw).filter(
    (entry) => entry.status === 'pending',
  );
  if (pendingActions.length === 0) {
    return null;
  }

  const snapshot =
    booking.addonsSnapshot && typeof booking.addonsSnapshot === 'object'
      ? { ...(booking.addonsSnapshot as Record<string, unknown>) }
      : {};
  const extras =
    snapshot.extras && typeof snapshot.extras === 'object'
      ? { ...(snapshot.extras as Record<string, unknown>) }
      : {};
  const consumedByKey: Record<string, number> = {};
  pendingActions.forEach((action) => {
    const current = Math.max(0, Math.round(Number(extras[action.addonKey] ?? 0) || 0));
    const consumed = Math.min(current, action.quantity);
    if (consumed <= 0) {
      return;
    }
    extras[action.addonKey] = Math.max(current - consumed, 0);
    consumedByKey[action.addonKey] = (consumedByKey[action.addonKey] ?? 0) + consumed;
  });

  if (Object.keys(consumedByKey).length === 0) {
    return null;
  }

  snapshot.extras = extras;
  booking.addonsSnapshot = snapshot;

  const consumedAt = eventOccurredAt.toISOString();
  const nextActions = existingActionsRaw.map((entry) => {
    const match = pendingActions.find((candidate) => candidate.id && candidate.id === String(entry.id ?? ''));
    if (!match || !consumedByKey[match.addonKey]) {
      return entry;
    }
    return {
      ...entry,
      status: 'completed',
      completedAt: consumedAt,
      completedSource: 'viator_refund_email',
      refundedAmount: patch.refundedAmount ?? null,
      updatedAt: consumedAt,
    };
  });
  booking.addonRefundActions = nextActions;

  return {
    platform: event.platform,
    consumedByKey,
    refundedAmount: patch.refundedAmount ?? null,
    completedAt: consumedAt,
  };
};

const deriveViatorAmendedStartAt = (
  booking: Booking,
  patch: Record<string, unknown>,
  event: ParsedBookingEvent,
): Date | null => {
  if (event.platform !== 'viator' || event.status !== 'amended') {
    return null;
  }
  if (patch.experienceStartAt !== undefined && patch.experienceStartAt !== null) {
    return null;
  }
  const nextDate =
    typeof patch.experienceDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(patch.experienceDate.trim())
      ? patch.experienceDate.trim()
      : null;
  if (!nextDate) {
    return null;
  }
  if (!isValidDateValue(booking.experienceStartAt)) {
    return null;
  }

  const currentStartAt = dayjs(booking.experienceStartAt).tz(VIATOR_TIMEZONE);
  if (!currentStartAt.isValid()) {
    return null;
  }
  const nextStartAt = dayjs.tz(
    `${nextDate} ${currentStartAt.format('HH:mm:ss')}`,
    'YYYY-MM-DD HH:mm:ss',
    VIATOR_TIMEZONE,
  );
  return nextStartAt.isValid() ? nextStartAt.toDate() : null;
};

const normalizeNameForMatch = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return normalized || null;
};

export const normalizeProductForMatch = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const canonical = canonicalizeProductLabel(value) ?? value;
  const mappedName = CANONICAL_TO_PRODUCT_NAME[canonical] ?? canonical;
  const normalized = sanitizeProductSource(mappedName)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return normalized || null;
};

const isAirbnbCancellationPlaceholderId = (platform: BookingPlatform, platformBookingId: string): boolean =>
  platform === 'airbnb' && platformBookingId.startsWith(AIRBNB_CANCELLATION_PLACEHOLDER_PREFIX);

const AIRBNB_AMENDMENT_PLACEHOLDER_PREFIX = 'airbnb-amend-';

const isAirbnbAmendmentPlaceholderId = (platform: BookingPlatform, platformBookingId: string): boolean =>
  platform === 'airbnb' && platformBookingId.startsWith(AIRBNB_AMENDMENT_PLACEHOLDER_PREFIX);

const findAirbnbCancellationMatch = async (
  event: ParsedBookingEvent,
  transaction: Transaction,
): Promise<Booking | null> => {
  if (event.platform !== 'airbnb' || event.status !== 'cancelled') {
    return null;
  }

  const fields = event.bookingFields ?? {};
  const targetFirst = normalizeNameForMatch(fields.guestFirstName ?? null);
  const targetLast = normalizeNameForMatch(fields.guestLastName ?? null);
  if (!targetFirst && !targetLast) {
    return null;
  }

  const targetPartySize = typeof fields.partySizeTotal === 'number' && Number.isFinite(fields.partySizeTotal)
    ? fields.partySizeTotal
    : null;
  const targetExperienceDate = typeof fields.experienceDate === 'string' && fields.experienceDate.trim().length > 0
    ? fields.experienceDate.trim()
    : null;
  const targetStartAt = isValidDateValue(fields.experienceStartAt) ? fields.experienceStartAt : null;
  const targetProduct = normalizeProductForMatch(fields.productName ?? null);

  if (!targetExperienceDate && !targetStartAt && targetPartySize == null && !targetProduct) {
    return null;
  }

  const where: Record<string, unknown> = {
    platform: 'airbnb',
    status: { [Op.ne]: 'cancelled' },
  };

  if (targetExperienceDate) {
    where.experienceDate = targetExperienceDate;
  }
  if (targetPartySize != null) {
    where.partySizeTotal = targetPartySize;
  }
  if (targetStartAt) {
    const rangeMs = 6 * 60 * 60 * 1000;
    where.experienceStartAt = {
      [Op.between]: [new Date(targetStartAt.getTime() - rangeMs), new Date(targetStartAt.getTime() + rangeMs)],
    };
  }

  const candidates = await Booking.findAll({
    where,
    order: [
      ['statusChangedAt', 'DESC'],
      ['createdAt', 'DESC'],
    ],
    limit: 30,
    transaction,
  });

  if (candidates.length === 0) {
    return null;
  }

  const scoreCandidate = (candidate: Booking): number => {
    const candidateFirst = normalizeNameForMatch(candidate.guestFirstName ?? null);
    const candidateLast = normalizeNameForMatch(candidate.guestLastName ?? null);
    let score = 0;

    if (targetFirst) {
      if (candidateFirst === targetFirst) {
        score += 4;
      } else {
        return -1;
      }
    }
    if (targetLast) {
      if (candidateLast === targetLast) {
        score += 4;
      } else {
        return -1;
      }
    }

    if (targetPartySize != null && candidate.partySizeTotal === targetPartySize) {
      score += 2;
    }
    if (targetExperienceDate && candidate.experienceDate === targetExperienceDate) {
      score += 2;
    }
    if (targetProduct) {
      const candidateProduct = normalizeProductForMatch(candidate.productName ?? null);
      if (candidateProduct) {
        if (candidateProduct === targetProduct) {
          score += 2;
        } else {
          return -1;
        }
      }
    }
    if (targetStartAt && isValidDateValue(candidate.experienceStartAt)) {
      const minutesDiff = Math.abs(candidate.experienceStartAt.getTime() - targetStartAt.getTime()) / 60000;
      if (minutesDiff <= 30) {
        score += 3;
      } else if (minutesDiff <= 180) {
        score += 1;
      }
    }

    return score;
  };

  const scored = candidates
    .map((candidate) => ({ candidate, score: scoreCandidate(candidate) }))
    .filter((entry) => entry.score >= 8)
    .sort((left, right) => right.score - left.score);

  if (scored.length === 0) {
    return null;
  }
  if (scored.length > 1 && scored[0].score === scored[1].score) {
    return null;
  }

  return scored[0].candidate;
};

const findAirbnbAmendmentMatch = async (
  event: ParsedBookingEvent,
  transaction: Transaction,
): Promise<Booking | null> => {
  if (
    event.platform !== 'airbnb'
    || event.status !== 'amended'
    || !isAirbnbAmendmentPlaceholderId(event.platform, event.platformBookingId)
  ) {
    return null;
  }

  const fields = event.bookingFields ?? {};
  const targetFirst = normalizeNameForMatch(fields.guestFirstName ?? null);
  const targetLast = normalizeNameForMatch(fields.guestLastName ?? null);
  const targetExperienceDate = typeof fields.experienceDate === 'string' && fields.experienceDate.trim()
    ? fields.experienceDate.trim()
    : null;
  const targetStartAt = isValidDateValue(fields.experienceStartAt) ? fields.experienceStartAt : null;

  // A guest name plus an event date/time is required. Never create a new
  // booking from an identifier-free alteration if it cannot be matched
  // uniquely to an existing reservation.
  if ((!targetFirst && !targetLast) || (!targetExperienceDate && !targetStartAt)) {
    return null;
  }

  const where: Record<string, unknown> = {
    platform: 'airbnb',
    status: { [Op.ne]: 'cancelled' },
  };
  if (targetExperienceDate) {
    where.experienceDate = targetExperienceDate;
  }
  if (targetStartAt) {
    const rangeMs = 3 * 60 * 60 * 1000;
    where.experienceStartAt = {
      [Op.between]: [new Date(targetStartAt.getTime() - rangeMs), new Date(targetStartAt.getTime() + rangeMs)],
    };
  }

  const candidates = await Booking.findAll({
    where,
    order: [['createdAt', 'DESC']],
    limit: 30,
    transaction,
  });

  const scored = candidates
    .map((candidate) => {
      const candidateFirst = normalizeNameForMatch(candidate.guestFirstName ?? null);
      const candidateLast = normalizeNameForMatch(candidate.guestLastName ?? null);
      let score = 0;
      if (targetFirst) {
        if (candidateFirst !== targetFirst) return { candidate, score: -1 };
        score += 4;
      }
      if (targetLast) {
        if (candidateLast !== targetLast) return { candidate, score: -1 };
        score += 4;
      }
      if (targetExperienceDate && candidate.experienceDate === targetExperienceDate) score += 2;
      if (targetStartAt && isValidDateValue(candidate.experienceStartAt)) {
        const minutesDiff = Math.abs(candidate.experienceStartAt.getTime() - targetStartAt.getTime()) / 60000;
        if (minutesDiff <= 30) score += 3;
        else if (minutesDiff <= 180) score += 1;
      }
      return { candidate, score };
    })
    .filter((entry) => entry.score >= 6)
    .sort((left, right) => right.score - left.score);

  if (scored.length === 0 || (scored.length > 1 && scored[0].score === scored[1].score)) {
    return null;
  }
  return scored[0].candidate;
};

export const applyParsedEvent = async (
  email: BookingEmail,
  event: ParsedBookingEvent,
  options: { isReprocess?: boolean; scopedHints?: ScopedReprocessHint[]; transaction?: Transaction;
    productAccess?: { productTypeIds: number[]; bookingIds: number[] } } = {},
): Promise<number | null> => {
  const apply = async (transaction: Transaction): Promise<number | null> => {
    await lockGygEmailDelivery(event.platform, event.platformBookingId, transaction);
    const scopedHints = normalizeScopedReprocessHints(options.scopedHints);
    const isScopedReprocess = scopedHints.length > 0;
    const includesScopedRefund = scopedHints.includes('refund');
    const eventOccurredAt = event.occurredAt ?? event.sourceReceivedAt ?? email.receivedAt ?? new Date();
    const rezdyMatch = await resolveRezdyBookingIdentity(event, transaction);
    let priorEvent: BookingEvent | null = null;
    if (options.isReprocess && email.messageId && !isScopedReprocess) {
      const priorEventForSameBooking = await BookingEvent.findOne({
        where: { emailMessageId: email.messageId, platform: event.platform },
        include: [
          {
            model: Booking,
            as: 'booking',
            required: true,
            attributes: ['id', 'platform', 'platformBookingId'],
            where: {
              platform: event.platform,
              platformBookingId: event.platformBookingId,
            },
          },
        ],
        order: [['id', 'DESC']],
        transaction,
      });

      if (priorEventForSameBooking) {
        priorEvent = priorEventForSameBooking;
      } else {
        // Fallback only for one-event emails where booking ID normalization changed on reprocess.
        const fallbackCandidates = await BookingEvent.findAll({
          where: { emailMessageId: email.messageId, platform: event.platform },
          attributes: ['id', 'bookingId'],
          order: [['id', 'DESC']],
          limit: 2,
          transaction,
        });
        if (fallbackCandidates.length === 1) {
          priorEvent = fallbackCandidates[0];
        }
      }
    }

    let booking = rezdyMatch ?? await Booking.findOne({
      where: {
        platform: event.platform,
        platformBookingId: event.platformBookingId,
      },
      transaction,
    });

    if (!booking) {
      booking = await findAirbnbCancellationMatch(event, transaction);
    }

    if (!booking) {
      booking = await findAirbnbAmendmentMatch(event, transaction);
    }

    if (!booking && priorEvent?.bookingId) {
      booking = await Booking.findByPk(priorEvent.bookingId, { transaction });
    }
    if (booking) {
      // Re-read after acquiring the same row lock used by manual force actions.
      // A provider snapshot read before a concurrent correction must not save
      // its stale in-memory values after that correction commits.
      booking = await Booking.findOne({ where: { id: booking.id }, transaction, lock: true });
      if (!booking) throw new Error('The booking changed during ingestion. Retry this email.');
    }
    if (booking && await suppressPreparedUpgradeProviderReplay(booking, eventOccurredAt, transaction)) {
      if (!priorEvent) await BookingEvent.create({ bookingId: booking.id, emailId: email.id,
        emailMessageId: email.messageId, platform: event.platform, eventType: 'replayed',
        statusAfter: booking.status, occurredAt: eventOccurredAt, processedAt: new Date(),
        eventPayload: { source: 'email', applied: false, skipReason: 'prepared_upgrade_authoritative', providerEvent: event.rawPayload ?? null },
      } as unknown as BookingEvent, { transaction });
      return booking.id;
    }
    if (options.productAccess) {
      await assertReprocessedBookingScope(booking, options.productAccess, transaction);
      if (priorEvent && String(priorEvent.bookingId) !== String(booking!.id)) {
        throw new HttpError(409, 'Reprocessing would merge booking identities. Company administration must review it.');
      }
    }

    if (booking && await isGygApiOwnedBooking(booking, transaction)) {
      if (!priorEvent) await BookingEvent.create({ bookingId: booking.id, emailId: email.id,
        emailMessageId: email.messageId, platform: event.platform, eventType: 'replayed',
        statusAfter: booking.status, occurredAt: eventOccurredAt, processedAt: new Date(),
        eventPayload: { source: 'email', applied: false, skipReason: 'getyourguide_api_authoritative',
          providerEvent: event.rawPayload ?? null } } as unknown as BookingEvent, { transaction });
      return booking.id;
    }

    if (!booking && isAirbnbCancellationPlaceholderId(event.platform, event.platformBookingId)) {
      throw new Error('Unable to match Airbnb cancellation email to an existing booking');
    }

    if (!booking && isAirbnbAmendmentPlaceholderId(event.platform, event.platformBookingId)) {
      throw new Error('Unable to match Airbnb amendment email to an existing booking');
    }

    if (!booking && isScopedReprocess) {
      return null;
    }

    if (!booking) {
      booking = Booking.build({
        platform: event.platform,
        platformBookingId: event.platformBookingId,
        status: event.status,
        paymentStatus: event.paymentStatus ?? 'unknown',
        statusChangedAt: eventOccurredAt,
        cancelledAt: event.status === 'cancelled' ? eventOccurredAt : null,
      } as Booking);
      await booking.save({ transaction });
    }

    const bookingRecord = booking;
    if (!bookingRecord) {
      throw new Error('Unable to initialize booking record');
    }

    if (bookingRecord.platform === 'unknown' && event.platform !== 'unknown') {
      bookingRecord.platform = event.platform;
    }
    if (options.isReprocess && priorEvent?.bookingId && bookingRecord.id === priorEvent.bookingId
      && !isRezdyLinkedViatorBooking(bookingRecord, event)) {
      const normalizedBookingId = event.platformBookingId?.trim() ?? '';
      if (normalizedBookingId && bookingRecord.platformBookingId !== normalizedBookingId) {
        bookingRecord.platformBookingId = normalizedBookingId;
      }
      const normalizedOrderId = event.platformOrderId?.trim() ?? '';
      if (normalizedOrderId && bookingRecord.platformOrderId !== normalizedOrderId) {
        bookingRecord.platformOrderId = normalizedOrderId;
      }
    }

    const lastMutationAt = bookingRecord.statusChangedAt ?? bookingRecord.createdAt ?? null;
    if (!isScopedReprocess && lastMutationAt && eventOccurredAt <= lastMutationAt) {
      const localOverride = await findNewerLocalBookingOverride(bookingRecord.id, eventOccurredAt, transaction);
      if (localOverride) {
        if (!priorEvent) await BookingEvent.create({ bookingId: bookingRecord.id, emailId: email.id,
          emailMessageId: email.messageId, platform: bookingRecord.platform, eventType: 'note', statusAfter: bookingRecord.status,
          occurredAt: eventOccurredAt, ingestedAt: new Date(), processedAt: new Date(),
          eventPayload: { ...event.rawPayload, localOverrideSkipped: true, localOverrideEventId: localOverride.id,
            skipReason: 'older_than_local_manifest_action' } } as unknown as BookingEvent, { transaction });
        return bookingRecord.id;
      }
    }
    const isOlderEvent = Boolean(lastMutationAt && eventOccurredAt < lastMutationAt);
    const isStaleRezdySnapshot = isOlderEvent && (getRezdySource(event) || isRezdyLinkedViatorBooking(bookingRecord, event));
    const staleSource = getRezdySource(event);
    if (isStaleRezdySnapshot && staleSource && !isScopedReprocess
      && (staleSource.refundTotal !== undefined || staleSource.refundAmount !== undefined)) {
      const refundCheck: ParsedBookingEvent = { ...event, bookingFields: { currency: bookingRecord.currency } };
      await applyRezdyFinancials(bookingRecord, refundCheck, transaction, { refundOnly: true });
      if (Number(refundCheck.bookingFields?.refundedAmount ?? 0) > Number(bookingRecord.refundedAmount ?? 0)) {
        throw new Error('Out-of-order Rezdy refund has not been recorded. Use refund-only reprocessing to reconcile it without overwriting the newer booking snapshot.');
      }
    }
    const isDuplicateViatorConfirmation = !isScopedReprocess && !isStaleRezdySnapshot && prepareRezdyLinkedViatorEvent(bookingRecord, event);
    if ((isStaleRezdySnapshot || isDuplicateViatorConfirmation) && !isScopedReprocess) {
      // Do not invoke the legacy destructive timeline rebuild for an old Rezdy snapshot.
      // Preserve attendance, manager edits and newer refunds/cancellations, but retain an audit event.
      const source = getRezdySource(event);
      if (source && bookingRecord.platformOrderId !== source.orderId) {
        // An explicit old BR/R identity link remains useful even when its financial snapshot is stale.
        bookingRecord.platformOrderId = source.orderId;
        await bookingRecord.save({ fields: ['platformOrderId'], transaction });
      }
      if (!priorEvent) await BookingEvent.create({
        bookingId: bookingRecord.id, emailId: email.id, emailMessageId: email.messageId,
        platform: bookingRecord.platform, eventType: 'note', statusAfter: bookingRecord.status,
        occurredAt: eventOccurredAt, ingestedAt: new Date(), processedAt: new Date(),
        eventPayload: { ...event.rawPayload, rezdySnapshotSkipped: isDuplicateViatorConfirmation
          ? 'duplicate_viator_confirmation' : 'older_than_current_booking' },
      } as unknown as BookingEvent, { transaction });
      return bookingRecord.id;
    }
    if (isOlderEvent && !isScopedReprocess) {
      const canApplyOlderEvent = event.eventType === 'created' || event.eventType === 'amended';
      if (!canApplyOlderEvent) {
        throw new StaleBookingEventError(event.platform, bookingRecord.platformBookingId, email.messageId);
      }
    }

    if (!isScopedReprocess || includesScopedRefund) await applyRezdyFinancials(bookingRecord, event, transaction, { refundOnly: isScopedReprocess });
    const bookingFields = { ...(event.bookingFields ?? {}) };
    if (!isScopedReprocess && bookingFields.channelId == null) {
      const inferredChannelId = await resolveChannelIdForPlatform(event.platform);
      if (inferredChannelId != null) {
        bookingFields.channelId = inferredChannelId;
      }
    }
    if (!isScopedReprocess && !bookingFields.productId) {
      const aliasMatch = await resolveProductIdFromAliases(bookingFields, transaction);
      if (aliasMatch.productId != null) {
        bookingFields.productId = aliasMatch.productId;
        const aliasProductName = await resolveProductNameById(aliasMatch.productId, transaction);
        if (aliasProductName) {
          bookingFields.productName = aliasProductName;
        }
      } else {
        const canonicalProductName = resolveCanonicalProductName(bookingFields);
        const inferredProductId = await resolveProductIdForCanonical(canonicalProductName);
        if (inferredProductId != null) {
          bookingFields.productId = inferredProductId;
          const inferredProductName = await resolveProductNameById(inferredProductId, transaction);
          if (inferredProductName) {
            bookingFields.productName = inferredProductName;
          } else if (!bookingFields.productName && canonicalProductName) {
            bookingFields.productName = canonicalProductName;
          }
        } else if (aliasMatch.matchedLabel) {
          await recordPendingAlias(aliasMatch.matchedLabel, transaction);
        }
      }
    }
    let partySizeTotalDelta = bookingFields.partySizeTotalDelta ?? null;
    let partySizeAdultsDelta = bookingFields.partySizeAdultsDelta ?? null;
    let addonsExtrasDelta = bookingFields.addonsExtrasDelta ?? null;
    let explicitCocktailDelta =
      addonsExtrasDelta && Object.prototype.hasOwnProperty.call(addonsExtrasDelta, 'cocktails');
    delete bookingFields.partySizeTotalDelta;
    delete bookingFields.partySizeAdultsDelta;
    delete bookingFields.addonsExtrasDelta;

    let patch = normalizePatch(bookingFields);
    // Platform amendments often omit or mask contact details after an experience.
    // Do not discard a usable number captured earlier by the team.
    if (Object.prototype.hasOwnProperty.call(patch, 'guestPhone') && shouldPreserveCustomerPhone(bookingRecord.guestPhone, patch.guestPhone)) {
      delete patch.guestPhone;
    }
    if (event.status === 'cancelled') {
      for (const [key, value] of Object.entries(patch)) {
        if (value === null) {
          delete patch[key];
        }
      }
    }
    if (isScopedReprocess) {
      patch = filterPatchByScopedHints(patch, scopedHints);
    }

    const derivedViatorStartAt = isScopedReprocess ? null : deriveViatorAmendedStartAt(bookingRecord, patch, event);
    if (derivedViatorStartAt) {
      patch.experienceStartAt = derivedViatorStartAt;
    }
    if (!isScopedReprocess) {
      const reassignment = await applyAutomaticBookingReassignmentRules(
        {
          platform: event.platform,
          productId: bookingRecord.productId,
          productName: bookingRecord.productName,
          experienceDate: bookingRecord.experienceDate,
          experienceStartAt: bookingRecord.experienceStartAt,
        },
        patch as BookingFieldPatch,
        { transaction, timezoneName: DEFAULT_BOOKING_TIMEZONE },
      );
      patch = normalizePatch(reassignment.patch);
    }
    const refundReconciliationOutcome =
      (!isScopedReprocess || includesScopedRefund) && !getRezdySource(event)
        ? await reconcileRefundDerivedFields(bookingRecord, event, patch, {
            priorEventPayload: priorEvent?.eventPayload ?? null,
            eventOccurredAt,
          })
        : null;

    const viatorTravellerAddition = parseViatorTravellerAdditionPayload(event.rawPayload);
    const priorViatorTravellerAddition = parseViatorTravellerAdditionPayload(priorEvent?.eventPayload ?? null);
    const viatorTravellerRemoval = parseViatorTravellerRemovalPayload(event.rawPayload);
    const priorViatorTravellerRemoval = parseViatorTravellerRemovalPayload(priorEvent?.eventPayload ?? null);
    const gygTravellerAddition = parseGygTravellerAdditionPayload(event.rawPayload);
    const priorGygTravellerAddition = parseGygTravellerAdditionPayload(priorEvent?.eventPayload ?? null);
    const gygTravellerRemoval = parseGygTravellerRemovalPayload(event.rawPayload);
    const priorGygTravellerRemoval = parseGygTravellerRemovalPayload(priorEvent?.eventPayload ?? null);
    let viatorTravellerAdditionOutcome: Record<string, unknown> | null = null;
    let viatorTravellerRemovalOutcome: Record<string, unknown> | null = null;
    let gygTravellerAdditionOutcome: Record<string, unknown> | null = null;
    let gygTravellerRemovalOutcome: Record<string, unknown> | null = null;

    if (!isScopedReprocess && event.platform === 'viator' && event.status === 'amended' && viatorTravellerAddition) {
      const addedCount = viatorTravellerAddition.addedCount;
      const names = viatorTravellerAddition.names;
      let priorAlreadyApplied = priorViatorTravellerAddition?.applied === true;
      if (!priorAlreadyApplied && options.isReprocess && email.messageId) {
        const priorEventsForEmail = await BookingEvent.findAll({
          where: { emailMessageId: email.messageId, platform: event.platform },
          attributes: ['eventPayload'],
          order: [['id', 'DESC']],
          transaction,
        });
        priorAlreadyApplied = priorEventsForEmail.some((candidateEvent) => {
          const candidatePayload = parseViatorTravellerAdditionPayload(candidateEvent.eventPayload ?? null);
          return candidatePayload?.applied === true;
        });
      }
      const hasExplicitPartyPatch = patch.partySizeTotal !== undefined || patch.partySizeAdults !== undefined;
      const hasExplicitMoneyPatch =
        patch.baseAmount !== undefined || patch.priceNet !== undefined || patch.priceGross !== undefined;
      const noteSegment =
        names.length > 0
          ? `Viator traveller(s) added: ${names.join(', ')}`
          : `Viator traveller(s) added: ${addedCount} (email ${email.messageId})`;

      let applied = false;
      let skippedReason: string | null = null;
      let inferredPerTraveller: number | null = null;
      let inferredAmountDelta: number | null = null;
      let inferredAmountBefore: number | null = null;
      let inferredPartyBefore: number | null = null;

      if (priorAlreadyApplied) {
        skippedReason = 'already_applied_for_email';
      } else {
        if (!hasExplicitPartyPatch) {
          partySizeTotalDelta = (partySizeTotalDelta ?? 0) + addedCount;
          partySizeAdultsDelta = (partySizeAdultsDelta ?? 0) + addedCount;
          applied = true;
        }

        if (!explicitCocktailDelta) {
          const hasCocktailsAddon = await bookingHasCocktailsAddon(bookingRecord, transaction);
          if (hasCocktailsAddon) {
            const nextDelta = { ...(addonsExtrasDelta ?? {}) };
            nextDelta.cocktails = (nextDelta.cocktails ?? 0) + addedCount;
            addonsExtrasDelta = nextDelta;
            explicitCocktailDelta = true;
            applied = true;
          }
        }

        if (!hasExplicitMoneyPatch) {
          const baseBefore =
            parseDecimalNumber(bookingRecord.baseAmount) ??
            parseDecimalNumber(bookingRecord.priceNet) ??
            parseDecimalNumber(bookingRecord.priceGross);
          const partyBefore =
            bookingRecord.partySizeTotal ??
            bookingRecord.partySizeAdults ??
            (typeof patch.partySizeTotal === 'number' ? patch.partySizeTotal : null) ??
            (typeof patch.partySizeAdults === 'number' ? patch.partySizeAdults : null);

          if (
            typeof baseBefore === 'number' &&
            Number.isFinite(baseBefore) &&
            baseBefore > 0 &&
            typeof partyBefore === 'number' &&
            Number.isFinite(partyBefore) &&
            partyBefore > 0
          ) {
            inferredPerTraveller = roundMoney(baseBefore / partyBefore);
            inferredAmountDelta = roundMoney(inferredPerTraveller * addedCount);
            inferredAmountBefore = roundMoney(baseBefore);
            inferredPartyBefore = partyBefore;
            const inferredAmountAfter = roundMoney(baseBefore + inferredAmountDelta);
            patch.baseAmount = normalizeDecimal(inferredAmountAfter);
            patch.priceNet = normalizeDecimal(inferredAmountAfter);
            patch.priceGross = normalizeDecimal(inferredAmountAfter);
            applied = true;
          } else if (!skippedReason) {
            skippedReason = 'insufficient_base_or_party_for_money_inference';
          }
        }
      }

      patch.notes = mergeNoteSegments(bookingRecord.notes, patch.notes as string | null | undefined, noteSegment);

      viatorTravellerAdditionOutcome = {
        addedCount,
        names,
        applied: priorAlreadyApplied || applied,
        appliedThisRun: applied,
        ...(skippedReason ? { skippedReason } : {}),
        ...(inferredPerTraveller !== null
          ? { inferredPerTraveller: normalizeDecimal(inferredPerTraveller) }
          : {}),
        ...(inferredAmountDelta !== null
          ? { inferredAmountDelta: normalizeDecimal(inferredAmountDelta) }
          : {}),
        ...(inferredAmountBefore !== null
          ? { inferredAmountBefore: normalizeDecimal(inferredAmountBefore) }
          : {}),
        ...(inferredPartyBefore !== null ? { inferredPartyBefore } : {}),
      };
    }

    if (!isScopedReprocess && event.platform === 'viator' && event.status === 'amended' && viatorTravellerRemoval) {
      const removedCount = viatorTravellerRemoval.removedCount;
      const names = viatorTravellerRemoval.names;
      let priorAlreadyApplied = priorViatorTravellerRemoval?.applied === true;
      if (!priorAlreadyApplied && options.isReprocess && email.messageId) {
        const priorEventsForEmail = await BookingEvent.findAll({
          where: { emailMessageId: email.messageId, platform: event.platform },
          attributes: ['eventPayload'],
          order: [['id', 'DESC']],
          transaction,
        });
        priorAlreadyApplied = priorEventsForEmail.some((candidateEvent) => {
          const candidatePayload = parseViatorTravellerRemovalPayload(candidateEvent.eventPayload ?? null);
          return candidatePayload?.applied === true;
        });
      }
      const hasExplicitPartyPatch = patch.partySizeTotal !== undefined || patch.partySizeAdults !== undefined;
      const hasExplicitMoneyPatch =
        patch.baseAmount !== undefined || patch.priceNet !== undefined || patch.priceGross !== undefined;
      const noteSegment =
        names.length > 0
          ? `Viator traveller(s) removed: ${names.join(', ')}`
          : `Viator traveller(s) removed: ${removedCount} (email ${email.messageId})`;

      let applied = false;
      let skippedReason: string | null = null;
      let inferredPerTraveller: number | null = null;
      let inferredAmountDelta: number | null = null;
      let inferredAmountBefore: number | null = null;
      let inferredPartyBefore: number | null = null;

      if (priorAlreadyApplied) {
        skippedReason = 'already_applied_for_email';
      } else {
        if (!hasExplicitPartyPatch) {
          partySizeTotalDelta = (partySizeTotalDelta ?? 0) - removedCount;
          partySizeAdultsDelta = (partySizeAdultsDelta ?? 0) - removedCount;
          applied = true;
        }

        if (!explicitCocktailDelta) {
          const hasCocktailsAddon = await bookingHasCocktailsAddon(bookingRecord, transaction);
          if (hasCocktailsAddon) {
            const nextDelta = { ...(addonsExtrasDelta ?? {}) };
            nextDelta.cocktails = (nextDelta.cocktails ?? 0) - removedCount;
            addonsExtrasDelta = nextDelta;
            explicitCocktailDelta = true;
            applied = true;
          }
        }

        if (!hasExplicitMoneyPatch) {
          const baseBefore =
            parseDecimalNumber(bookingRecord.baseAmount) ??
            parseDecimalNumber(bookingRecord.priceNet) ??
            parseDecimalNumber(bookingRecord.priceGross);
          const partyBefore =
            bookingRecord.partySizeTotal ??
            bookingRecord.partySizeAdults ??
            (typeof patch.partySizeTotal === 'number' ? patch.partySizeTotal : null) ??
            (typeof patch.partySizeAdults === 'number' ? patch.partySizeAdults : null);

          if (
            typeof baseBefore === 'number' &&
            Number.isFinite(baseBefore) &&
            baseBefore > 0 &&
            typeof partyBefore === 'number' &&
            Number.isFinite(partyBefore) &&
            partyBefore > 0
          ) {
            inferredPerTraveller = roundMoney(baseBefore / partyBefore);
            inferredAmountDelta = roundMoney(inferredPerTraveller * removedCount);
            inferredAmountBefore = roundMoney(baseBefore);
            inferredPartyBefore = partyBefore;
            const inferredAmountAfter = roundMoney(Math.max(0, baseBefore - inferredAmountDelta));
            patch.baseAmount = normalizeDecimal(inferredAmountAfter);
            patch.priceNet = normalizeDecimal(inferredAmountAfter);
            patch.priceGross = normalizeDecimal(inferredAmountAfter);
            applied = true;
          } else if (!skippedReason) {
            skippedReason = 'insufficient_base_or_party_for_money_inference';
          }
        }
      }

      patch.notes = mergeNoteSegments(bookingRecord.notes, patch.notes as string | null | undefined, noteSegment);

      viatorTravellerRemovalOutcome = {
        removedCount,
        names,
        applied: priorAlreadyApplied || applied,
        appliedThisRun: applied,
        ...(skippedReason ? { skippedReason } : {}),
        ...(inferredPerTraveller !== null
          ? { inferredPerTraveller: normalizeDecimal(inferredPerTraveller) }
          : {}),
        ...(inferredAmountDelta !== null
          ? { inferredAmountDelta: normalizeDecimal(inferredAmountDelta) }
          : {}),
        ...(inferredAmountBefore !== null
          ? { inferredAmountBefore: normalizeDecimal(inferredAmountBefore) }
          : {}),
        ...(inferredPartyBefore !== null ? { inferredPartyBefore } : {}),
      };
    }

    if (!isScopedReprocess && event.platform === 'getyourguide' && event.status === 'amended' && gygTravellerAddition) {
      const addedCount = gygTravellerAddition.addedCount;
      const names = gygTravellerAddition.names;
      let priorAlreadyApplied = priorGygTravellerAddition?.applied === true;
      if (!priorAlreadyApplied && options.isReprocess && email.messageId) {
        const priorEventsForEmail = await BookingEvent.findAll({
          where: { emailMessageId: email.messageId, platform: event.platform },
          attributes: ['eventPayload'],
          order: [['id', 'DESC']],
          transaction,
        });
        priorAlreadyApplied = priorEventsForEmail.some((candidateEvent) => {
          const candidatePayload = parseGygTravellerAdditionPayload(candidateEvent.eventPayload ?? null);
          return candidatePayload?.applied === true;
        });
      }
      const hasExplicitPartyPatch = patch.partySizeTotal !== undefined || patch.partySizeAdults !== undefined;
      const hasExplicitMoneyPatch =
        patch.baseAmount !== undefined || patch.priceNet !== undefined || patch.priceGross !== undefined;
      const noteSegment =
        names.length > 0
          ? `GetYourGuide traveller(s) added: ${names.join(', ')}`
          : `GetYourGuide traveller(s) added: ${addedCount} (email ${email.messageId})`;

      let applied = false;
      let skippedReason: string | null = null;
      let inferredPerTraveller: number | null = null;
      let inferredAmountDelta: number | null = null;
      let inferredAmountBefore: number | null = null;
      let inferredPartyBefore: number | null = null;

      if (priorAlreadyApplied) {
        skippedReason = 'already_applied_for_email';
      } else {
        if (!hasExplicitPartyPatch) {
          partySizeTotalDelta = (partySizeTotalDelta ?? 0) + addedCount;
          partySizeAdultsDelta = (partySizeAdultsDelta ?? 0) + addedCount;
          applied = true;
        }

        if (!hasExplicitMoneyPatch) {
          const baseBefore =
            parseDecimalNumber(bookingRecord.baseAmount) ??
            parseDecimalNumber(bookingRecord.priceNet) ??
            parseDecimalNumber(bookingRecord.priceGross);
          const partyBefore =
            bookingRecord.partySizeTotal ??
            bookingRecord.partySizeAdults ??
            (typeof patch.partySizeTotal === 'number' ? patch.partySizeTotal : null) ??
            (typeof patch.partySizeAdults === 'number' ? patch.partySizeAdults : null);

          if (
            typeof baseBefore === 'number' &&
            Number.isFinite(baseBefore) &&
            baseBefore > 0 &&
            typeof partyBefore === 'number' &&
            Number.isFinite(partyBefore) &&
            partyBefore > 0
          ) {
            inferredPerTraveller = roundMoney(baseBefore / partyBefore);
            inferredAmountDelta = roundMoney(inferredPerTraveller * addedCount);
            inferredAmountBefore = roundMoney(baseBefore);
            inferredPartyBefore = partyBefore;
            const inferredAmountAfter = roundMoney(baseBefore + inferredAmountDelta);
            patch.baseAmount = normalizeDecimal(inferredAmountAfter);
            patch.priceNet = normalizeDecimal(inferredAmountAfter);
            patch.priceGross = normalizeDecimal(inferredAmountAfter);
            applied = true;
          } else if (!skippedReason) {
            skippedReason = 'insufficient_base_or_party_for_money_inference';
          }
        }
      }

      patch.notes = mergeNoteSegments(bookingRecord.notes, patch.notes as string | null | undefined, noteSegment);

      gygTravellerAdditionOutcome = {
        addedCount,
        names,
        applied: priorAlreadyApplied || applied,
        appliedThisRun: applied,
        ...(skippedReason ? { skippedReason } : {}),
        ...(inferredPerTraveller !== null
          ? { inferredPerTraveller: normalizeDecimal(inferredPerTraveller) }
          : {}),
        ...(inferredAmountDelta !== null
          ? { inferredAmountDelta: normalizeDecimal(inferredAmountDelta) }
          : {}),
        ...(inferredAmountBefore !== null
          ? { inferredAmountBefore: normalizeDecimal(inferredAmountBefore) }
          : {}),
        ...(inferredPartyBefore !== null ? { inferredPartyBefore } : {}),
      };
    }

    if (!isScopedReprocess && event.platform === 'getyourguide' && event.status === 'amended' && gygTravellerRemoval) {
      const removedCount = gygTravellerRemoval.removedCount;
      const names = gygTravellerRemoval.names;
      let priorAlreadyApplied = priorGygTravellerRemoval?.applied === true;
      if (!priorAlreadyApplied && options.isReprocess && email.messageId) {
        const priorEventsForEmail = await BookingEvent.findAll({
          where: { emailMessageId: email.messageId, platform: event.platform },
          attributes: ['eventPayload'],
          order: [['id', 'DESC']],
          transaction,
        });
        priorAlreadyApplied = priorEventsForEmail.some((candidateEvent) => {
          const candidatePayload = parseGygTravellerRemovalPayload(candidateEvent.eventPayload ?? null);
          return candidatePayload?.applied === true;
        });
      }
      const hasExplicitPartyPatch = patch.partySizeTotal !== undefined || patch.partySizeAdults !== undefined;
      const hasExplicitMoneyPatch =
        patch.baseAmount !== undefined || patch.priceNet !== undefined || patch.priceGross !== undefined;
      const noteSegment =
        names.length > 0
          ? `GetYourGuide traveller(s) removed: ${names.join(', ')}`
          : `GetYourGuide traveller(s) removed: ${removedCount} (email ${email.messageId})`;

      let applied = false;
      let skippedReason: string | null = null;
      let inferredPerTraveller: number | null = null;
      let inferredAmountDelta: number | null = null;
      let inferredAmountBefore: number | null = null;
      let inferredPartyBefore: number | null = null;

      if (priorAlreadyApplied) {
        skippedReason = 'already_applied_for_email';
      } else {
        if (!hasExplicitPartyPatch) {
          partySizeTotalDelta = (partySizeTotalDelta ?? 0) - removedCount;
          partySizeAdultsDelta = (partySizeAdultsDelta ?? 0) - removedCount;
          applied = true;
        }

        if (!hasExplicitMoneyPatch) {
          const baseBefore =
            parseDecimalNumber(bookingRecord.baseAmount) ??
            parseDecimalNumber(bookingRecord.priceNet) ??
            parseDecimalNumber(bookingRecord.priceGross);
          const partyBefore =
            bookingRecord.partySizeTotal ??
            bookingRecord.partySizeAdults ??
            (typeof patch.partySizeTotal === 'number' ? patch.partySizeTotal : null) ??
            (typeof patch.partySizeAdults === 'number' ? patch.partySizeAdults : null);

          if (
            typeof baseBefore === 'number' &&
            Number.isFinite(baseBefore) &&
            baseBefore > 0 &&
            typeof partyBefore === 'number' &&
            Number.isFinite(partyBefore) &&
            partyBefore > 0
          ) {
            inferredPerTraveller = roundMoney(baseBefore / partyBefore);
            inferredAmountDelta = roundMoney(inferredPerTraveller * removedCount);
            inferredAmountBefore = roundMoney(baseBefore);
            inferredPartyBefore = partyBefore;
            const inferredAmountAfter = roundMoney(Math.max(0, baseBefore - inferredAmountDelta));
            patch.baseAmount = normalizeDecimal(inferredAmountAfter);
            patch.priceNet = normalizeDecimal(inferredAmountAfter);
            patch.priceGross = normalizeDecimal(inferredAmountAfter);
            applied = true;
          } else if (!skippedReason) {
            skippedReason = 'insufficient_base_or_party_for_money_inference';
          }
        }
      }

      patch.notes = mergeNoteSegments(bookingRecord.notes, patch.notes as string | null | undefined, noteSegment);

      gygTravellerRemovalOutcome = {
        removedCount,
        names,
        applied: priorAlreadyApplied || applied,
        appliedThisRun: applied,
        ...(skippedReason ? { skippedReason } : {}),
        ...(inferredPerTraveller !== null
          ? { inferredPerTraveller: normalizeDecimal(inferredPerTraveller) }
          : {}),
        ...(inferredAmountDelta !== null
          ? { inferredAmountDelta: normalizeDecimal(inferredAmountDelta) }
          : {}),
        ...(inferredAmountBefore !== null
          ? { inferredAmountBefore: normalizeDecimal(inferredAmountBefore) }
          : {}),
        ...(inferredPartyBefore !== null ? { inferredPartyBefore } : {}),
      };
    }

    if (Object.keys(patch).length > 0) {
      bookingRecord.set(patch);
    }

    const applyDelta = (key: 'partySizeTotal' | 'partySizeAdults', delta?: number | null): void => {
      if (typeof delta !== 'number' || Number.isNaN(delta) || delta === 0) {
        return;
      }
      const current = bookingRecord.getDataValue(key);
      const next = (current ?? 0) + delta;
      bookingRecord.setDataValue(key, next);
    };

    if (!isScopedReprocess) {
      applyDelta('partySizeTotal', partySizeTotalDelta ?? null);
      applyDelta('partySizeAdults', partySizeAdultsDelta ?? null);
    }

    const applyExtrasDelta = (delta?: Record<string, number> | null): void => {
      if (!delta) {
        return;
      }
      const snapshot =
        bookingRecord.addonsSnapshot && typeof bookingRecord.addonsSnapshot === 'object'
          ? { ...bookingRecord.addonsSnapshot }
          : {};
      const extras =
        snapshot.extras && typeof snapshot.extras === 'object'
          ? { ...(snapshot.extras as Record<string, number>) }
          : {};
      let mutated = false;
      for (const [key, value] of Object.entries(delta)) {
        if (typeof value !== 'number' || Number.isNaN(value) || value === 0) {
          continue;
        }
        extras[key] = (extras[key] ?? 0) + value;
        mutated = true;
      }
      if (!mutated) {
        return;
      }
      snapshot.extras = extras;
      bookingRecord.addonsSnapshot = snapshot;
    };

    if (!isScopedReprocess) {
      applyExtrasDelta(addonsExtrasDelta);
    }

    const inferCocktailDeltaFromPartyChange = (): void => {
      if (explicitCocktailDelta) {
        return;
      }
      const cocktailDelta = (partySizeAdultsDelta ?? partySizeTotalDelta) ?? null;
      if (typeof cocktailDelta !== 'number' || Number.isNaN(cocktailDelta) || cocktailDelta === 0) {
        return;
      }
      if (!bookingRecord.addonsSnapshot || typeof bookingRecord.addonsSnapshot !== 'object') {
        return;
      }
      const snapshot = { ...bookingRecord.addonsSnapshot };
      const extras =
        snapshot.extras && typeof snapshot.extras === 'object'
          ? { ...(snapshot.extras as Record<string, number>) }
          : null;
      if (!extras || typeof extras.cocktails !== 'number') {
        return;
      }
      extras.cocktails = (extras.cocktails ?? 0) + cocktailDelta;
      snapshot.extras = extras;
      bookingRecord.addonsSnapshot = snapshot;
    };

    if (!isScopedReprocess) {
      inferCocktailDeltaFromPartyChange();
    }

    if (!isScopedReprocess) {
      const shouldUpdateStatus = !bookingRecord.statusChangedAt || eventOccurredAt >= bookingRecord.statusChangedAt;
      if (shouldUpdateStatus) {
        bookingRecord.status = event.status;
        bookingRecord.statusChangedAt = eventOccurredAt;
        if (event.status === 'cancelled') {
          bookingRecord.cancelledAt = eventOccurredAt;
        } else if (bookingRecord.cancelledAt) {
          bookingRecord.cancelledAt = null;
        }
      }
    }

    if (event.paymentStatus && (!isScopedReprocess || includesScopedRefund)) {
      bookingRecord.paymentStatus = event.paymentStatus;
    }
    if (!isScopedReprocess && event.platformOrderId
      && !isRezdyLinkedViatorBooking(bookingRecord, event)) {
      bookingRecord.platformOrderId = event.platformOrderId;
    }

    if (!isScopedReprocess) {
      bookingRecord.lastEmailMessageId = email.messageId;
      const nextSourceReceivedAt = event.sourceReceivedAt ?? email.receivedAt ?? null;
      if (!bookingRecord.sourceReceivedAt && nextSourceReceivedAt) {
        bookingRecord.sourceReceivedAt = nextSourceReceivedAt;
      } else if (
        event.eventType === 'created' &&
        nextSourceReceivedAt &&
        bookingRecord.sourceReceivedAt &&
        nextSourceReceivedAt < bookingRecord.sourceReceivedAt
      ) {
        bookingRecord.sourceReceivedAt = nextSourceReceivedAt;
      }
      bookingRecord.processedAt = new Date();
    }
    if (!isScopedReprocess) {
      const addonsSnapshot =
        event.bookingFields?.addonsSnapshot ??
        (event.addons && event.addons.length > 0 ? { items: event.addons } : null);
      bookingRecord.addonsSnapshot = addonsSnapshot ?? bookingRecord.addonsSnapshot ?? null;
      if (event.notes) {
        bookingRecord.notes = getRezdySource(event) ? mergeNoteSegments(bookingRecord.notes, event.notes) : event.notes;
      }
    }

    const externalAddonRefundOutcome =
      !isScopedReprocess
        ? consumePendingAddonRefundActionsFromExternalRefund(bookingRecord, event, patch, eventOccurredAt)
        : null;

    let addonsForSync: ParsedBookingEvent['addons'] = event.addons;
    if (
      !isScopedReprocess &&
      (event.platform === 'viator' || event.platform === 'getyourguide' || event.platform === 'rezdy') &&
      (!addonsForSync || addonsForSync.length === 0)
    ) {
      const derivedAddons = deriveNormalizedAddonsFromSnapshot(bookingRecord.addonsSnapshot);
      if (derivedAddons !== undefined) {
        addonsForSync = derivedAddons;
      }
    }

    if (options.productAccess) await assertReprocessedBookingScope(bookingRecord, options.productAccess, transaction);
    await bookingRecord.save({ transaction });

    if (priorEvent && !isScopedReprocess) {
      const priorEventBookingId = priorEvent.bookingId ?? null;
      const sameBookingAsPriorEvent =
        priorEventBookingId != null && String(priorEventBookingId) === String(bookingRecord.id);
      await BookingAddon.destroy({
        where: { sourceEventId: priorEvent.id },
        transaction,
      });
      await priorEvent.destroy({ transaction });

      if (priorEventBookingId && !sameBookingAsPriorEvent) {
        const remainingEvents = await BookingEvent.count({
          where: { bookingId: priorEventBookingId },
          transaction,
        });
        if (remainingEvents === 0) {
          const orphanedBooking = await Booking.findByPk(priorEventBookingId, { transaction });
          if (
            orphanedBooking &&
            orphanedBooking.platform === event.platform &&
            orphanedBooking.lastEmailMessageId === email.messageId
          ) {
            await BookingAddon.destroy({
              where: { bookingId: orphanedBooking.id },
              transaction,
            });
            await orphanedBooking.destroy({ transaction });
          }
        }
      }
    }

    if (!isScopedReprocess) {
      const basePayload: Record<string, unknown> =
        event.rawPayload && typeof event.rawPayload === 'object'
          ? { ...(event.rawPayload as Record<string, unknown>) }
          : event.rawPayload != null
            ? { rawPayload: event.rawPayload }
            : {};
      if (viatorTravellerAdditionOutcome) {
        basePayload.viatorTravellerAddition = viatorTravellerAdditionOutcome;
      }
      if (viatorTravellerRemovalOutcome) {
        basePayload.viatorTravellerRemoval = viatorTravellerRemovalOutcome;
      }
      if (gygTravellerAdditionOutcome) {
        basePayload.gygTravellerAddition = gygTravellerAdditionOutcome;
      }
      if (gygTravellerRemovalOutcome) {
        basePayload.gygTravellerRemoval = gygTravellerRemovalOutcome;
      }
      if (refundReconciliationOutcome) {
        basePayload.refundConversion = refundReconciliationOutcome;
      }
      if (externalAddonRefundOutcome) {
        basePayload.externalAddonRefund = externalAddonRefundOutcome;
      }
      if (options.isReprocess) {
        basePayload.reprocessed = true;
        basePayload.originalEventType = event.eventType;
      }
      const bookingEvent = BookingEvent.build(
        {
          bookingId: bookingRecord.id,
          emailId: email.id,
          eventType: options.isReprocess ? 'replayed' : event.eventType,
          platform: event.platform,
          statusAfter: event.status,
          emailMessageId: email.messageId,
          eventPayload: Object.keys(basePayload).length > 0 ? basePayload : null,
          occurredAt: eventOccurredAt,
          ingestedAt: new Date(),
          processedAt: new Date(),
        } as BookingEvent,
      );
      await bookingEvent.save({ transaction });

      await syncAddons(bookingRecord.id, bookingEvent.id, addonsForSync, transaction);
    }

    return bookingRecord.id;
  };
  const bookingId = options.transaction ? await apply(options.transaction) : await sequelize.transaction(apply);

  return bookingId;
};

/** Replay the saved original atomically. Never invoke global cleanup, timeline
 * deletion or customer-email automation from product-scoped reprocessing. */
export async function reprocessProductBookingEmail(messageId: string, productTypeIds: number[], actorId: number): Promise<'processed'> {
  return sequelize.transaction(async transaction => {
    const email = await BookingEmail.findOne({ where: { messageId }, transaction, lock: transaction.LOCK.UPDATE });
    if (!email?.rawPayload || email.labelIds?.includes('SENT')) throw new HttpError(409, 'Only saved incoming booking emails can be reprocessed.');
    const events = await BookingEvent.findAll({ where: { [Op.or]: [{ emailMessageId: messageId }, { emailId: email.id }] }, transaction });
    const bookings = await Booking.findAll({ where: { [Op.or]: [{ id: { [Op.in]: events.map(e => e.bookingId) } }, { lastEmailMessageId: messageId }] }, transaction, lock: transaction.LOCK.UPDATE });
    if (!bookings.length) throw new HttpError(403, 'This email has no verified booking association.');
    const productAccess = { productTypeIds, bookingIds: bookings.map(b => b.id) };
    for (const booking of bookings) await assertReprocessedBookingScope(booking, productAccess, transaction);
    const auditFields = ['id', 'productId', 'experienceDate', 'experienceStartAt', 'partySizeTotal', 'priceGross', 'priceNet', 'baseAmount', 'commissionAmount', 'refundedAmount', 'status', 'paymentStatus'] as const;
    const snapshot = (booking: Booking) => Object.fromEntries(auditFields.map(key => [key, booking.getDataValue(key)]));
    const before = bookings.map(snapshot);
    let message: GmailMessagePayload['message'];
    try { message = JSON.parse(email.rawPayload); } catch { throw new HttpError(409, 'The saved email payload is invalid.'); }
    const text: string[] = []; const html: string[] = [];
    const collect = (part: NonNullable<GmailMessagePayload['message']['payload']>) => {
      if (part.body?.data && /^text\/(plain|html)/.test(part.mimeType ?? '')) {
        (part.mimeType?.startsWith('text/html') ? html : text).push(Buffer.from(part.body.data, 'base64url').toString('utf8'));
      }
      part.parts?.forEach(collect);
    };
    if (message.payload) collect(message.payload);
    const payload = normalizeForwardedBackupPayload({ message, textBody: text.join('\n'), htmlBody: html.join('\n') || null,
      headers: email.headers ?? {}, sourceAccount: messageId.startsWith('backup:') ? 'backup' : 'primary' });
    const { parsed } = await runParsers(buildParserContext(email, payload));
    if (!parsed) throw new HttpError(409, 'No booking parser recognized this email. The booking was left unchanged.');
    const pending = [parsed];
    while (pending.length) {
      const event = pending.shift()!;
      try { await applyParsedEvent(email, event, { isReprocess: true, transaction, productAccess }); }
      catch (error) {
        if (error instanceof StaleBookingEventError) throw new HttpError(409, 'This older event requires a chronological rebuild by company administration. Nothing was changed.');
        throw error;
      }
      pending.push(...(event.spawnedEvents ?? []));
    }
    await email.update({ ingestionStatus: 'processed', failureReason: null }, { transaction });
    const after = (await Booking.findAll({ where: { id: { [Op.in]: productAccess.bookingIds } }, transaction })).map(snapshot);
    await AuditLog.create({ actorId, action: 'product_scope.booking_email_reprocessed', entity: 'bookingEmail', entityId: String(email.id),
      metaJson: { messageId, bookingIds: productAccess.bookingIds, productTypeIds, before, after } }, { transaction });
    return 'processed' as const;
  });
}

type ProcessResult = 'processed' | 'skipped_lower' | 'skipped_upper' | 'ignored' | 'failed';
type ProcessOptions = {
  force?: boolean;
  receivedAfter?: Date | null;
  receivedBefore?: Date | null;
  scopedHints?: ScopedReprocessHint[];
};
const processingMessages = new Map<string, Promise<ProcessResult>>();

const processBookingEmailOnce = async (
  messageId: string,
  options: ProcessOptions = {},
): Promise<ProcessResult> => {
  const scopedHints = normalizeScopedReprocessHints(options.scopedHints);
  const isScopedReprocess = scopedHints.length > 0;
  if (!options.force && !isScopedReprocess) {
    const existing = await BookingEmail.findOne({
      where: { messageId },
      attributes: ['ingestionStatus'],
    });
    if (existing && ['processed', 'ignored'].includes(existing.ingestionStatus)) {
      logger.debug(
        `[booking-email] Message ${messageId} already has terminal status ${existing.ingestionStatus}, skipping Gmail fetch`,
      );
      return 'ignored';
    }
  }
  let payload: GmailMessagePayload | null = null;
  try {
    payload = await fetchMessagePayload(messageId);
    if (!payload || !payload.message.id) {
      logger.warn(`[booking-email] Gmail message ${messageId} returned no payload`);
      return 'ignored';
    }
    payload = normalizeForwardedBackupPayload(payload);
    if (payload.headers['x-omnilodge-forwarded-manual'] === 'true') {
      logger.info(
        `[booking-email] Unwrapped manually forwarded backup message ${messageId} as "${payload.headers.subject ?? '(no subject)'}" from ${payload.headers.from ?? '(unknown sender)'}.`,
      );
    }
  } catch (error) {
    if (isGmailRateLimitError(error) || isGmailCooldownError(error)) {
      throw error;
    }
    logger.error(`[booking-email] Unable to fetch message ${messageId}: ${(error as Error).message}`);
    return 'failed';
  }

  const emailRecord = await saveEmailRecord(payload);

  if (['processed', 'ignored'].includes(emailRecord.ingestionStatus) && !options.force) {
    logger.debug(
      `[booking-email] Message ${messageId} maps to an email with terminal status ${emailRecord.ingestionStatus}, skipping`,
    );
    return 'ignored';
  }

  await updateEmailStatus(emailRecord, 'processing');

  const internalDate = payload.message.internalDate ? new Date(Number(payload.message.internalDate)) : null;
  if (options.receivedAfter && internalDate && internalDate < options.receivedAfter) {
    await updateEmailStatus(emailRecord, 'ignored', 'Outside requested date range (before)');
    return 'skipped_lower';
  }

  if (options.receivedBefore && internalDate && internalDate > options.receivedBefore) {
    await updateEmailStatus(emailRecord, 'ignored', 'Outside requested date range (after)');
    return 'skipped_upper';
  }

  const context = buildParserContext(emailRecord, payload);
  const { parsed, diagnostics } = await runParsers(context);

  if (!parsed) {
    if (options.force && !isScopedReprocess) {
      await cleanupIgnoredReprocessArtifacts(emailRecord);
    }
    await updateEmailStatus(emailRecord, 'ignored', buildIgnoredReason(diagnostics));
    return 'ignored';
  }

  const pendingEvents: ParsedBookingEvent[] = [parsed];
  const processedBookingIds = new Set<number>();

  try {
    if (parsed.platform === 'getyourguide') {
      await refreshConfigCacheKeys(['GYG_EMAIL_BOOKING_IMPORT_ENABLED']);
      if (getConfigValue('GYG_EMAIL_BOOKING_IMPORT_ENABLED') === false) {
        await updateEmailStatus(emailRecord, 'ignored', 'GetYourGuide booking imports use the API; email booking fallback is disabled.');
        return 'ignored';
      }
    }
    while (pendingEvents.length > 0) {
      const current = pendingEvents.shift()!;
      const spawned = current.spawnedEvents ?? [];
      const bookingId = await applyParsedEvent(emailRecord, current, {
        isReprocess: Boolean(options.force),
        scopedHints,
      });
      if (bookingId != null) {
        processedBookingIds.add(bookingId);
      }
      if (spawned.length > 0) {
        pendingEvents.push(...spawned);
      }
    }
    await updateEmailStatus(emailRecord, 'processed');

    if (!isScopedReprocess) {
      for (const bookingId of processedBookingIds) {
        await syncEcwidBookingUtmByBookingId(bookingId);
        await syncEcwidBookingProcessingFeeByBookingId(bookingId);
        await syncEcwidBookingAddonPricingByBookingId(bookingId);
      }
    }

    if (!isScopedReprocess && !options.force) {
      for (const bookingId of processedBookingIds) {
        try {
          await maybeSendTshirtSizeSelectionEmail(bookingId);
        } catch (error) {
          logger.error(
            `[booking-email] T-shirt size email automation crashed for booking ${bookingId}: ${(error as Error).message}`,
          );
        }
      }
    }

    return 'processed';
  } catch (error) {
    if (error instanceof StaleBookingEventError) {
      if (isScopedReprocess) {
        await updateEmailStatus(emailRecord, 'processed');
        return 'processed';
      }
      logger.info(
        `[booking-email] Detected out-of-order event for ${error.platformBookingId}, rebuilding timeline chronologically`,
      );
      await updateEmailStatus(emailRecord, 'pending');
      await rebuildBookingTimeline(error.platform, error.platformBookingId, emailRecord);
      return 'processed';
    }
    const message = (error as Error).message ?? 'Unknown error';
    await updateEmailStatus(emailRecord, 'failed', message);
    logger.error(`[booking-email] Failed to apply parsed booking for ${messageId}: ${message}`);
    return 'failed';
  }
};

/** Coalesce identical ordinary ingestion requests in the primary process.
 * Explicit replays keep their existing semantics (including recursive timeline
 * rebuilds) and database uniqueness still protects snapshots across processes. */
export const processBookingEmail = (messageId: string, options: ProcessOptions = {}): Promise<ProcessResult> => {
  if (options.force || options.scopedHints?.length) return processBookingEmailOnce(messageId, options);
  const key = JSON.stringify([messageId, options.receivedAfter?.valueOf() ?? null, options.receivedBefore?.valueOf() ?? null]);
  const active = processingMessages.get(key);
  if (active) return active;
  const pending = processBookingEmailOnce(messageId, options).finally(() => {
    if (processingMessages.get(key) === pending) processingMessages.delete(key);
  });
  processingMessages.set(key, pending);
  return pending;
};

const processBatchMessage = async (messageId: string, options: ProcessOptions = {}): Promise<ProcessResult> => {
  try {
    return await processBookingEmail(messageId, options);
  } catch (error) {
    // Provider cooldowns must stop the batch rather than repeatedly hitting Gmail.
    if (isGmailCooldownError(error) || isGmailRateLimitError(error)) throw error;
    logger.error(`[booking-email] Message ${messageId} failed before completion: ${describeBookingIngestionFailure(error)}. Retry remains available.`);
    return 'failed';
  }
};

const rebuildBookingTimeline = async (
  platform: BookingPlatform,
  platformBookingId: string,
  emailRecord: BookingEmail,
): Promise<void> => {
  const replayCandidates: { messageId: string; receivedAt: Date | null }[] = [];

  const existingBooking = await Booking.findOne({
    where: { platform, platformBookingId },
  });

  if (existingBooking) {
    const existingEvents = await BookingEvent.findAll({
      where: { bookingId: existingBooking.id },
      include: [{ model: BookingEmail, as: 'email' }],
      order: [['occurredAt', 'ASC']],
    });
    for (const event of existingEvents) {
      if (event.email?.messageId) {
        replayCandidates.push({
          messageId: event.email.messageId,
          receivedAt: event.email.receivedAt ?? null,
        });
      }
    }

    await BookingAddon.destroy({ where: { bookingId: existingBooking.id } });
    await BookingEvent.destroy({ where: { bookingId: existingBooking.id } });
    await existingBooking.destroy();
  }

  replayCandidates.push({
    messageId: emailRecord.messageId,
    receivedAt: emailRecord.receivedAt ?? null,
  });

  const orderedMessageIds = [...new Map(replayCandidates.map((entry) => [entry.messageId, entry.receivedAt]))]
    .sort((a, b) => {
      const left = a[1]?.valueOf() ?? 0;
      const right = b[1]?.valueOf() ?? 0;
      return left - right;
    })
    .map(([id]) => id);

  for (const replayId of orderedMessageIds) {
    await processBookingEmail(replayId, { force: true });
  }
};

const runLatestBookingEmailIngestion = async (): Promise<void> => {
  try {
    const processAllIncomingMessages = shouldProcessAllIncomingMessages();
    const listParams = {
      query: resolveDefaultQuery(),
      maxResults: processAllIncomingMessages
        ? Math.max(resolveDefaultBatch(), 100)
        : resolveDefaultBatch(),
    };
    let messages;
    try {
      ({ messages } = await listMessages(listParams));
    } catch (primaryError) {
      const canFailOver = hasBackupGmailAccount()
        && (isGmailCooldownError(primaryError) || isGmailRateLimitError(primaryError));
      if (!canFailOver) {
        throw primaryError;
      }
      logger.warn(
        '[booking-email] Gmail primary account is rate limited; checking the backup mailbox for incoming messages.',
      );
      ({ messages } = await listMessages(listParams, 'backup'));
    }

    if (messages.length === 0) {
      logger.debug('[booking-email] No Gmail messages matched the ingestion query');
      return;
    }

    const messageIds = messages
      .map((message) => String(message.id ?? '').trim())
      .filter(Boolean);
    const terminalEmails = messageIds.length > 0
      ? await BookingEmail.findAll({
          where: {
            messageId: { [Op.in]: messageIds },
            ingestionStatus: { [Op.in]: ['processed', 'ignored'] },
          },
          attributes: ['messageId'],
        })
      : [];
    const terminalMessageIds = new Set(terminalEmails.map((email) => email.messageId));
    const newMessageIds = messageIds.filter((messageId) => !terminalMessageIds.has(messageId));

    if (newMessageIds.length === 0) {
      logger.debug(`[booking-email] Latest ${messageIds.length} Gmail messages were already inspected`);
      return;
    }

    logger.info(`[booking-email] Inspecting ${newMessageIds.length} new incoming Gmail message(s)`);
    for (const messageId of newMessageIds) {
      await processBatchMessage(messageId);
    }
  } catch (error) {
    if (isGmailCooldownError(error)) {
      logger.debug(`[booking-email] Gmail ingestion skipped: ${(error as Error).message}`);
    } else {
      logger.error(`[booking-email] Failed to ingest booking emails: ${(error as Error).message}`);
    }
  }
};

let latestIngestion: Promise<void> | null = null;
export const ingestLatestBookingEmails = (): Promise<void> => {
  if (latestIngestion) return latestIngestion;
  const pending = runLatestBookingEmailIngestion().finally(() => {
    if (latestIngestion === pending) latestIngestion = null;
  });
  latestIngestion = pending;
  return pending;
};

export const reprocessBookingEmails = async (limit = 10): Promise<void> => {
  const pendingEmails = await BookingEmail.findAll({
    where: {
      ingestionStatus: {
        [Op.in]: ['failed', 'ignored'],
      },
    },
    order: [['updatedAt', 'DESC']],
    limit,
  });

  for (const email of pendingEmails) {
    await processBatchMessage(email.messageId, { force: true });
  }
};

type IngestAllOptions = {
  query?: string;
  batchSize?: number;
  receivedAfter?: Date | string;
  receivedBefore?: Date | string;
  mailbox?: GmailAccount;
};

const toDateOrNull = (value?: Date | string): Date | null => {
  if (!value) {
    return null;
  }
  if (value instanceof Date) {
    return Number.isNaN(value.valueOf()) ? null : value;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.valueOf()) ? null : parsed;
};

export const ingestAllBookingEmails = async (options: IngestAllOptions = {}): Promise<void> => {
  const requestedQuery = options.query ?? resolveDefaultQuery();
  const batchSize = options.batchSize ?? Math.max(resolveDefaultBatch(), 100);
  const receivedAfter = toDateOrNull(options.receivedAfter);
  const receivedBefore = toDateOrNull(options.receivedBefore);
  const mailbox = options.mailbox ?? 'primary';
  const query = mailbox === 'backup' ? resolveBackupBackfillQuery(requestedQuery) : requestedQuery;
  let pageToken: string | null = null;
  let scanned = 0;
  let totalEstimate: number | null = null;
  let exactTotal: number | null = null;

  try {
    do {
      const { messages, nextPageToken, totalSizeEstimate } = await listMessages({
        query,
        maxResults: batchSize,
        pageToken,
      }, mailbox);

      if (totalEstimate === null && totalSizeEstimate !== null) {
        totalEstimate = totalSizeEstimate;
        logger.info(
          `[booking-email] Gmail ${mailbox} mailbox reports approximately ${totalEstimate} messages matching query "${query}"`,
        );
      }

      if (!messages || messages.length === 0) {
        break;
      }

      let hitLowerBound = false;
      const sortedMessages = [...messages].reverse();

      for (const message of sortedMessages) {
        if (!message.id) {
          continue;
        }
        const result = await processBatchMessage(message.id, { receivedAfter, receivedBefore });
        if (result === 'skipped_lower') {
          hitLowerBound = true;
        }
      }
      scanned += messages.length;

      if (!nextPageToken) {
        exactTotal = scanned;
      }

      if (exactTotal !== null) {
        const completion = Math.min((scanned / exactTotal) * 100, 100);
        logger.info(
          `[booking-email] Backfill progress: ${scanned}/${exactTotal} (${completion.toFixed(2)}% exact)`,
        );
      } else if (totalEstimate && totalEstimate > 0) {
        const completion = Math.min((scanned / totalEstimate) * 100, 100);
        logger.info(
          `[booking-email] Backfill progress: ${scanned}/${totalEstimate} (~${completion.toFixed(2)}%)`,
        );
      } else {
        logger.info(`[booking-email] Backfill progress: ${scanned} messages processed`);
      }

      pageToken = nextPageToken;
      if (hitLowerBound) {
        logger.info('[booking-email] Reached earlier than requested range, stopping ingestion.');
        break;
      }
      if (!pageToken) {
        break;
      }
    } while (true);

    if (exactTotal === null) {
      exactTotal = scanned;
    }
    logger.info(
      `[booking-email] Completed ${mailbox} mailbox ingestion. Messages scanned: ${scanned}, total=${exactTotal}`,
    );
  } catch (error) {
    logger.error(`[booking-email] Failed full mailbox ingestion: ${(error as Error).message}`);
  }
};
