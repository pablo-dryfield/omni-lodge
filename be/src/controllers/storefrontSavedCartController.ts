import dayjs from 'dayjs';
import type { NextFunction, Response } from 'express';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import {jsonDigest} from '../utils/canonicalJson.js';
import {getConfigValue,refreshConfigCacheKeys} from '../services/configService.js';
import AuditLog from '../models/AuditLog.js';
import StorefrontOrder from '../models/StorefrontOrder.js';
import StorefrontSavedCart from '../models/StorefrontSavedCart.js';
import Booking from '../models/Booking.js';
import Product from '../models/Product.js';
import { getAllowedProductTypeIds, requireProductAccess } from '../services/productScopeService.js';
import { assertBookingManagementAccess } from '../services/localBookingActionPolicy.js';
import { hasModuleActionPermission } from '../middleware/authorizationMiddleware.js';
import { buildManifestBookingSearchWhere } from '../utils/manifestBookingSearch.js';
import { excludeMergedBookings } from '../services/bookings/canonicalBookingScope.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { quoteStorefrontCart, type StorefrontCartInput } from '../services/storefrontCommerceService.js';
import { parseAmountBeforeDiscountOverride, savedCartManualPricingOptions } from '../services/storefrontManualPricing.js';
import { acceptPreparedUpgradeReview, attachPreparedBookingUpgrade, disablePreparedBookingUpgrade, previewPreparedBookingUpgrade, previewPreparedUpgradeReview, quotePreparedBookingUpgrade } from '../services/bookings/preparedBookingUpgradeService.js';
import { deliverStorefrontOrderEmails } from '../services/storefrontOrderEmailService.js';
import {
  expireSavedCarts,
  getUsableSavedCart,
  normalizeSavedCartCustomer,
  normalizeSavedCartFromQuote,
  savedCartStatus,
} from '../services/storefrontSavedCartService.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const paymentUrl=(id:string)=>{
  const configured=String(getConfigValue('STOREFRONT_PUBLIC_URL')??'').trim()||'https://krawlthroughkrakow.com/store2';
  const base=new URL(configured);if(base.username||base.password||base.search||base.hash||!(base.protocol==='https:'||process.env.NODE_ENV!=='production'&&base.protocol==='http:'&&['127.0.0.1','localhost'].includes(base.hostname)))throw new HttpError(503,'Configure a valid public storefront URL.');
  base.pathname=base.pathname.replace(/\/+$/,'')+'/cart';base.searchParams.set('shared',id);return base.href;
};

const publicId = (value: unknown): string => {
  const normalized = String(value ?? '').trim();
  if (!UUID_PATTERN.test(normalized)) throw new HttpError(400, 'Prepared cart ID is invalid.');
  return normalized;
};

const expirationDate = (body: Record<string, unknown>): Date => {
  if (body.expiresAt) {
    const parsed = new Date(String(body.expiresAt));
    if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
      throw new HttpError(400, 'Expiration must be in the future.');
    }
    if (parsed.getTime() > dayjs().add(90, 'day').valueOf()) {
      throw new HttpError(400, 'Prepared carts cannot remain active for more than 90 days.');
    }
    return parsed;
  }
  const days = Math.floor(Number(body.expiresInDays ?? 7));
  if (!Number.isInteger(days) || days < 1 || days > 90) {
    throw new HttpError(400, 'Expiration must be between 1 and 90 days.');
  }
  return dayjs().add(days, 'day').toDate();
};

const serialize = (savedCart: StorefrontSavedCart, orderPublicId: string | null = null, order: StorefrontOrder | null = null) => ({
  id: savedCart.id,
  publicId: savedCart.publicId,
  paymentUrl:paymentUrl(savedCart.publicId),
  name: savedCart.name,
  status: savedCartStatus(savedCart),
  cart: savedCart.cart,
  customer: savedCart.customer,
  quote: savedCart.quoteSnapshot,
  currency: savedCart.currency,
  total: Number(savedCart.total),
  manualPricing: savedCart.metadata?.manualPricing ?? null,
  bookingUpgrade: savedCart.metadata?.bookingUpgrade ?? null,
  bookingUpgradeNeedsReview: order?.metadata?.bookingUpgradeNeedsReview === true,
  locked: savedCart.isLocked,
  expiresAt: savedCart.expiresAt,
  openedAt: savedCart.openedAt,
  checkoutStartedAt: savedCart.checkoutStartedAt,
  paidAt: savedCart.paidAt,
  disabledAt: savedCart.disabledAt,
  orderId: savedCart.orderId,
  orderPublicId,
  createdByUserId: savedCart.createdByUserId,
  createdAt: savedCart.createdAt,
  updatedAt: savedCart.updatedAt,
});

