import type { NextFunction, Request, Response } from 'express';
import { recoveryAcquisitionAttribution, recoveryOrderAttributionMetadata } from '../services/storefrontRecoveryAttribution.js';
import type Stripe from 'stripe';
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import { checkoutSelectionFingerprint, protectStorefrontPaymentSelection } from '../services/storefrontCheckoutProtectionService.js';
import {
  getStorefrontStripePublishableKey,
  getStorefrontStripeClient,
  isStorefrontStripeConfigured,
} from '../finance/services/stripeClient.js';
import Booking from '../models/Booking.js';
import BookingEvent from '../models/BookingEvent.js';
import AuditLog from '../models/AuditLog.js';
import StorefrontOrder from '../models/StorefrontOrder.js';
import StorefrontOrderItem from '../models/StorefrontOrderItem.js';
import StorefrontOngoingCart from '../models/StorefrontOngoingCart.js';
import StorefrontSavedCart from '../models/StorefrontSavedCart.js';
import {
  quoteStorefrontCart,
  STOREFRONT_CURRENCY,
  type StorefrontCartInput,
  type StorefrontQuote,
} from '../services/storefrontCommerceService.js';
import {
  confirmationMeetingPoint, deliverStorefrontOrderEmails, loadOrderProductDetails,
} from '../services/storefrontOrderEmailService.js';
import { createBookingBarcodes } from '../services/bookingBarcodeService.js';
import { findLockedStorefrontOrderWithItems } from '../services/storefrontOrderPersistenceService.js';
import { projectStorefrontOrderBookings } from '../services/storefrontOrderProjectionService.js';
import { resolvePaidOrderFulfillmentPolicy } from '../services/storefrontOrderFulfillmentPolicy.js';
import {
  consumeStorefrontOrderResourceReservations,
  incrementStorefrontPromotionRedemptions,
} from '../services/storefrontOrderResourceReservationService.js';
import { maybeSendTshirtSizeSelectionEmail } from '../services/bookings/tshirtSizeEmailAutomationService.js';
import { getStorefrontPublicConfig } from '../services/storefrontPublicConfigService.js';
import {
  normalizeSavedCartFromQuote,
  addCustomerToSavedCart,
  getUsableSavedCart,
} from '../services/storefrontSavedCartService.js';
import {
  assertOngoingCartVersion,
  ongoingCartFingerprint,
  getUsableOngoingCart,
  markOngoingCartConverted,
  recordOngoingCartEvent,
  recordOngoingCartEventByIdentity,
  resetOngoingCartCheckoutActivity,
  upsertOngoingCart,
} from '../services/storefrontOngoingCartService.js';
import logger from '../utils/logger.js';
import { ingestClientJourneyEvents } from '../services/storefrontJourneyService.js';
import { readPublicProductGroups } from '../services/productGroupsService.js';
import { saveConfirmationChoice } from '../services/storefrontConfirmationChoice.js';
import { savedCartManualPricingOptions } from '../services/storefrontManualPricing.js';
import { linkPreparedUpgradeOrder, quotePreparedBookingUpgrade, settlePreparedBookingUpgrade } from '../services/bookings/preparedBookingUpgradeService.js';
import { successActivityOffer } from '../services/storefrontConfirmationActivities.js';
import {
  linkPaidSuccessReferral,
  observeSuccessReferral,
  referralMetadata,
  withdrawSuccessReferral,
} from '../services/storefrontSuccessReferralService.js';

type CheckoutCustomer = {
  firstName: string;
  lastName: string;
  email: string;
  phone: string | null;
  countryCode: string | null;
};

const SYSTEM_USER_ID = Number(process.env.STOREFRONT_SYSTEM_USER_ID || 1);
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CONFIRMATION_TOKEN_HASH_KEY = 'confirmationTokenHash';

const text = (value: unknown, maxLength: number): string =>
  typeof value === 'string' ? value.trim().slice(0, maxLength) : '';

const optionalRecord = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const parseCustomer = (value: unknown): CheckoutCustomer => {
  const customer = optionalRecord(value);
  if (!customer) {
    throw new HttpError(400, 'Customer details are required.');
  }

  const firstName = text(customer.firstName, 100);
  const lastName = text(customer.lastName, 100);
  const email = text(customer.email, 254).toLowerCase();
  const phone = text(customer.phone, 40) || null;
  const countryCode = text(customer.countryCode, 2).toUpperCase() || null;

  if (!firstName || !lastName || !EMAIL_PATTERN.test(email)) {
    throw new HttpError(400, 'A valid first name, last name, and email are required.');
  }
  if (countryCode && !/^[A-Z]{2}$/.test(countryCode)) {
    throw new HttpError(400, 'Country code must be an ISO two-letter code.');
  }

  return { firstName, lastName, email, phone, countryCode };
};

const createConfirmationToken = (): { token: string; hash: string } => {
  const token = randomBytes(32).toString('base64url');
  return {
    token,
    hash: createHash('sha256').update(token).digest('hex'),
  };
};

const withConfirmationTokenHash = (
  metadata: Record<string, unknown> | null,
  hash: string,
): Record<string, unknown> => ({
  ...(metadata || {}),
  [CONFIRMATION_TOKEN_HASH_KEY]: hash,
});

