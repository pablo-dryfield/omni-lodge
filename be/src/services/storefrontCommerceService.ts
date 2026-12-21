import { assertGeneratedRecoveryCoupon } from './storefrontCartFollowupPolicy.js';
import { promotionDiscountAmount } from './storefrontPromotionRules.js';
import dayjs from 'dayjs';
import { latestCartExperiences } from './storefrontCartExperienceService.js';
import { Op, type Includeable, type Transaction } from 'sequelize';
import HttpError from '../errors/HttpError.js';
import Addon from '../models/Addon.js';
import Channel from '../models/Channel.js';
import ChannelProductPrice from '../models/ChannelProductPrice.js';
import Currency from '../models/Currency.js';
import Product from '../models/Product.js';
import ProductAddon from '../models/ProductAddon.js';
import { evaluateAddonAvailability } from './storefrontAddonAvailabilityService.js';
import ProductPrice from '../models/ProductPrice.js';
import StorefrontPromotion from '../models/StorefrontPromotion.js';
import { promotionMinGuests, promotionRules } from './storefrontPromotionRules.js';
import type {
  StorefrontAddonConfig,
  StorefrontProductConfig,
} from '../types/storefront.js';
import {
  getAddonInventoryAvailability,
  type AddonInventoryAvailability,
} from './inventoryService.js';
import {
  evaluateStorefrontAvailability,
  normalizeStorefrontAvailability,
} from './storefrontAvailabilityService.js';

export const STOREFRONT_CURRENCY = 'PLN';
const STOREFRONT_PRICE_CHANNEL = process.env.STOREFRONT_PRICE_CHANNEL?.trim() || 'Ecwid';
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const CURRENCY_CODE_PATTERN = /^[A-Z]{3}$/;

export type StorefrontCartAddonInput = {
  addonId: number;
  quantity?: number;
  value?: string | null;
  variants?: Array<{
    value: string;
    quantity: number;
  }>;
};

export type StorefrontCartItemInput = {
  productId: number;
  quantity: number;
  experienceDate?: string | null;
  experienceTime?: string | null;
  addons?: StorefrontCartAddonInput[];
  options?: Record<string, unknown>;
};

export type StorefrontCartInput = {
  items: StorefrontCartItemInput[];
  discountCode?: string | null;
  discountCodes?: string[];
};

export type StorefrontQuoteItem = {
  productId: number;
  productName: string;
  productSlug: string;
  quantity: number;
  experienceDate: string | null;
  experienceTime: string | null;
  unitPrice: number;
  baseTotal: number;
  addonTotal: number;
  total: number;
  addons: Array<{
    addonId: number;
    name: string;
    quantity: number;
    value: string | null;
    variants: Array<{
      value: string;
      quantity: number;
    }>;
    unitPrice: number;
    total: number;
  }>;
  options: Record<string, unknown>;
};

export type StorefrontQuote = {
  currency: string;
  currencyExchangeRateToPln: number;
  subtotal: number;
  addonTotal: number;
  calculatedAmountBeforeDiscount?: number;
  amountBeforeDiscountOverride?: number | null;
  /** Verified earlier customer payment, separate from a genuine discount. */
  priorPaymentCredit?: number;
  totalBeforeCredit?: number;
  bookingUpgrade?: {
    originalBookingId: number; originalReference: string; originalProduct: string;
    originalDate: unknown; originalStartAt: unknown; originalTime: string; originalGuests: number;
    principal: 'existing' | 'new'; priorPaymentAmount: number;
  };
  discountTotal: number;
  total: number;
  discountCode: string | null;
  discountCodes: string[];
  promotionId: number | null;
  discounts: Array<{
    promotionId: number;
    code: string;
    name: string;
    amount: number;
    productIds: number[] | null;
    applicationBasis?: 'booking' | 'person';
    discountScope?: 'tour' | 'tour_and_addons';
    type?: 'fixed' | 'percentage';
    value?: number;
    participantCount?: number;
  }>;
  items: StorefrontQuoteItem[];
};

export type StorefrontQuoteOptions = {
  allowMissingCustomerDetails?: boolean;
  /** Server-only: exclude this order's own commitments when validating an amendment. */
  inventoryReservationOrderId?: number;
  /** Staff-prepared links retain their explicitly authored line items. */
  preserveExperienceLines?: boolean;
  /** Checkout recipient is authoritative even when item-level form details differ. */
  checkoutEmail?: string;
  allowPastExperienceDates?: boolean;
  currencyCode?: unknown;
  amountBeforeDiscountOverride?: number | null;
};