const quoteInput = async (value: unknown, manualAmount?: unknown) => {
  const amountBeforeDiscountOverride = parseAmountBeforeDiscountOverride(manualAmount);
  const quote = await quoteStorefrontCart(value as StorefrontCartInput, undefined, {
    allowMissingCustomerDetails: true,
    preserveExperienceLines: true,
    ...(amountBeforeDiscountOverride !== null ? { amountBeforeDiscountOverride } : {}),
  });
  return { quote, cart: normalizeSavedCartFromQuote(quote) };
};

const assertCartScope = async (request: AuthenticatedRequest, cart: StorefrontCartInput) => {
  if (await getAllowedProductTypeIds(request) === null) return;
  for (const id of new Set(cart.items.map(item => Number(item.productId)))) await requireProductAccess(request, id);
};

export const previewSavedCart = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await quoteInput(request.body?.cart, request.body?.amountBeforeDiscountOverride);
    await assertCartScope(request, result.cart);
    const upgrade = await previewPreparedBookingUpgrade(request, request.body?.bookingUpgrade, result.quote);
    const quote=upgrade?.quote??result.quote;
    response.json({ ...result, quote,quoteFingerprint:jsonDigest(quote) });
  } catch (error) {
    next(error);
  }
};

export const createSavedCart = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const userId = request.authContext?.id;
    if (!userId) throw new HttpError(401, 'Unauthorized.');
    await refreshConfigCacheKeys(['STOREFRONT_PUBLIC_URL']);
    paymentUrl('validation-only');
    const result = await quoteInput(request.body?.cart, request.body?.amountBeforeDiscountOverride);
    await assertCartScope(request, result.cart);
    const upgrade = await previewPreparedBookingUpgrade(request, request.body?.bookingUpgrade, result.quote);
    const quote = upgrade?.quote ?? result.quote;
    if(request.body?.expectedQuoteFingerprint!==undefined&&(typeof request.body.expectedQuoteFingerprint!=='string'||request.body.expectedQuoteFingerprint!==jsonDigest(quote)))throw new HttpError(409,'The prepared booking price or contents changed. Review the current quote before creating the payment link.');
    const cart = result.cart;
    const customer = normalizeSavedCartCustomer(request.body?.customer);
    const defaultName = customer?.fullName || quote.items.map((item) => item.productName).join(' + ');
    const name = String(request.body?.name ?? defaultName).trim().slice(0, 160);
    if (!name) throw new HttpError(400, 'A prepared cart name is required.');

    const manualPricing = quote.amountBeforeDiscountOverride != null ? {
      amountBeforeDiscount: quote.amountBeforeDiscountOverride,
      calculatedAmountBeforeDiscount: quote.calculatedAmountBeforeDiscount,
      currency: quote.currency,
      createdByUserId: userId,
      createdAt: new Date().toISOString(),
    } : null;
    const savedCart = await sequelize.transaction(async (transaction) => {
      const created = await StorefrontSavedCart.create({
      name,
      status: 'active',
      cart,
      customer,
      quoteSnapshot: quote,
      currency: quote.currency,
      total: quote.total,
      isLocked: true,
      expiresAt: expirationDate(request.body ?? {}),
      createdByUserId: userId,
      metadata: { initialTotal: quote.total, ...(manualPricing ? { manualPricing } : {}) },
      }, { transaction });
      if (manualPricing) await AuditLog.create({
        actorId: userId, action: 'storefront.prepared_cart.manual_price',
        entity: 'storefront_saved_cart', entityId: String(created.id),
        metaJson: { publicId: created.publicId, manualPricing },
      }, { transaction });
      if (upgrade) await attachPreparedBookingUpgrade(created, upgrade, userId, transaction);
      return created;
    });
    response.status(201).json({ data: serialize(savedCart) });
  } catch (error) {
    next(error);
  }
};

export const findUpgradeBookings = async (request: AuthenticatedRequest, response: Response, next: NextFunction): Promise<void> => {
  try {
    if (!await hasModuleActionPermission(request, 'booking-management', 'update')) throw new HttpError(403, 'Booking management update permission is required.');
    const term = String(request.query.search ?? '').trim();
    if (!term || term.length > 200) throw new HttpError(400, 'Enter a booking ID, reference or customer name.');
    const bookings = await Booking.findAll({ where: excludeMergedBookings(buildManifestBookingSearchWhere(term)),
      order: [['experienceStartAt', 'DESC']], limit: 20 });
    const data = [];
    for (const booking of bookings) {
      try { await assertBookingManagementAccess(request, booking); }
      catch (error) { if (error instanceof HttpError && error.status === 403) continue; throw error; }
      data.push({ id: Number(booking.id), reference: booking.platformBookingId, platform: booking.platform,
        product: booking.productName, date: booking.experienceDate, startAt: booking.experienceStartAt,
        guests: Number(booking.partySizeTotal), status: booking.status, paymentStatus: booking.paymentStatus,
        currency: booking.currency, recordedValue: Number(booking.priceGross),
        recordedCommission: Number(booking.commissionAmount ?? 0),
        customer: { fullName: `${booking.guestFirstName ?? ''} ${booking.guestLastName ?? ''}`.trim(),
          email: booking.guestEmail ?? '', phone: booking.guestPhone ?? '', phoneCountry: '' },
      });
    }
    response.json({ data });
  } catch (error) { next(error); }
};