const requireConfirmationToken = (order: StorefrontOrder, value: unknown): void => {
  const token = text(value, 255);
  const expected = text(order.metadata?.[CONFIRMATION_TOKEN_HASH_KEY], 64);
  const actual = token ? createHash('sha256').update(token).digest('hex') : '';
  const matches = expected.length === actual.length
    && expected.length > 0
    && timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
  if (!matches) throw new HttpError(403, 'This order confirmation is not available in this browser.');
};

const serializeQuote = (quote: StorefrontQuote) => ({
  ...quote,
  itemCount: quote.items.reduce((total, item) => total + item.quantity, 0),
});

const serializeOrder = async (order: StorefrontOrder) => {
  const bookings = await Booking.findAll({
    where: { platform: 'omnilodge', platformOrderId: order.publicId },
    attributes: ['id', 'platformBookingId'],
  });
  const bookingIdByPlatformId = new Map(
    bookings.map((booking) => [booking.platformBookingId, Number(booking.id)]),
  );

  return {
    publicId: order.publicId,
    status: order.status,
    paymentStatus: order.paymentStatus,
    currency: order.currency,
    subtotal: Number(order.subtotal),
    addonTotal: Number(order.addonTotal),
    discountTotal: Number(order.discountTotal),
    total: Number(order.total),
    ...(order.metadata?.bookingUpgradeRequestId ? {
      priorPaymentCredit: Number(order.metadata.priorPaymentCredit),
      totalBeforeCredit: Number(order.metadata.totalBeforeCredit),
      bookingUpgrade: order.metadata.bookingUpgrade,
      bookingUpgradeNeedsReview: order.metadata.bookingUpgradeNeedsReview === true,
    } : {}),
    customer: {
      firstName: order.customerFirstName,
      lastName: order.customerLastName,
      email: order.customerEmail,
      phone: order.customerPhone,
      countryCode: order.customerCountryCode,
    },
    items: (order.items || []).map((item) => ({
      bookingId: Number(order.metadata?.bookingUpgradePrincipalId) || bookingIdByPlatformId.get(`${order.publicId}-${item.id}`) || null,
      productId: item.productId,
      productName: item.productName,
      productSlug: item.productSlug,
      quantity: item.quantity,
      experienceDate: item.experienceDate,
      experienceTime: item.experienceTime,
      unitPrice: Number(item.unitPrice),
      baseTotal: Number(item.baseTotal),
      addonTotal: Number(item.addonTotal),
      total: Number(item.total),
      addons: item.addons,
      options: item.options,
    })),
    paidAt: order.paidAt,
    createdAt: order.createdAt,
  };
};

// Only the authenticated checkout confirmation needs check-in materials. A failed
// optional lookup must never turn a completed payment into a checkout error.
const serializeConfirmation = async (order: StorefrontOrder) => {
  const receipt = await serializeOrder(order);
  if (receipt.status !== 'confirmed' || receipt.paymentStatus !== 'paid') return receipt;
  const [images, details, offer] = await Promise.allSettled([
    createBookingBarcodes(receipt.items.map(item => item.bookingId ?? 0), 'preview'),
    loadOrderProductDetails(receipt.items),
    successActivityOffer(order, receipt.items),
  ]);
  if (images.status === 'rejected') logger.warn('[storefront] Receipt barcodes unavailable.');
  if (details.status === 'rejected') logger.warn('[storefront] Receipt meeting points unavailable.');
  return {
    ...receipt,
    ...(offer.status === 'fulfilled' && offer.value ? { activityDiscount: offer.value } : {}),
    items: receipt.items.map(item => ({
      ...item,
      bookingBarcode: images.status === 'fulfilled' && item.bookingId
        ? images.value.imageSources.get(item.bookingId) ?? null : null,
      meetingPoint: details.status === 'fulfilled'
        ? confirmationMeetingPoint(details.value.get(Number(item.productId))?.meetingPoint) : null,
    })),
  };
};

type StorefrontStripePayment = Stripe.Checkout.Session | Stripe.PaymentIntent;

export type FulfillPaidOrderOptions = {
  actorId?: number;
  paymentMethod?: string;
  paymentReceivedByUserId?: number | null;
  paymentNote?: string | null;
  receivedPaymentReference?: string | null;
  clientRequestId?: string | null;
};

const paymentIntentId = (payment: StorefrontStripePayment): string | null => {
  if (payment.object === 'payment_intent') return payment.id;
  return typeof payment.payment_intent === 'string'
    ? payment.payment_intent
    : payment.payment_intent?.id || null;
};