const roundMoney = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

const splitMoneyByWeights = (total: number, weights: number[]): number[] => {
  const normalizedTotal = roundMoney(Math.max(Number(total) || 0, 0));
  if (weights.length === 0) return [];
  const normalizedWeights = weights.map((value) => (Number.isFinite(value) && value > 0 ? value : 0));
  const weightTotal = normalizedWeights.reduce((sum, value) => sum + value, 0);
  if (weightTotal <= 0) {
    return splitMoneyByWeights(normalizedTotal, weights.map(() => 1));
  }
  let remaining = normalizedTotal;
  return normalizedWeights.map((weight, index) => {
    const share = index === normalizedWeights.length - 1
      ? remaining
      : roundMoney(normalizedTotal * (weight / weightTotal));
    remaining = roundMoney(remaining - share);
    return share;
  });
};

const convertPlnAmountToCurrency = (
  amountPln: number,
  currencyCode: string,
  exchangeRateToPln: number,
): number => (
  currencyCode === STOREFRONT_CURRENCY
    ? amountPln
    : amountPln / exchangeRateToPln
);

export const normalizeStorefrontCurrencyCode = (value: unknown): string => {
  const normalized = String(value ?? STOREFRONT_CURRENCY).trim().toUpperCase();
  if (!normalized) return STOREFRONT_CURRENCY;
  if (!CURRENCY_CODE_PATTERN.test(normalized)) {
    throw new HttpError(400, 'Currency must use a three-letter ISO code.');
  }
  return normalized;
};

const resolveCurrencyExchangeRate = async (
  currencyCode: string,
  transaction?: Transaction,
): Promise<number> => {
  if (currencyCode === STOREFRONT_CURRENCY) return 1;
  const currency = await Currency.findByPk(currencyCode, { transaction });
  if (!currency || !currency.isActive) {
    throw new HttpError(400, `${currencyCode} is not configured as an active booking currency.`);
  }
  const rate = Number(currency.exchangeRateToPln);
  if (!Number.isFinite(rate) || rate <= 0) {
    throw new HttpError(409, `${currencyCode} does not have a valid exchange rate to PLN.`);
  }
  return rate;
};

const slugify = (value: string): string =>
  value
    .trim()
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

const asPositiveInteger = (value: unknown, label: string, max = 50): number => {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > max) {
    throw new HttpError(400, `${label} must be an integer between 1 and ${max}.`);
  }
  return parsed;
};

const normalizeDate = (
  value: unknown,
  options: Pick<StorefrontQuoteOptions, 'allowPastExperienceDates'> = {},
): string | null => {
  if (value === null || value === undefined || value === '') return null;
  const normalized = String(value).trim();
  const parsed = dayjs(normalized);
  if (!DATE_PATTERN.test(normalized) || !parsed.isValid() || parsed.format('YYYY-MM-DD') !== normalized) {
    throw new HttpError(400, 'Experience date must use YYYY-MM-DD.');
  }
  if (!options.allowPastExperienceDates && dayjs(normalized).isBefore(dayjs().startOf('day'))) {
    throw new HttpError(400, 'Experience date cannot be in the past.');
  }
  return normalized;
};

const normalizeText = (value: unknown, maxLength = 255): string =>
  value === null || value === undefined ? '' : String(value).trim().slice(0, maxLength);

const normalizeAmountBeforeDiscountOverride = (value: number | null | undefined): number | null => {
  if (value === null || value === undefined) return null;
  const parsed = Number(value);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new HttpError(400, 'Manual amount before discounts must be greater than zero.');
  }
  return roundMoney(parsed);
};

