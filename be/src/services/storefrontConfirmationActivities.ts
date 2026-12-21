import dayjs from 'dayjs';
import type { Transaction } from 'sequelize';
import sequelize from '../config/database.js';
import Product from '../models/Product.js';
import type StorefrontOrder from '../models/StorefrontOrder.js';
import type { StorefrontProductConfig } from '../types/storefront.js';
import { emailGroupFor, successGroupFor, type ProductGroupSettings } from '../utils/productGroups.js';
import { createProductSlug } from '../utils/storefrontProductSlug.js';
import logger from '../utils/logger.js';
import { getConfigValue } from './configService.js';
import { confirmationActivitiesAllowed } from './storefrontConfirmationChoice.js';
import { resolveConfirmationDiscount, type ConfirmationDiscount } from './confirmationDiscount.js';
import { readProductGroups } from './productGroupsService.js';
import { evaluateStorefrontAvailability, normalizeStorefrontAvailability, STOREFRONT_AVAILABILITY_TIMEZONE } from './storefrontAvailabilityService.js';
import { resolveProductPrices, STOREFRONT_CURRENCY } from './storefrontCommerceService.js';

export type EmailActivity = {
  name: string;
  price: number;
  minimum: number;
  imageUrl: string;
  href: string;
  discount?: ActivityOffer;
};

// Keep the wording identical on both surfaces. A code is for the next cart,
// never a change to the ticket price or the payment on this receipt.
export function activityOffer(discount: ConfirmationDiscount) {
  const { code, type, value, applicationBasis, productIds, minSubtotal, discountScope, validTo } = discount;
  const amount = (n: number) => Number.isInteger(n) ? String(n) : n.toFixed(2);
  const saving = type === 'percentage' ? amount(value) + '% off'
    : amount(value) + ' zł off per ' + (applicationBasis === 'person' ? 'person' : 'booking');
  const storewide = discount.coverage === 'store';
  const reach = storewide ? 'all' : discount.coverage === 'selected' ? 'selected' : '';
  const headline = reach ? saving + (type === 'fixed' ? ' on ' : ' ') + reach + ' activities in our store' : saving;
  const conditions = [];
  if (minSubtotal > 0) conditions.push('Minimum cart subtotal ' + amount(minSubtotal) + ' zł.');
  if (discountScope === 'tour') conditions.push('Add-ons excluded.');
  if (validTo) {
    const expires = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Europe/Warsaw', day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
    }).format(new Date(validTo));
    conditions.push('Valid until ' + expires + ' Krakow time.');
  }
  return { code, headline, storewide, conditions: conditions.join(' '), productIds, validTo };
}
type ActivityOffer = ReturnType<typeof activityOffer>;

type Item = { productId: number; quantity: number };
type ActivityProduct = Pick<Product, 'id' | 'name' | 'status' | 'images' | 'imageUrl' | 'storefrontConfig'>;

function activityIds(settings: ProductGroupSettings, items: Item[], select: typeof emailGroupFor): number[] {
  if (!items.length) return [];
  const guests = Math.max(1, ...items.map(item => Number(item.quantity) || 1));
  const booked = new Set(items.map(item => Number(item.productId)));
  const group = select(settings, guests);
  return group?.productIds.filter(id => !booked.has(id)) ?? [];
}

export function emailActivityIds(settings: ProductGroupSettings, items: Item[]): number[] {
  return activityIds(settings, items, emailGroupFor);
}

// Only called from the token-verified paid confirmation, never the public catalogue.
export async function successActivityOffer(order: StorefrontOrder, items: Item[]) {
  if (order.orderSource !== 'storefront' || !items.length) return null;
  const settings = await readProductGroups();
  if (!settings.successPromotionId) return null;
  const ids = activityIds(settings, items, successGroupFor);
  if (!ids.length) return null;
  const discount = await resolveConfirmationDiscount(settings.successPromotionId, ids);
  return discount ? activityOffer(discount) : null;
}

function hasDates(config: StorefrontProductConfig, now: Date) {
  const availability = normalizeStorefrontAvailability(config.availability);
  if (!availability || !['fixed', 'allowed_dates'].includes(availability.dateMode ?? '')) return true;
  const dates = availability.dateMode === 'fixed' ? [availability.fixedDate] : availability.allowedDates;
  const today = dayjs(now).tz(STOREFRONT_AVAILABILITY_TIMEZONE).format('YYYY-MM-DD');
  return dates?.some(date => date && date >= today
    && evaluateStorefrontAvailability(config, { experienceDate: date, now }).available);
}