const persistPaidOrder = async (
  publicId: string,
  stripePayment: StorefrontStripePayment | null,
  options: FulfillPaidOrderOptions = {},
): Promise<StorefrontOrder> =>
  sequelize.transaction(async (transaction) => {
    const order = await findLockedStorefrontOrderWithItems(publicId, transaction);
    if (!order) throw new HttpError(404, 'Storefront order not found.');
    const now = new Date();
    const requestedStripePaymentIntentId = stripePayment
      ? paymentIntentId(stripePayment)
      : order.stripePaymentIntentId;
    const policy = resolvePaidOrderFulfillmentPolicy(order, {
      ...options,
      stripePaymentIntentId: requestedStripePaymentIntentId,
      fallbackPaymentMethod: stripePayment ? 'stripe' : Number(order.total) === 0 ? 'free' : 'unknown',
      systemUserId: SYSTEM_USER_ID,
    });
    if (!policy.shouldProcess) return order;
    const paidAt = order.paidAt || now;
    const promotionIds = Array.from(
      new Set(
        [
          ...(Array.isArray(order.metadata?.promotionIds) ? order.metadata.promotionIds : []),
          order.metadata?.promotionId,
        ]
          .map(Number)
          .filter((promotionId) => Number.isInteger(promotionId) && promotionId > 0),
      ),
    );
    const reservedPromotionIds = policy.firstSettlement && (policy.paymentMethod === 'bank_transfer' || order.orderSource === 'partner')
      ? new Set((await consumeStorefrontOrderResourceReservations({
          orderId: Number(order.id),
          promotionIds,
          now,
          transaction,
        })).consumedPromotionIds)
      : new Set<number>();

    await order.update(
      {
        status: 'confirmed',
        paymentStatus: 'paid',
        paymentMethod: policy.paymentMethod,
        stripePaymentIntentId: policy.firstSettlement
          ? policy.stripePaymentIntentId
          : order.stripePaymentIntentId,
        paidAt,
        metadata: policy.metadata,
        ...policy.receiptUpdates,
      },
      { transaction },
    );
    await StorefrontSavedCart.update(
      { status: 'paid', paidAt },
      { where: { orderId: order.id }, transaction },
    );
    await markOngoingCartConverted(order.id, paidAt, transaction, {
      customer: {
        fullName: `${order.customerFirstName} ${order.customerLastName}`.trim(),
        email: order.customerEmail, phone: order.customerPhone || '', phoneCountry: order.customerCountryCode || '',
      },
      cart: { items: (order.items ?? []).map(item => ({
        productId: item.productId, quantity: item.quantity,
        experienceDate: item.experienceDate, experienceTime: item.experienceTime,
      })) },
    });

    const projection = await projectStorefrontOrderBookings(
      order,
      {
        bookingStatus: 'confirmed',
        paymentStatus: 'paid',
        paymentMethod: policy.paymentMethod,
        actorId: policy.actorId,
        now,
        stripePaymentIntentId: policy.firstSettlement
          ? policy.stripePaymentIntentId
          : order.stripePaymentIntentId,
        preserveExistingBookingState: !policy.firstSettlement,
      },
      transaction,
    );
    await settlePreparedBookingUpgrade(order, projection.bookings, transaction);

    if (policy.firstSettlement && policy.paymentMethod === 'bank_transfer') {
      await AuditLog.create({
        actorId: policy.actorId,
        action: 'storefront.bank_transfer_payment_received',
        entity: 'storefront_order',
        entityId: String(order.id),
        metaJson: {
          publicId: order.publicId,
          paymentReference: order.paymentReference,
          receivedPaymentReference: options.receivedPaymentReference || null,
          total: Number(order.total),
          currency: order.currency,
          bookingIds: projection.bookings.map((booking) => Number(booking.id)),
        },
      }, { transaction });
      await BookingEvent.bulkCreate(projection.bookings.map((booking) => ({
        bookingId: booking.id,
        emailId: null,
        eventType: 'amended',
        platform: 'omnilodge',
        statusAfter: 'confirmed',
        eventPayload: {
          source: 'bank_transfer_payment_received',
          orderPublicId: order.publicId,
          paymentReference: order.paymentReference,
        },
        occurredAt: now,
        processedAt: now,
      })) as never[], { transaction });
    }

    const unconsumedPromotionIds = promotionIds.filter((promotionId) => !reservedPromotionIds.has(promotionId));
    if (policy.firstSettlement && unconsumedPromotionIds.length > 0) {
      await incrementStorefrontPromotionRedemptions(unconsumedPromotionIds, transaction);
    }

    return order;
  });