const applyAmountBeforeDiscountOverride = (
  quoteItems: StorefrontQuoteItem[],
  amountBeforeDiscountOverride: number,
): StorefrontQuoteItem[] => {
  const itemTotals = quoteItems.map((item) => Math.max(Number(item.total) || 0, 0));
  const itemShares = splitMoneyByWeights(
    amountBeforeDiscountOverride,
    itemTotals.some((total) => total > 0)
      ? itemTotals
      : quoteItems.map((item) => Math.max(Number(item.quantity) || 0, 1)),
  );

  return quoteItems.map((item, itemIndex) => {
    const adjustedItemTotal = itemShares[itemIndex] ?? 0;
    const componentWeights = item.addonTotal > 0 && item.addons.length > 0
      ? [
          Math.max(Number(item.baseTotal) || 0, 0),
          Math.max(Number(item.addonTotal) || 0, 0),
        ]
      : [1, 0];
    const [adjustedBaseTotal, adjustedAddonTotal] = splitMoneyByWeights(
      adjustedItemTotal,
      componentWeights,
    );
    const addonShares = splitMoneyByWeights(
      adjustedAddonTotal,
      item.addons.map((addon) => Math.max(Number(addon.total) || 0, 0)),
    );
    const adjustedAddons = item.addons.map((addon, addonIndex) => {
      const adjustedAddonTotal = addonShares[addonIndex] ?? 0;
      return {
        ...addon,
        unitPrice: addon.quantity > 0 ? roundMoney(adjustedAddonTotal / addon.quantity) : adjustedAddonTotal,
        total: adjustedAddonTotal,
      };
    });
    return {
      ...item,
      unitPrice: item.quantity > 0 ? roundMoney(adjustedBaseTotal / item.quantity) : adjustedBaseTotal,
      baseTotal: adjustedBaseTotal,
      addonTotal: adjustedAddonTotal,
      total: roundMoney(adjustedBaseTotal + adjustedAddonTotal),
      addons: adjustedAddons,
    };
  });
};

export const normalizeStorefrontAddonVariants = (
  input: unknown,
  addonName: string,
  addonQuantity: number,
  inventory?: AddonInventoryAvailability,
): Array<{ value: string; quantity: number }> => {
  const rawVariants = Array.isArray(input) ? input : [];
  if (!inventory?.variantSelectionRequired) {
    if (rawVariants.length > 0) {
      throw new HttpError(400, `${addonName} does not support inventory variants.`);
    }
    return [];
  }
  if (rawVariants.length === 0) {
    throw new HttpError(400, `Please select sizes for all ${addonQuantity} ${addonName} items.`);
  }

  const availabilityByValue = new Map(
    inventory.variants.map((variant, index) => [
      variant.variant.toUpperCase(),
      { ...variant, index },
    ]),
  );
  const seen = new Set<string>();
  const normalized = rawVariants.map((rawVariant, index) => {
    if (!rawVariant || typeof rawVariant !== 'object' || Array.isArray(rawVariant)) {
      throw new HttpError(400, `${addonName} size selection ${index + 1} is invalid.`);
    }
    const record = rawVariant as Record<string, unknown>;
    const value = normalizeText(record.value, 40).toUpperCase();
    const available = availabilityByValue.get(value);
    if (!available) {
      throw new HttpError(400, `${value || 'Selected size'} is not an available size for ${addonName}.`);
    }
    if (seen.has(value)) {
      throw new HttpError(400, `${addonName} size ${value} was selected more than once.`);
    }
    seen.add(value);

    const quantity = Number(record.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      throw new HttpError(400, `${addonName} size ${value} quantity must be a positive whole number.`);
    }
    if (quantity > available.availableQuantity) {
      throw new HttpError(
        409,
        `${addonName} size ${value} only has ${available.availableQuantity} available.`,
      );
    }
    return { value, quantity, sortOrder: available.index };
  });

  const selectedTotal = normalized.reduce((total, variant) => total + variant.quantity, 0);
  if (selectedTotal !== addonQuantity) {
    throw new HttpError(
      400,
      `${addonName} size quantities must add up to ${addonQuantity}; received ${selectedTotal}.`,
    );
  }

  return normalized
    .sort((left, right) => left.sortOrder - right.sortOrder)
    .map(({ value, quantity }) => ({ value, quantity }));
};

export const resolveStorefrontAddonMaxQuantity = (
  participantQuantity: number,
  maxPerAttendee: number | null,
  config: StorefrontAddonConfig,
): number => {
  const rawConfiguredMaximum = Number(config.maxQuantity);
  const configuredMaximum =
    Number.isInteger(rawConfiguredMaximum) && rawConfiguredMaximum > 0
      ? rawConfiguredMaximum
      : null;
  const perAttendeeMaximum =
    maxPerAttendee === null
      ? null
      : Math.max(1, Math.floor(Number(maxPerAttendee) || 0) * participantQuantity);

  if (configuredMaximum !== null && perAttendeeMaximum !== null) {
    return Math.min(configuredMaximum, perAttendeeMaximum);
  }
  return configuredMaximum ?? perAttendeeMaximum ?? Math.max(50, participantQuantity);
};

