import Decimal from 'decimal.js';
import { createHash } from 'node:crypto';
import { type Transaction } from 'sequelize';
import Addon from '../models/Addon.js';
import ProductAddon from '../models/ProductAddon.js';
import AddonInventoryMapping from '../models/AddonInventoryMapping.js';
import BookingAddon from '../models/BookingAddon.js';
import HttpError from '../errors/HttpError.js';
import { GYG_CURRENCIES, type GygProductMapping } from '../config/getYourGuideApiConfig.js';

const digits = (currency: string) => new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;

/** Channel entitlements never borrow storefront bundles, day restrictions or stock promises. */
export async function getGygAddonCatalog(mapping: GygProductMapping, transaction?: Transaction, inventoryFixture = false) {
  const result: Array<{ addonId: number; name: string; addonType: string; addonDescription: string; retailPrice: number; currency: string }> = [];
  for (const configured of mapping.addons ?? []) {
    const link = await ProductAddon.findOne({ where: { productId: mapping.productId, addonId: configured.addonId }, transaction });
    const addon = link ? await Addon.findByPk(configured.addonId, { transaction }) : null;
    if (!link || !addon?.isActive) continue;
    if (configured.fulfillment === 'size-follow-up' && !addon.name.toLowerCase().includes('shirt')) {
      throw new HttpError(503, 'Size follow-up requires a T-shirt add-on');
    }
    if (!inventoryFixture && configured.fulfillment !== 'size-follow-up' && await AddonInventoryMapping.findOne({ where: { addonId: addon.id, isActive: true }, transaction })) {
      throw new HttpError(503, 'GetYourGuide add-ons cannot have their own stock capacity');
    }
    const config = link.storefrontConfig ?? {};
    if (!configured.fulfillment && (config.availability?.enabled === false || config.availability?.daysOfWeek?.length || config.options?.length ||
      config.selectionMode === 'options' || Object.keys(config.quantityPrices ?? {}).length)) {
      throw new HttpError(503, 'GetYourGuide add-on requires unsupported dates, options or bundle pricing');
    }
    const sourcePrice = link.priceOverride ?? addon.basePrice;
    if ((configured.retailPrice === undefined && sourcePrice == null) || !mapping.addonCurrency) throw new HttpError(503, 'GetYourGuide add-on price or currency is not configured');
    const price = configured.retailPrice !== undefined ? new Decimal(configured.retailPrice)
      : new Decimal(sourcePrice!).times(new Decimal(10).pow(digits(mapping.addonCurrency)));
    if (!price.isInteger() || price.isNegative() || price.gt(2147483647)) throw new HttpError(503, 'Invalid GetYourGuide add-on price');
    result.push({ ...configured, name: addon.name, retailPrice: price.toNumber(), currency: mapping.addonCurrency });
  }
  return result;
}

/** Never drop a paid, unknown add-on or include it in the guest count. */
export async function projectGygAddons(input: unknown, mapping: GygProductMapping, currency: string, transaction?: Transaction) {
  if (input === undefined || input === null) return { snapshot: { addons: [] }, amount: '0.00', complete: true };
  if (!Array.isArray(input) || input.length > 100) return { snapshot: { addons: [], getyourguideUnparsedAddons: input }, amount: null, complete: false };
  // A configuration edit must not cause rejection of an already paid booking.
  const catalog = await getGygAddonCatalog(mapping, transaction).catch(() => []);
  let total = new Decimal(0), complete = GYG_CURRENCIES.has(currency);
  const addons = input.map(value => {
    const item = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
    const type = typeof item.addonType === 'string' ? item.addonType : '';
    const description = typeof item.addonDescription === 'string' ? item.addonDescription.trim() : '';
    const match = catalog.find(a => a.addonType === type && (!description || a.addonDescription === description) &&
      (description || catalog.filter(other => other.addonType === type).length === 1));
    const validInput = Number.isSafeInteger(item.count) && Number(item.count) > 0 && Number(item.count) <= 5000 &&
      Number.isSafeInteger(item.retailPrice) && Number(item.retailPrice) >= 0 && GYG_CURRENCIES.has(currency);
    const quantity = Number.isSafeInteger(item.count) && Number(item.count) > 0 && Number(item.count) <= 5000 ? Number(item.count) : 0;
    const candidatePrice = validInput ? new Decimal(Number(item.retailPrice)).div(new Decimal(10).pow(digits(currency))) : null;
    const valid = !!candidatePrice && candidatePrice.lte('9999999999.99') && candidatePrice.times(quantity).lte('9999999999.99');
    complete = complete && valid;
    const unitPrice = valid ? candidatePrice : null;
    if (unitPrice) total = total.plus(unitPrice.times(quantity));
    return { addonId: match?.addonId ?? null, name: match?.name ?? (description.slice(0, 512) || type || 'Unmapped GetYourGuide add-on'),
      quantity, unitPrice: unitPrice?.toNumber() ?? null, total: unitPrice?.times(quantity).toNumber() ?? null, totalPrice: unitPrice?.times(quantity).toNumber() ?? null,
      source: 'getyourguide-api', addonType: type, addonDescription: description, requiresReview: !match || !valid,
      ...(!match || !valid ? { providerItem: item } : {}) };
  });
  const amount = complete && total.lte('9999999999.99') ? total.toFixed(2) : null;
  return { snapshot: { addons }, amount, complete: complete && amount !== null };
}

export async function syncGygBookingAddons(bookingId: number, addons: Array<Record<string, unknown>>, currency: string, transaction: Transaction) {
  const existing = await BookingAddon.findAll({ where: { bookingId }, transaction, lock: true });
  for (const row of existing) {
    if (row.metadata?.source === 'getyourguide-api') await row.destroy({ transaction });
  }
  for (const [index, addon] of addons.entries()) {
    await BookingAddon.create({ bookingId, addonId: addon.addonId as number | null,
      platformAddonId: `gyg-addon-${createHash('sha256').update(JSON.stringify([addon.addonType, addon.addonDescription, index])).digest('hex')}`, platformAddonName: String(addon.name).slice(0, 255),
      quantity: Number(addon.quantity), unitPrice: addon.unitPrice == null ? null : String(addon.unitPrice),
      totalPrice: addon.totalPrice == null ? null : String(addon.totalPrice), currency: GYG_CURRENCIES.has(currency) ? currency : null,
      isIncluded: false, metadata: { source: 'getyourguide-api', requiresReview: addon.requiresReview, providerItem: addon.providerItem ?? null } } as never, { transaction });
  }
}