export const fulfillPaidOrder = async (
  publicId: string,
  stripePayment: StorefrontStripePayment | null,
  options: FulfillPaidOrderOptions = {},
): Promise<StorefrontOrder> => {
  const paymentId = stripePayment?.id || 'none';
  logger.info(`[storefront-fulfillment] Started order=${publicId} payment=${paymentId}`);

  let order: StorefrontOrder;
  try {
    order = await persistPaidOrder(publicId, stripePayment, options);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    logger.error(
      `[storefront-fulfillment] Failed order=${publicId} payment=${paymentId} error=${message}`,
    );
    throw error;
  }

  if (order.status !== 'confirmed' || order.paymentStatus !== 'paid') {
    logger.info(
      `[storefront-fulfillment] Skipped terminal order=${publicId} status=${order.status} paymentStatus=${order.paymentStatus}`,
    );
    return order;
  }

  if (order.metadata?.successReferralHash) {
    try {
      await linkPaidSuccessReferral(sequelize, order);
    } catch {
      // Payment is committed. A subsequent confirmation can safely retry attribution.
      logger.warn('[storefront] Post-purchase attribution unavailable.');
    }
  }

  try {
    const ongoing = await StorefrontOngoingCart.findOne({ where: { orderId: order.id } });
    if (ongoing) {
      await recordOngoingCartEvent(ongoing, {
        type: 'booking_confirmed',
        severity: 'info',
        message: 'Payment was accepted and the booking was confirmed.',
        details: {
          orderPublicId: order.publicId,
          paymentIntentId: order.stripePaymentIntentId,
        },
        dedupeKey: `booking_confirmed:${order.publicId}`,
        source: 'server',
      });
    }
  } catch (error) {
    logger.error(
      `[storefront-journey] Confirmation event failed for paid order ${publicId}: ${(error as Error).message}`,
    );
  }

  try {
    await deliverStorefrontOrderEmails(publicId);
  } catch (error) {
    // Payment fulfillment must remain successful even when Gmail is temporarily unavailable.
    // A later Stripe retry/browser confirmation will resume only the unsent recipient.
    logger.error(`[storefront-email] Delivery failed for paid order ${publicId}: ${(error as Error).message}`);
  }
  try {
    const bookings = await Booking.findAll({ where: { platformOrderId: publicId }, attributes: ['id'] });
    for (const booking of bookings) {
      await maybeSendTshirtSizeSelectionEmail(booking.id);
    }
  } catch (error) {
    logger.error(`[storefront-email] T-shirt size automation failed for paid order ${publicId}: ${(error as Error).message}`);
  }
  logger.info(`[storefront-fulfillment] Completed order=${publicId} payment=${paymentId}`);
  if (order.orderSource === 'partner') {
    try {
      const { reconcilePartnerOrder } = await import('../services/partners/partnerStripeService.js');
      await reconcilePartnerOrder(order.id);
    } catch { logger.warn(`[partners] Payment confirmed; allocation awaits reconciliation for order ${publicId}.`); }
  }
  return order;
};

export const getStorefrontConfig = async (_request: Request, response: Response, next: NextFunction) => {
  try {
    response.json(getStorefrontPublicConfig());
  } catch (error) {
    next(error);
  }
};

export const quoteCart = async (request: Request, response: Response, next: NextFunction) => {
  try {
    const sharedCartPublicId = text(request.body?.sharedCartPublicId, 36);
    const savedCart = sharedCartPublicId ? await getUsableSavedCart(sharedCartPublicId) : null;
    const cart = savedCart
      ? savedCart.cart
      : request.body as StorefrontCartInput;
    const fullQuote = await quoteStorefrontCart(
      cart,
      undefined,
      savedCart ? { allowMissingCustomerDetails: true, preserveExperienceLines: true,
        ...savedCartManualPricingOptions(savedCart) } : {},
    );
    const quote = savedCart ? await quotePreparedBookingUpgrade(savedCart, fullQuote) : fullQuote;
    const cartSessionId = text(request.body?.cartSessionId, 36);
    const ongoing = !sharedCartPublicId && cartSessionId
      ? await upsertOngoingCart({
          sessionId: cartSessionId,
          publicId: request.body?.ongoingCartPublicId,
          cart,
          customer: request.body?.customer,
          attribution: request.body?.attribution,
          clientContext: request.body?.clientContext,
          cartVersion: request.body?.cartVersion,
          cartVersionProtocol: request.body?.cartVersionProtocol,
          quote,
        })
      : null;
    const clientEvent = optionalRecord(request.body?.clientEvent);
    if (ongoing && clientEvent?.type === 'checkout_cancelled') {
      const cancelledOrder = text(clientEvent.orderPublicId, 36);
      await recordOngoingCartEvent(ongoing, {
        type: 'checkout_cancelled',
        severity: 'warning',
        message: 'Customer returned from Stripe without completing payment.',
        details: cancelledOrder ? { orderPublicId: cancelledOrder } : null,
        dedupeKey: `checkout_cancelled:${cancelledOrder || ongoing.orderId || 'unknown'}`,
      });
    } else if (ongoing && clientEvent?.type === 'payment_error') {
      const clientEventId = text(clientEvent.id, 100);
      const orderPublicId = text(clientEvent.orderPublicId, 36);
      const errorType = text(clientEvent.errorType, 64);
      const code = text(clientEvent.code, 100);
      await recordOngoingCartEvent(ongoing, {
        type: 'payment_error',
        severity: 'error',
        message: text(clientEvent.message, 500) || 'The payment form reported an error.',
        details: {
          ...(orderPublicId ? { orderPublicId } : {}),
          ...(errorType ? { errorType } : {}),
          ...(code ? { code } : {}),
        },
        ...(clientEventId ? { dedupeKey: `client:${clientEventId}` } : {}),
      });
    }
    const journey = ongoing
      ? await ingestClientJourneyEvents(
          ongoing,
          request.body?.journeyEvents,
          request.body?.clientContext,
        )
      : { acceptedEventIds: [] };
    response.json({
      ...serializeQuote(quote),
      ongoingCart: ongoing ? {
        publicId: ongoing.publicId,
        sessionId: ongoing.sessionId,
        status: ongoing.status,
        cartVersion: ongoingCartFingerprint(ongoing.cart),
        recoveryDueAt: ongoing.recoveryDueAt,
      } : null,
      journey,
      journeyReplay: getStorefrontPublicConfig().journeyReplay,
    });
  } catch (error) {
    await recordOngoingCartEventByIdentity(
      { publicId: request.body?.ongoingCartPublicId, sessionId: request.body?.cartSessionId },
      {
        type: 'quote_error',
        severity: 'error',
        message: error instanceof Error ? error.message : 'Unable to calculate the cart total.',
        details: error instanceof HttpError ? { status: error.status } : null,
      },
    );
    next(error);
  }
};