const normalizeParticipantCount = (
  rawQuantity: unknown,
  options: Record<string, unknown>,
  config: StorefrontProductConfig,
  itemIndex: number,
): { quantity: number; options: Record<string, unknown> } => {
  const min = Math.max(1, Number(config.minParticipants) || 1);
  const max = Math.max(min, Number(config.maxParticipants) || 50);
  if (config.participantMode !== 'gender_split') {
    const quantity = asPositiveInteger(rawQuantity, `items[${itemIndex}].quantity`, max);
    if (quantity < min) throw new HttpError(400, `At least ${min} participants are required.`);
    return { quantity, options };
  }

  const participantInput =
    options.participants && typeof options.participants === 'object'
      ? (options.participants as Record<string, unknown>)
      : {};
  const men = Number(participantInput.men ?? options.men ?? 0);
  const women = Number(participantInput.women ?? options.women ?? 0);
  if (![men, women].every((value) => Number.isInteger(value) && value >= 0 && value <= max)) {
    throw new HttpError(400, 'Men and women participant counts must be whole positive numbers.');
  }
  const quantity = men + women;
  if (quantity < min || quantity > max) {
    throw new HttpError(400, `Participant total must be between ${min} and ${max}.`);
  }
  return {
    quantity,
    options: { ...options, participants: { men, women } },
  };
};

const validateCustomerOptions = (
  options: Record<string, unknown>,
  config: StorefrontProductConfig,
  allowMissingCustomerDetails = false,
): Record<string, unknown> => {
  const normalized = { ...options };
  const fullName = normalizeText(options.fullName);
  const email = normalizeText(options.email).toLowerCase();
  const phone = normalizeText(options.phone, 32);

  if (!allowMissingCustomerDetails && config.fullNameRequired && fullName.length < 2) {
    throw new HttpError(400, 'Full name is required.');
  }
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new HttpError(400, 'Email address is invalid.');
  }
  if (!allowMissingCustomerDetails && config.emailRequired && !email) {
    throw new HttpError(400, 'Email address is required.');
  }
  if (phone && !/^\+[1-9]\d{6,14}$/.test(phone)) {
    throw new HttpError(400, 'Phone number must include a country code followed by digits only.');
  }
  if (!allowMissingCustomerDetails && config.phoneRequired && !phone) {
    throw new HttpError(400, 'Phone number is required.');
  }

  if (fullName) normalized.fullName = fullName;
  if (email) normalized.email = email;
  if (phone) normalized.phone = phone;
  return normalized;
};

const normalizeExperienceTime = (
  value: unknown,
  config: StorefrontProductConfig,
): string | null => {
  const supplied = normalizeText(value, 64);
  const configuredTimes = (config.startTimes ?? []).map((time) => normalizeText(time, 64)).filter(Boolean);
  if (config.timeMode === 'fixed') {
    const fixed = normalizeText(config.defaultStartTime, 64);
    if (!fixed) throw new HttpError(409, 'This product does not have a configured start time.');
    return fixed;
  }
  if (config.timeMode === 'select') {
    if (!supplied || !configuredTimes.includes(supplied)) {
      throw new HttpError(400, 'Please select an available start time.');
    }
    return supplied;
  }
  return supplied || null;
};

const resolveExperienceDate = (
  value: string | null,
  config: StorefrontProductConfig,
  productName: string,
  options: Pick<StorefrontQuoteOptions, 'allowPastExperienceDates'>,
): string | null => {
  const availability = normalizeStorefrontAvailability(config.availability);
  const dateMode = availability?.dateMode ?? 'flexible';

  if (dateMode === 'fixed') {
    if (!availability?.fixedDate) {
      throw new HttpError(409, `${productName} does not have a configured activity date.`);
    }
    const fixedDate = normalizeDate(availability.fixedDate, options);
    if (value && value !== fixedDate) {
      throw new HttpError(400, `${productName} can only be booked for ${fixedDate}.`);
    }
    return fixedDate;
  }

  if ((config.dateRequired || dateMode === 'allowed_dates') && !value) {
    throw new HttpError(400, `Please select an activity date for ${productName}.`);
  }

  if (
    dateMode === 'allowed_dates'
    && value
    && !(availability?.allowedDates ?? []).includes(value)
  ) {
    throw new HttpError(400, `${productName} is not available on the selected date.`);
  }

  return value;
};

const productIncludes: Includeable[] = [
  {
    model: ProductAddon,
    as: 'productAddons',
    required: false,
    include: [{ model: Addon, as: 'addon', required: false }],
  },
];