function publicUrl(input?: string | null): URL | null {
  if (!input) return null;
  try {
    const url = new URL(input);
    return url.protocol === 'https:' && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

// Only public catalogue values enter these URLs. An email click never carries
// an order reference, the recipient address or a success-page attribution proof.
export function emailActivities(
  ids: number[], products: ActivityProduct[], prices: ReadonlyMap<number, number>,
  storefrontUrl: string, now = new Date(), promotion?: ConfirmationDiscount | null,
): EmailActivity[] {
  const base = publicUrl(storefrontUrl);
  if (!base) return [];
  const byId = new Map(products.map(product => [Number(product.id), product]));
  const discount = promotion ? activityOffer(promotion) : null;
  return ids.flatMap(id => {
    const product = byId.get(id);
    const price = prices.get(id);
    if (!product?.status || !product.name.trim() || !price || !Number.isFinite(price) || price <= 0) return [];
    const config = product.storefrontConfig ?? {};
    if (!hasDates(config, now)) return [];
    const cover = publicUrl(product.imageUrl) ?? [...(product.images ?? [])]
      .sort((a, b) => a.order - b.order).map(image => publicUrl(image.url)).find(Boolean);
    if (!cover) return [];
    const slug = createProductSlug(product);
    const target = new URL(base.href);
    target.pathname = base.pathname.replace(/\/+$/, '') + '/' + slug + '/';
    target.hash = '';
    target.search = new URLSearchParams({
      utm_source: 'email_confirmation', utm_medium: 'email', utm_campaign: 'post_booking', utm_content: slug,
    }).toString();
    const minimum = Number(config.minParticipants);
    return [{
      name: product.name.replace(/[\r\n]+/g, ' ').trim(),
      price, minimum: Number.isSafeInteger(minimum) && minimum > 1 ? minimum : 1,
      imageUrl: cover.href, href: target.href,
      ...(discount?.productIds.includes(id) ? { discount } : {}),
    }];
  });
}

type ActivityContext = { preview: true } | { preview: false; transaction: Transaction; order: StorefrontOrder };

async function load(items: Item[], context: ActivityContext): Promise<EmailActivity[]> {
  const transaction = context.preview ? undefined : context.transaction;
  const settings = await readProductGroups(transaction);
  const ids = emailActivityIds(settings, items);
  if (!ids.length) return [];
  if (!context.preview && (!transaction || !(await confirmationActivitiesAllowed(context.order, transaction)))) return [];
  const products = await Product.findAll({
    where: { id: ids, status: true },
    attributes: ['id', 'name', 'status', 'price', 'imageUrl', 'images', 'storefrontConfig'],
    transaction,
  });
  const prices = await resolveProductPrices(products, STOREFRONT_CURRENCY, 1, transaction);
  const base = String(getConfigValue('STOREFRONT_PUBLIC_URL') ?? '').trim() || 'https://krawlthroughkrakow.com/store2';
  const discount = settings.emailPromotionId
    ? await resolveConfirmationDiscount(settings.emailPromotionId, ids, transaction) : null;
  return emailActivities(ids, products, prices, base, new Date(), discount);
}

// Keep optional reads inside a savepoint. A database error must not poison
// the transaction which records delivery of the essential booking confirmation.
export async function customerConfirmationActivities(order: StorefrontOrder, transaction: Transaction) {
  if (order.orderSource !== 'storefront' || order.status !== 'confirmed' || order.paymentStatus !== 'paid'
    || !order.items?.length || !order.customerEmail) return [];
  try {
    return await sequelize.transaction({ transaction }, nested => load(order.items ?? [], {
      preview: false, transaction: nested, order,
    }));
  } catch {
    logger.warn('[storefront] Optional confirmation activities unavailable.');
    return [];
  }
}

// Used only by the existing staff template gallery with its fictitious booking.
export async function previewConfirmationActivities(items: Item[]) {
  try {
    return await load(items, { preview: true });
  } catch {
    return [];
  }
}