export const createCheckout = async (request: Request, response: Response, next: NextFunction) => {
  try {
    const customer = parseCustomer(request.body?.customer);
    const attribution = optionalRecord(request.body?.attribution);
    const sharedCartPublicId = text(request.body?.sharedCartPublicId, 36);
    const ongoingCartPublicId = sharedCartPublicId ? '' : text(request.body?.ongoingCartPublicId, 36);
    const savedCart = sharedCartPublicId
      ? await getUsableSavedCart(sharedCartPublicId)
      : null;
    const ongoingCart = ongoingCartPublicId
      ? await getUsableOngoingCart(ongoingCartPublicId)
      : null;
    const journey = ongoingCart
      ? await ingestClientJourneyEvents(
          ongoingCart,
          request.body?.journeyEvents,
          request.body?.clientContext,
        )
      : { acceptedEventIds: [] };
    const cart = savedCart
      ? addCustomerToSavedCart(savedCart.cart, customer)
      : request.body?.cart as StorefrontCartInput;
    const fullQuote = await quoteStorefrontCart(cart, undefined, {
      preserveExperienceLines: Boolean(savedCart), checkoutEmail: customer.email,
      ...(savedCart ? savedCartManualPricingOptions(savedCart) : {}),
    });
    const quote = savedCart ? await quotePreparedBookingUpgrade(savedCart, fullQuote) : fullQuote;
    // Reject a stale device before it can cancel another device's valid payment form.
    if (ongoingCart) {
      assertOngoingCartVersion(ongoingCart, request.body?.cartVersion,
        normalizeSavedCartFromQuote(quote), request.body?.cartVersionProtocol);
    }
    const publishableKey = getStorefrontStripePublishableKey();
    const amount = Math.round(quote.total * 100);
    const currency = quote.currency.toLowerCase();
    const confirmation = createConfirmationToken();
    const selectionFingerprint = checkoutSelectionFingerprint(quote, customer);

    const existingOrderId = savedCart?.orderId ?? ongoingCart?.orderId;
    let existingOrder = existingOrderId
      ? await StorefrontOrder.findByPk(existingOrderId)
      : null;
    let replaceExistingOrder = Boolean(existingOrder && existingOrder.metadata?.checkoutSelectionFingerprint !== selectionFingerprint);
    if (existingOrder?.paymentStatus === 'paid') {
      await savedCart?.update({ status: 'paid', paidAt: existingOrder.paidAt || new Date() });
      if (ongoingCart) {
        await markOngoingCartConverted(existingOrder.id, existingOrder.paidAt || new Date());
      }
      throw new HttpError(409, 'This cart has already been paid.');
    }

    if (existingOrder?.stripeCheckoutSessionId && isStorefrontStripeConfigured()) {
      const existingSession = await getStorefrontStripeClient().checkout.sessions.retrieve(
        existingOrder.stripeCheckoutSessionId,
      );
      if (existingSession.status === 'complete' && existingSession.payment_status === 'paid') {
        await existingOrder.update({
          metadata: withConfirmationTokenHash(existingOrder.metadata, confirmation.hash),
        });
        await fulfillPaidOrder(existingOrder.publicId, existingSession);
        response.status(200).json({
          publicId: existingOrder.publicId,
          confirmationToken: confirmation.token,
          paymentComplete: true,
          quote: serializeQuote(quote),
          journey,
        });
        return;
      }
      if (existingSession.status === 'complete') {
        throw new HttpError(409, 'Payment has already been submitted and is being confirmed.');
      }
      if (existingSession.status === 'open') {
        await getStorefrontStripeClient().checkout.sessions.expire(existingSession.id);
        replaceExistingOrder = true;
      }
    }

    let reusablePaymentIntent: Stripe.PaymentIntent | null = null;
    if (existingOrder?.stripePaymentIntentId && isStorefrontStripeConfigured()) {
      const stripe = getStorefrontStripeClient();
      const existingPaymentIntent = await stripe.paymentIntents.retrieve(
        existingOrder.stripePaymentIntentId,
      );
      if (existingPaymentIntent.status === 'succeeded') {
        await existingOrder.update({
          metadata: withConfirmationTokenHash(existingOrder.metadata, confirmation.hash),
        });
        await fulfillPaidOrder(existingOrder.publicId, existingPaymentIntent);
        response.status(200).json({
          publicId: existingOrder.publicId,
          confirmationToken: confirmation.token,
          paymentComplete: true,
          paymentIntentId: existingPaymentIntent.id,
          quote: serializeQuote(quote),
          journey,
        });
        return;
      }
      if (
        existingPaymentIntent.status === 'processing'
        || existingPaymentIntent.status === 'requires_capture'
        || existingPaymentIntent.status === 'requires_action'
      ) {
        throw new HttpError(409, 'Payment has already been submitted and is being confirmed.');
      }

      const action = await protectStorefrontPaymentSelection(stripe, existingPaymentIntent,
        !replaceExistingOrder, amount, currency);
      if (action === 'reuse') reusablePaymentIntent = existingPaymentIntent;
      else replaceExistingOrder = true;
    }

    const order = await sequelize.transaction(async (transaction) => {
      // Match fulfillment's lock order and recheck after waiting for an in-flight webhook.
      const lockedExistingOrder = existingOrder
        ? await StorefrontOrder.findByPk(existingOrder.id, { transaction, lock: transaction.LOCK.UPDATE }) : null;
      if (existingOrder && !lockedExistingOrder) throw new HttpError(409, 'Checkout changed. Please try again.');
      if (lockedExistingOrder?.paymentStatus === 'paid' || lockedExistingOrder?.status === 'confirmed') {
        throw new HttpError(409, 'This cart has already been paid.');
      }
      const lockedSavedCart = savedCart
        ? await getUsableSavedCart(savedCart.publicId, transaction, true)
        : null;
      const lockedOngoingCart = ongoingCart
        ? await getUsableOngoingCart(ongoingCart.publicId, transaction, true)
        : null;
      if (lockedSavedCart && (lockedSavedCart.orderId ?? null) !== (existingOrder?.id ?? null)) {
        throw new HttpError(409, 'Checkout is already being prepared. Please try the link again.');
      }
      if (lockedSavedCart?.metadata?.bookingUpgradeRequestId) {
        const checked = await quotePreparedBookingUpgrade(lockedSavedCart, fullQuote, transaction);
        if (checked.total !== quote.total || checked.priorPaymentCredit !== quote.priorPaymentCredit) {
          throw new HttpError(409, 'The upgrade price changed. Review the payment link again.');
        }
      }
      if (lockedOngoingCart && (lockedOngoingCart.orderId ?? null) !== (existingOrder?.id ?? null)) {
        throw new HttpError(409, 'Checkout is already being prepared. Please try again.');
      }

      if (lockedOngoingCart) {
        assertOngoingCartVersion(lockedOngoingCart, request.body?.cartVersion,
          normalizeSavedCartFromQuote(quote), request.body?.cartVersionProtocol);
      }
      const orderAttribution = recoveryAcquisitionAttribution(attribution, lockedOngoingCart?.attribution, lockedOngoingCart?.metadata) ?? null;
      const orderValues = {
        status: 'pending_payment',
        paymentStatus: 'unpaid',
        orderSource: 'storefront',
        paymentMethod: quote.total === 0 ? 'free' : 'stripe',
        stripeCheckoutSessionId: null,
        stripePaymentIntentId: reusablePaymentIntent?.id || null,
        currency: quote.currency,
        subtotal: quote.subtotal,
        addonTotal: quote.addonTotal,
        discountTotal: quote.discountTotal,
        total: quote.total,
        customerFirstName: customer.firstName,
        customerLastName: customer.lastName,
        customerEmail: customer.email,
        customerPhone: customer.phone,
        customerCountryCode: customer.countryCode,
        discountCode: quote.discountCode,
        attribution: orderAttribution,
        metadata: {
          ...(!lockedSavedCart ? referralMetadata(request.body?.successReferralToken, orderAttribution) : {}),
          ...recoveryOrderAttributionMetadata(lockedOngoingCart?.metadata),
          checkoutSelectionFingerprint: selectionFingerprint,
          promotionId: quote.promotionId,
          promotionIds: quote.discounts.map((discount) => discount.promotionId),
          discountCodes: quote.discountCodes,
          discounts: quote.discounts,
          ...(lockedSavedCart ? { savedCartPublicId: lockedSavedCart.publicId } : {}),
          ...(lockedSavedCart?.metadata?.manualPricing ? { manualPricing: lockedSavedCart.metadata.manualPricing } : {}),
          ...(lockedSavedCart?.metadata?.bookingUpgradeRequestId ? {
            bookingUpgradeRequestId: lockedSavedCart.metadata.bookingUpgradeRequestId,
            bookingUpgrade: quote.bookingUpgrade, priorPaymentCredit: quote.priorPaymentCredit,
            totalBeforeCredit: quote.totalBeforeCredit,
            stripeMode: publishableKey?.startsWith('pk_live_') ? 'live' : 'test',
          } : {}),
          ...(lockedOngoingCart ? { ongoingCartPublicId: lockedOngoingCart.publicId } : {}),
          [CONFIRMATION_TOKEN_HASH_KEY]: confirmation.hash,
        },
      };

      if (replaceExistingOrder && lockedExistingOrder) {
        await lockedExistingOrder.update({ status: 'cancelled', metadata: {
          ...lockedExistingOrder.metadata, replacedByCheckoutSelection: selectionFingerprint,
        } }, { transaction });
      }
      let pendingOrder = replaceExistingOrder ? null : lockedExistingOrder;
      if (pendingOrder) {
        await pendingOrder.update(orderValues, { transaction });
        await StorefrontOrderItem.destroy({ where: { orderId: pendingOrder.id }, transaction });
      } else {
        pendingOrder = await StorefrontOrder.create(
        {
          ...orderValues,
        } as never,
        { transaction },
      );
      }

      await StorefrontOrderItem.bulkCreate(
        quote.items.map((item) => ({
          orderId: pendingOrder!.id,
          productId: item.productId,
          productName: item.productName,
          productSlug: item.productSlug,
          quantity: item.quantity,
          experienceDate: item.experienceDate,
          experienceTime: item.experienceTime,
          unitPrice: item.unitPrice,
          baseTotal: item.baseTotal,
          addonTotal: item.addonTotal,
          total: item.total,
          addons: item.addons,
          options: item.options,
        })) as never[],
        { transaction },
      );

      if (lockedSavedCart) {
        await linkPreparedUpgradeOrder(lockedSavedCart, Number(pendingOrder.id), transaction);
        await lockedSavedCart.update(
          {
            status: 'checkout_started',
            checkoutStartedAt: lockedSavedCart.checkoutStartedAt || new Date(),
            orderId: pendingOrder.id,
            quoteSnapshot: quote,
            currency: quote.currency,
            total: quote.total,
          },
          { transaction },
        );
      }
      if (lockedOngoingCart) {
        await resetOngoingCartCheckoutActivity(lockedOngoingCart, quote, pendingOrder.id, transaction);
      }

      existingOrder = pendingOrder;
      return pendingOrder;
    });

    if (quote.total === 0) {
      await fulfillPaidOrder(order.publicId, null);
      response.status(201).json({
        publicId: order.publicId,
        confirmationToken: confirmation.token,
        paymentComplete: true,
        quote: serializeQuote(quote),
        journey,
      });
      return;
    }

    if (!isStorefrontStripeConfigured()) {
      throw new HttpError(503, 'Online checkout is not configured.');
    }
    if (!publishableKey) {
      throw new HttpError(503, 'The Stripe publishable key is not configured for this environment.');
    }

    const stripe = getStorefrontStripeClient();
    const stripeMetadata = {
      orderPublicId: order.publicId,
      orderId: String(order.id),
      ...(ongoingCart ? { ongoingCartPublicId: ongoingCart.publicId } : {}),
    };
    let paymentIntent: Stripe.PaymentIntent | null = null;
    if (reusablePaymentIntent) paymentIntent = reusablePaymentIntent;

    paymentIntent ??= await stripe.paymentIntents.create({
      amount,
      currency,
      automatic_payment_methods: { enabled: true },
      receipt_email: customer.email,
      description: `Krawl Through Krakow booking ${order.publicId}`,
      metadata: stripeMetadata,
    }, { idempotencyKey: `storefront-checkout-${order.publicId}-${selectionFingerprint}` });
    if (!paymentIntent.client_secret) {
      throw new HttpError(502, 'Stripe did not return a payment client secret.');
    }

    await order.update({
      stripeCheckoutSessionId: null,
      stripePaymentIntentId: paymentIntent.id,
    });
    if (ongoingCart) {
      await recordOngoingCartEvent(ongoingCart, {
        type: 'checkout_started',
        severity: 'info',
        message: 'Customer opened the Stripe payment form.',
        details: { orderPublicId: order.publicId, paymentIntentId: paymentIntent.id },
      });
    }
    response.status(201).json({
      publicId: order.publicId,
      confirmationToken: confirmation.token,
      paymentMode: 'payment_element',
      paymentIntentId: paymentIntent.id,
      clientSecret: paymentIntent.client_secret,
      publishableKey,
      quote: serializeQuote(quote),
      journey,
    });
  } catch (error) {
    await recordOngoingCartEventByIdentity(
      { publicId: request.body?.ongoingCartPublicId },
      {
        type: 'checkout_error',
        severity: 'error',
        message: error instanceof Error ? error.message : 'Unable to start Stripe checkout.',
        details: error instanceof HttpError ? { status: error.status } : null,
      },
    );
    next(error);
  }
};