export const listSavedCarts = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    if(request.query?.refreshExpiry!=='false')await expireSavedCarts();
    let rows = await StorefrontSavedCart.findAll({ order: [['createdAt', 'DESC']], limit: 250 });
    const allowed = await getAllowedProductTypeIds(request);
    if (allowed !== null) {
      const products = await Product.findAll({ where: { productTypeId: { [Op.in]: allowed } }, attributes: ['id'] });
      const ids = new Set(products.map(product => Number(product.id)));
      rows = rows.filter(row => row.cart.items.length > 0 && row.cart.items.every(item => ids.has(Number(item.productId))));
    }
    const orderIds = rows.map((row) => row.orderId).filter((id): id is number => id !== null);
    const orders = orderIds.length
      ? await StorefrontOrder.findAll({ where: { id: { [Op.in]: orderIds } }, attributes: ['id', 'publicId', 'metadata', 'status'] })
      : [];
    const orderPublicIds = new Map(orders.map((order) => [Number(order.id), order.publicId]));
    const ordersById = new Map(orders.map((order) => [Number(order.id), order]));
    response.json({
      data: rows.map((row) => serialize(row, row.orderId ? orderPublicIds.get(Number(row.orderId)) ?? null : null,
        row.orderId ? ordersById.get(Number(row.orderId)) ?? null : null)),
    });
  } catch (error) {
    next(error);
  }
};

export const disableSavedCart = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const savedCart = await StorefrontSavedCart.findOne({ where: { publicId: publicId(request.params.publicId) } });
    if (!savedCart) throw new HttpError(404, 'Prepared cart not found.');
    await assertCartScope(request, savedCart.cart);
    if (savedCart.status === 'paid') throw new HttpError(409, 'A paid cart cannot be disabled.');
    if (savedCart.metadata?.bookingUpgradeRequestId) {
      const originalId = Number((savedCart.metadata.bookingUpgrade as Record<string, unknown> | undefined)?.originalBookingId);
      const original = await Booking.findByPk(originalId);
      if (!original) throw new HttpError(404, 'Original booking not found.');
      await assertBookingManagementAccess(request, original);
      await disablePreparedBookingUpgrade(savedCart, request.authContext!.id);
      await savedCart.reload();
    } else await savedCart.update({ status: 'disabled', disabledAt: new Date() });
    response.json({ data: serialize(savedCart) });
  } catch (error) {
    next(error);
  }
};

export const getPreparedUpgradeReview = async (request: AuthenticatedRequest, response: Response, next: NextFunction) => {
  try {
    const saved = await StorefrontSavedCart.findOne({ where: { publicId: publicId(request.params.publicId) } });
    if (!saved) throw new HttpError(404, 'Prepared link not found.');
    response.json({ data: (await previewPreparedUpgradeReview(request, saved)).data });
  } catch (error) { next(error); }
};

export const confirmPreparedUpgradeReview = async (request: AuthenticatedRequest, response: Response, next: NextFunction) => {
  try {
    const saved = await StorefrontSavedCart.findOne({ where: { publicId: publicId(request.params.publicId) } });
    if (!saved) throw new HttpError(404, 'Prepared link not found.');
    const orderPublicId = await acceptPreparedUpgradeReview(request, saved, request.body?.fingerprint, request.body?.reason);
    let warning: string | null = null;
    try { await deliverStorefrontOrderEmails(orderPublicId); }
    catch { warning = 'The upgrade was applied. Its confirmation email needs retrying.'; }
    response.json({ orderPublicId, warning });
  } catch (error) { next(error); }
};

export const getPublicSavedCart = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const savedCart = await getUsableSavedCart(publicId(request.params.publicId));
    const fullQuote = await quoteStorefrontCart(savedCart.cart, undefined, {
      allowMissingCustomerDetails: true, preserveExperienceLines: true,
      ...savedCartManualPricingOptions(savedCart),
    });
    const quote = await quotePreparedBookingUpgrade(savedCart, fullQuote);
    await savedCart.update({
      openedAt: savedCart.openedAt || new Date(),
      quoteSnapshot: quote,
      currency: quote.currency,
      total: quote.total,
    });
    response.json({
      preparedCart: {
        publicId: savedCart.publicId,
        name: savedCart.name,
        status: savedCartStatus(savedCart),
        cart: savedCart.cart,
        customer: savedCart.customer,
        quote,
        locked: true,
        expiresAt: savedCart.expiresAt,
      },
    });
  } catch (error) {
    next(error);
  }
};