export const resolveProductPrices = async (
  products: Product[],
  currencyCode: string,
  exchangeRateToPln: number,
  transaction?: Transaction,
): Promise<Map<number, number>> => {
  const ids = products.map((product) => product.id);
  const prices = new Map<number, number>();
  if (ids.length === 0) return prices;

  const today = dayjs().format('YYYY-MM-DD');
  const scheduled = await ProductPrice.findAll({
    where: {
      productId: { [Op.in]: ids },
      currencyCode,
      validFrom: { [Op.lte]: today },
      [Op.or]: [{ validTo: null }, { validTo: { [Op.gte]: today } }],
    },
    order: [['validFrom', 'DESC']],
    transaction,
  });
  scheduled.forEach((row) => {
    if (!prices.has(row.productId)) prices.set(row.productId, Number(row.price));
  });

  products.forEach((product) => {
    const basePricePln = Number(product.price);
    if (!prices.has(product.id) && Number.isFinite(basePricePln) && basePricePln > 0) {
      const converted = currencyCode === STOREFRONT_CURRENCY
        ? basePricePln
        : basePricePln / exchangeRateToPln;
      prices.set(product.id, roundMoney(converted));
    }
  });

  const unresolved = ids.filter((id) => !prices.has(id));
  if (unresolved.length > 0) {
    const channelPrices = await ChannelProductPrice.findAll({
      where: {
        productId: { [Op.in]: unresolved },
        ticketType: 'normal',
        currencyCode,
        validFrom: { [Op.lte]: today },
        [Op.or]: [{ validTo: null }, { validTo: { [Op.gte]: today } }],
      },
      include: [{ model: Channel, as: 'channel', where: { name: STOREFRONT_PRICE_CHANNEL } }],
      order: [['validFrom', 'DESC']],
      transaction,
    });
    channelPrices.forEach((row) => {
      if (!prices.has(row.productId)) prices.set(row.productId, Number(row.price));
    });
  }

  return prices;
};

const normalizeDiscountCodes = (input: StorefrontCartInput): string[] => {
  const values = [...(Array.isArray(input.discountCodes) ? input.discountCodes : []), input.discountCode];
  const codes = [...new Set(values.map((value) => normalizeText(value, 64).toUpperCase()).filter(Boolean))];
  if (codes.length > 1) throw new HttpError(400, 'Only one discount code can be applied per booking. Remove the previous code first.');
  return codes;
};

const promotionProductIds = (promotion: StorefrontPromotion): number[] | null => {
  const raw = promotion.metadata?.productIds;
  if (!Array.isArray(raw)) return null;
  const ids = [...new Set(raw.map(Number).filter((id) => Number.isInteger(id) && id > 0))];
  return ids.length > 0 ? ids : null;
};

const resolvePromotions = async (
  codes: string[],
  merchandiseSubtotal: number,
  quoteItems: StorefrontQuoteItem[],
  currencyCode: string,
  transaction?: Transaction,
  checkoutEmail?: string,
): Promise<StorefrontQuote['discounts']> => {
  if (codes.length === 0) return [];
  const now = new Date();
  const promotions = await StorefrontPromotion.findAll({
    where: {
      code: { [Op.in]: codes },
      isActive: true,
      [Op.and]: [
        { [Op.or]: [{ validFrom: null }, { validFrom: { [Op.lte]: now } }] },
        { [Op.or]: [{ validTo: null }, { validTo: { [Op.gte]: now } }] },
      ],
    },
    transaction,
  });
  // Loaded only for carts that actually use discount codes. This keeps the
  // standalone quote validators independent from the reservation model while
  // still making every promotion quote reservation-aware.
  const { getActivePromotionReservationCounts } = await import(
    './storefrontResourceReservationAvailabilityService.js'
  );
  const activeReservationCounts = await getActivePromotionReservationCounts(
    promotions.map((promotion) => Number(promotion.id)),
    transaction,
    now,
  );
  const byCode = new Map(promotions.map((promotion) => [promotion.code.toUpperCase(), promotion]));
  const missing = codes.find((code) => !byCode.has(code));
  if (missing) throw new HttpError(400, `Discount code ${missing} is invalid or expired.`);

  const discounts: StorefrontQuote['discounts'] = [];

  codes.forEach((code) => {
    const promotion = byCode.get(code);
    if (!promotion) return;
    if (promotion.currency && promotion.currency !== currencyCode) {
      throw new HttpError(400, `Discount code ${code} is not available for this currency.`);
    }
    if (
      promotion.maxRedemptions !== null
      && Number(promotion.redemptionCount) + (activeReservationCounts.get(Number(promotion.id)) ?? 0)
        >= promotion.maxRedemptions
    ) {
      throw new HttpError(400, `Discount code ${code} has reached its redemption limit.`);
    }
    if (promotion.minSubtotal !== null && merchandiseSubtotal < Number(promotion.minSubtotal)) {
      throw new HttpError(400, `Discount code ${code} requires a minimum subtotal of ${promotion.minSubtotal}.`);
    }

    assertGeneratedRecoveryCoupon(promotion.metadata, quoteItems, now, checkoutEmail);
    const scopedProductIds = promotionProductIds(promotion);
    const rules = promotionRules(promotion.metadata);
    const eligibleItems = quoteItems.filter((item) => !scopedProductIds || scopedProductIds.includes(item.productId));
    const eligibleAmount = (item: StorefrontQuoteItem) => rules.discountScope === 'tour' ? item.baseTotal : item.total;
    const eligibleRemaining = roundMoney(
      eligibleItems.reduce((sum, item) => sum + eligibleAmount(item), 0),
    );
    if (eligibleRemaining <= 0) {
      throw new HttpError(400, `Discount code ${code} does not apply to the products in this cart.`);
    }
    if (Math.max(0, ...eligibleItems.map(item => item.quantity)) < promotionMinGuests(promotion.metadata)) {
      throw new HttpError(400, `Discount code ${code} requires at least ${promotionMinGuests(promotion.metadata)} guests on one eligible experience.`);
    }
    const amount = promotionDiscountAmount(promotion.type, Number(promotion.value), eligibleItems, rules);
    if (amount <= 0) throw new HttpError(400, `Discount code ${code} has no applicable value.`);

    discounts.push({
      promotionId: promotion.id,
      code: promotion.code,
      name: promotion.name,
      amount,
      productIds: scopedProductIds,
      ...rules,
      type: promotion.type,
      value: Number(promotion.value),
      participantCount: eligibleItems.reduce((sum, item) => sum + item.quantity, 0),
    });
  });

  return discounts;
};