export const recordConfirmationChoice = async (request: Request, response: Response, next: NextFunction) => {
  try {
    response.set('Cache-Control', 'private, no-store');
    const publicId = request.params.publicId;
    const input = optionalRecord(request.body);
    if (typeof publicId !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(publicId)
      || !input || typeof input.confirmationToken !== 'string' || !input.confirmationToken
      || input.confirmationToken !== text(input.confirmationToken, 255)) {
      throw new HttpError(400, 'Invalid confirmation choice.');
    }
    await sequelize.transaction(async transaction => {
      const order = await StorefrontOrder.findOne({
        where: { publicId, orderSource: 'storefront' },
        attributes: ['id', 'status', 'paymentStatus', 'orderSource', 'paymentMethod', 'stripePaymentIntentId',
          'total', 'currency', 'metadata', 'customerEmail', 'customerEmailSentAt'],
        transaction, lock: transaction.LOCK.UPDATE,
      });
      if (!order) throw new HttpError(403, 'This order confirmation is not available in this browser.');
      requireConfirmationToken(order, input.confirmationToken);
      await saveConfirmationChoice(order, input, transaction);
    });
    response.json({ ok: true });
  } catch (error) {
    // Keep SQL, order details and request credentials out of error reports.
    next(error instanceof HttpError && error.status < 500
      ? error : new HttpError(503, 'Unable to save the optional confirmation choice.'));
  }
};

export const recordSuccessReferral = async (request: Request, response: Response, next: NextFunction) => {
  try {
    response.set('Cache-Control', 'private, no-store');
    const input = optionalRecord(request.body);
    if (input?.action === 'withdraw') {
      await withdrawSuccessReferral(sequelize, input.token);
      response.json({ ok: true });
      return;
    }
    const publicId = text(input?.publicId, 36);
    if (!input || input.measurement !== true || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(publicId)) {
      throw new HttpError(400, 'Invalid activity recommendation.');
    }
    const order = await StorefrontOrder.findOne({
      where: { publicId, status: 'confirmed', paymentStatus: 'paid', orderSource: 'storefront' },
      attributes: ['id', 'metadata'],
      include: [{ model: StorefrontOrderItem, as: 'items', attributes: ['quantity', 'productId'] }],
    });
    if (!order) throw new HttpError(403, 'This order confirmation is not available in this browser.');
    requireConfirmationToken(order, input.confirmationToken);
    await observeSuccessReferral(sequelize, order, await readPublicProductGroups(), input);
    response.json({ ok: true });
  } catch (error) {
    next(error);
  }
};

export const confirmCheckout = async (request: Request, response: Response, next: NextFunction) => {
  try {
    response.set('Cache-Control', 'private, no-store');
    const publicId = text(request.params.publicId, 100);
    const requestedPaymentIntentId = text(request.body?.paymentIntentId, 255);
    const sessionId = text(request.body?.sessionId, 255);
    const order = await StorefrontOrder.findOne({ where: { publicId } });
    if (!order) throw new HttpError(404, 'Storefront order not found.');
    requireConfirmationToken(order, request.body?.confirmationToken);

    const ingestJourney = async () => {
      const ongoing = await StorefrontOngoingCart.findOne({ where: { orderId: order.id } });
      return ongoing
        ? ingestClientJourneyEvents(
            ongoing,
            request.body?.journeyEvents,
            request.body?.clientContext,
          )
        : { acceptedEventIds: [] };
    };

    if (order.paymentStatus === 'paid') {
      if (
        (requestedPaymentIntentId && requestedPaymentIntentId !== order.stripePaymentIntentId)
        || (sessionId && sessionId !== order.stripeCheckoutSessionId)
      ) {
        throw new HttpError(400, 'Invalid checkout confirmation.');
      }
      const journey = requestedPaymentIntentId || sessionId
        ? await ingestJourney()
        : { acceptedEventIds: [] };
      // The webhook may have committed the booking before its email attempt completed.
      // Re-entering fulfillment is idempotent and resumes only unsent messages.
      await fulfillPaidOrder(publicId, null);
      const hydrated = await StorefrontOrder.findOne({
        where: { publicId },
        include: [{ model: StorefrontOrderItem, as: 'items' }],
      });
      response.json({ ...await serializeConfirmation(hydrated!), journey });
      return;
    }

    let paymentComplete = false;
    let journey = { acceptedEventIds: [] as string[] };
    if (requestedPaymentIntentId) {
      if (requestedPaymentIntentId !== order.stripePaymentIntentId) {
        throw new HttpError(400, 'Invalid payment intent.');
      }
      const paymentIntent = await getStorefrontStripeClient().paymentIntents.retrieve(
        requestedPaymentIntentId,
      );
      if (paymentIntent.metadata?.orderPublicId !== publicId) {
        throw new HttpError(400, 'Invalid payment intent.');
      }
      journey = await ingestJourney();
      paymentComplete = paymentIntent.status === 'succeeded';
      if (paymentComplete) await fulfillPaidOrder(publicId, paymentIntent);
      if (
        !paymentComplete
        && (paymentIntent.status === 'requires_payment_method' || paymentIntent.status === 'canceled')
      ) {
        throw new HttpError(409, 'Payment was not completed. Return to your cart and try again.');
      }
    } else {
      if (!sessionId || sessionId !== order.stripeCheckoutSessionId) {
        throw new HttpError(400, 'Invalid checkout confirmation.');
      }
      const session = await getStorefrontStripeClient().checkout.sessions.retrieve(sessionId);
      if (session.metadata?.orderPublicId !== publicId) {
        throw new HttpError(400, 'Invalid checkout session.');
      }
      journey = await ingestJourney();
      paymentComplete = session.payment_status === 'paid';
      if (paymentComplete) await fulfillPaidOrder(publicId, session);
    }

    const hydrated = await StorefrontOrder.findOne({
      where: { publicId },
      include: [{ model: StorefrontOrderItem, as: 'items' }],
    });
    response.status(paymentComplete ? 200 : 202).json({
      ...await (paymentComplete ? serializeConfirmation(hydrated!) : serializeOrder(hydrated!)),
      journey,
    });
  } catch (error) {
    next(error);
  }
};

export const getOrder = async (request: Request, response: Response, next: NextFunction) => {
  try {
    const order = await StorefrontOrder.findOne({
      where: { publicId: text(request.params.publicId, 100) },
      include: [{ model: StorefrontOrderItem, as: 'items' }],
    });
    if (!order) throw new HttpError(404, 'Storefront order not found.');
    requireConfirmationToken(order, request.get('x-ktk-confirmation-token'));
    response.json(await serializeOrder(order));
  } catch (error) {
    next(error);
  }
};