export const quoteStorefrontCart = async (
  input: StorefrontCartInput,
  transaction?: Transaction,
  options: StorefrontQuoteOptions = {},
): Promise<StorefrontQuote> => {
  if (!input || !Array.isArray(input.items) || input.items.length === 0) {
    throw new HttpError(400, 'The cart must contain at least one item.');
  }
  if (input.items.length > 20) throw new HttpError(400, 'The cart cannot contain more than 20 items.');
  const requestedCodes = normalizeDiscountCodes(input);
  const currencyCode = normalizeStorefrontCurrencyCode(options.currencyCode);
  const currencyExchangeRateToPln = await resolveCurrencyExchangeRate(currencyCode, transaction);

  const normalizedItems = input.items.map((item, index) => ({
    productId: asPositiveInteger(item.productId, `items[${index}].productId`, Number.MAX_SAFE_INTEGER),
    quantity: item.quantity,
    experienceDate: normalizeDate(item.experienceDate, {
      allowPastExperienceDates: options.allowPastExperienceDates === true,
    }),
    experienceTime: item.experienceTime,
    addons: Array.isArray(item.addons) ? item.addons : [],
    options:
      item.options && typeof item.options === 'object' && !Array.isArray(item.options)
        ? { ...item.options }
        : {},
    index,
  }));

  const uniqueProductIds = [...new Set(normalizedItems.map((item) => item.productId))];
  const products = await Product.findAll({
    where: { id: { [Op.in]: uniqueProductIds }, status: true },
    include: productIncludes,
    transaction,
  });
  if (products.length !== uniqueProductIds.length) {
    throw new HttpError(400, 'One or more products are unavailable.');
  }
  const productsById = new Map(products.map((product) => [product.id, product]));
  const availableAddonIds = Array.from(
    new Set(
      products.flatMap((product) =>
        (product.productAddons ?? []).map((productAddon) => productAddon.addonId),
      ),
    ),
  );
  const [prices, inventoryByAddon] = await Promise.all([
    resolveProductPrices(products, currencyCode, currencyExchangeRateToPln, transaction),
    options.inventoryReservationOrderId ? getAddonInventoryAvailability(availableAddonIds, transaction, options.inventoryReservationOrderId) : getAddonInventoryAvailability(availableAddonIds, transaction),
  ]);

  // Resolve product defaults first: omitted and explicit default slots are the same experience.
  const resolvedItems = normalizedItems.map(item => {
    const product = productsById.get(item.productId)!;
    const config = product.storefrontConfig ?? {};
    return {
      ...item,
      experienceDate: resolveExperienceDate(item.experienceDate, config, product.name, {
        allowPastExperienceDates: options.allowPastExperienceDates,
      }),
      experienceTime: normalizeExperienceTime(item.experienceTime, config),
    };
  });
  const selectedItems = options.preserveExperienceLines ? resolvedItems : latestCartExperiences(resolvedItems);
  const quoteItems: StorefrontQuoteItem[] = selectedItems.map((item) => {
    const product = productsById.get(item.productId);
    if (!product) throw new HttpError(400, 'Product is unavailable.');
    const unitPrice = prices.get(product.id);
    if (unitPrice === undefined || !Number.isFinite(unitPrice) || unitPrice < 0) {
      throw new HttpError(409, `${product.name} does not have a valid storefront price.`);
    }
    const productConfig = product.storefrontConfig ?? {};
    const participantSelection = normalizeParticipantCount(
      item.quantity,
      item.options,
      productConfig,
      item.index,
    );
    const quantity = participantSelection.quantity;
    const experienceDate = resolveExperienceDate(item.experienceDate, productConfig, product.name, {
      allowPastExperienceDates: options.allowPastExperienceDates,
    });
    const experienceTime = normalizeExperienceTime(item.experienceTime, productConfig);
    const availability = evaluateStorefrontAvailability(productConfig, {
      experienceDate,
      experienceTime,
    });
    if (!availability.available) {
      throw new HttpError(400, availability.message || `${product.name} is unavailable for this date.`);
    }
    const normalizedOptions = validateCustomerOptions(
      participantSelection.options,
      productConfig,
      options.allowMissingCustomerDetails === true,
    );

    const availableProductAddons = new Map(
      (product.productAddons ?? []).map((productAddon) => [productAddon.addonId, productAddon]),
    );
    const seenAddonIds = new Set<number>();
    const addons = item.addons.map((addonInput, addonIndex) => {
      const addonId = asPositiveInteger(
        addonInput.addonId,
        `items addon ${addonIndex}.addonId`,
        Number.MAX_SAFE_INTEGER,
      );
      if (seenAddonIds.has(addonId)) throw new HttpError(400, 'Duplicate add-ons are not allowed.');
      seenAddonIds.add(addonId);
      const productAddon = availableProductAddons.get(addonId);
      const addon = productAddon?.addon as Addon | undefined;
      if (!productAddon || !addon || !addon.isActive) {
        throw new HttpError(400, `An add-on selected for ${product.name} is unavailable.`);
      }
      const addonConfig: StorefrontAddonConfig = productAddon.storefrontConfig ?? {};
      const addonAvailability = evaluateAddonAvailability(addonConfig, experienceDate);
      if (!addonAvailability.available) {
        throw new HttpError(400, `${addon.name}: ${addonAvailability.message}`);
      }
      const selectionMode = String(addonConfig.selectionMode ?? 'quantity').toLowerCase();
      const maxQuantity = resolveStorefrontAddonMaxQuantity(
        quantity,
        productAddon.maxPerAttendee,
        addonConfig,
      );
      const baseUnitPrice =
        productAddon.priceOverride === null ? Number(addon.basePrice ?? 0) : Number(productAddon.priceOverride);
      if (!Number.isFinite(baseUnitPrice) || baseUnitPrice < 0) {
        throw new HttpError(409, `${addon.name} does not have a valid price.`);
      }
      const baseUnitPriceInQuoteCurrency = convertPlnAmountToCurrency(
        baseUnitPrice,
        currencyCode,
        currencyExchangeRateToPln,
      );

      let addonQuantity = 1;
      let value = normalizeText(addonInput.value, 128) || null;
      let addonUnitPrice = baseUnitPriceInQuoteCurrency;
      let addonLineTotal = baseUnitPriceInQuoteCurrency;
      if (selectionMode === 'boolean') {
        const selected =
          addonInput.quantity === undefined
            ? ['true', 'yes', '1', 'on'].includes((value ?? '').toLowerCase())
            : Number(addonInput.quantity) > 0;
        if (!selected) throw new HttpError(400, `${addon.name} was not selected.`);
        value = 'true';
      } else if (selectionMode === 'options') {
        const selectedOption = (addonConfig.options ?? []).find((option) => option.value === value);
        if (!selectedOption) throw new HttpError(400, `Please select a valid option for ${addon.name}.`);
        const selectedOptionPricePln = Number(selectedOption.price ?? baseUnitPrice);
        addonUnitPrice = convertPlnAmountToCurrency(
          selectedOptionPricePln,
          currencyCode,
          currencyExchangeRateToPln,
        );
        addonLineTotal = addonUnitPrice;
      } else {
        addonQuantity = asPositiveInteger(addonInput.quantity, `${addon.name} quantity`, maxQuantity);
        if (selectionMode === 'range') {
          const minimum = Math.max(1, Math.floor(Number(addonConfig.minQuantity ?? 1)));
          const maximum = Math.max(minimum, Math.floor(Number(addonConfig.maxQuantity ?? minimum)));
          if (addonQuantity < minimum || addonQuantity > maximum) {
            throw new HttpError(
              400,
              `${addon.name} quantity must be between ${minimum} and ${maximum}.`,
            );
          }
        }
        const allowedQuantities = selectionMode === 'quantity' ? addonConfig.allowedQuantities ?? [] : [];
        if (allowedQuantities.length > 0 && !allowedQuantities.includes(addonQuantity)) {
          throw new HttpError(
            400,
            `${addon.name} quantity must be one of: ${allowedQuantities.join(', ')}.`,
          );
        }
        const configuredTotal = addonConfig.quantityPrices?.[String(addonQuantity)];
        if (configuredTotal !== undefined) {
          addonLineTotal = convertPlnAmountToCurrency(
            Number(configuredTotal),
            currencyCode,
            currencyExchangeRateToPln,
          );
          addonUnitPrice = addonLineTotal / addonQuantity;
        } else {
          addonLineTotal = baseUnitPriceInQuoteCurrency * addonQuantity;
        }
      }
      if (![addonUnitPrice, addonLineTotal].every((price) => Number.isFinite(price) && price >= 0)) {
        throw new HttpError(409, `${addon.name} does not have a valid configured price.`);
      }
      const variants = normalizeStorefrontAddonVariants(
        addonInput.variants,
        addon.name,
        addonQuantity,
        inventoryByAddon.get(addonId),
      );
      return {
        addonId,
        name: addon.name,
        quantity: addonQuantity,
        value,
        variants,
        unitPrice: roundMoney(addonUnitPrice),
        total: roundMoney(addonLineTotal),
      };
    });

    const baseTotal = roundMoney(unitPrice * quantity);
    const addonTotal = roundMoney(addons.reduce((sum, addon) => sum + addon.total, 0));
    return {
      productId: product.id,
      productName: product.name,
      productSlug: `${slugify(product.name) || 'experience'}-${product.id}`,
      quantity,
      experienceDate,
      experienceTime,
      unitPrice: roundMoney(unitPrice),
      baseTotal,
      addonTotal,
      total: roundMoney(baseTotal + addonTotal),
      addons,
      options: normalizedOptions,
    };
  });

  const subtotal = roundMoney(quoteItems.reduce((sum, item) => sum + item.baseTotal, 0));
  const addonTotal = roundMoney(quoteItems.reduce((sum, item) => sum + item.addonTotal, 0));
  const calculatedAmountBeforeDiscount = roundMoney(subtotal + addonTotal);
  const amountBeforeDiscountOverride = normalizeAmountBeforeDiscountOverride(options.amountBeforeDiscountOverride);
  const pricedQuoteItems = amountBeforeDiscountOverride === null
    ? quoteItems
    : applyAmountBeforeDiscountOverride(quoteItems, amountBeforeDiscountOverride);
  const pricedSubtotal = roundMoney(pricedQuoteItems.reduce((sum, item) => sum + item.baseTotal, 0));
  const pricedAddonTotal = roundMoney(pricedQuoteItems.reduce((sum, item) => sum + item.addonTotal, 0));
  const merchandiseSubtotal = roundMoney(pricedSubtotal + pricedAddonTotal);
  const discounts = await resolvePromotions(requestedCodes, merchandiseSubtotal, pricedQuoteItems, currencyCode, transaction, options.checkoutEmail);
  const discountTotal = roundMoney(discounts.reduce((sum, discount) => sum + discount.amount, 0));

  return {
    currency: currencyCode,
    currencyExchangeRateToPln,
    subtotal: pricedSubtotal,
    addonTotal: pricedAddonTotal,
    calculatedAmountBeforeDiscount,
    amountBeforeDiscountOverride,
    discountTotal,
    total: roundMoney(merchandiseSubtotal - discountTotal),
    discountCode: discounts[0]?.code ?? null,
    discountCodes: discounts.map((discount) => discount.code),
    promotionId: discounts[0]?.promotionId ?? null,
    discounts,
    items: pricedQuoteItems,
  };
};
