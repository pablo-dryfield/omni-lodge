import { randomUUID } from 'node:crypto';
import { Op, QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../config/database.js';
import StorefrontOngoingCart from '../models/StorefrontOngoingCart.js';
import StorefrontPromotion from '../models/StorefrontPromotion.js';
import HttpError from '../errors/HttpError.js';
import { CART_FOLLOWUP_KEY, CART_FOLLOWUP_BATCH_KEY, DEFAULT_CART_FOLLOWUP, cartFollowupRules, parseCartFollowupConfig, type CartFollowupConfig } from '../config/storefrontCartFollowupConfig.js';
import { assertOutboundEmailAllowed, isOutboundEmailDisabled } from '../config/outboundEmailPolicy.js';
import { getConfigValue, getConfigValueActor, refreshConfigCacheKeys } from './configService.js';
import { contactKey, normalizeAddress, seal, unseal } from './messageCenter/policy.js';
import { assertMessageAccess, requestForActor } from './messageCenter/access.js';
import { firstCartStart, followupEligibility, followupCode, followupHash, experienceKey, selectCartFollowupRule } from './storefrontCartFollowupPolicy.js';
import { findPaidCartMatch } from './storefrontCartBookingMatchService.js';
import { assertCartPaymentsEditable } from './storefrontCartPaymentGuardService.js';
import { quoteStorefrontCart, type StorefrontQuote } from './storefrontCommerceService.js';
import { ongoingCartFingerprint, parseStorefrontUuid } from './storefrontOngoingCartService.js';
import { evaluateRecoveryOffer, type RecoveryOffer } from './storefrontRecoveryOfferService.js';
import { buildStorefrontCartRecoveryEmail, deliverStorefrontCartRecoveryEmail, loadStorefrontCartRecoveryProducts, type StorefrontCartRecoveryProduct } from './storefrontCartRecoveryEmailService.js';
import { isPersonalRecoveryPromotion, promotionDiscountAmount, promotionRules } from './storefrontPromotionRules.js';
import logger from '../utils/logger.js';
import { RECOVERY_TRACKING_KEYS } from '../config/storefrontRecoveryTrackingConfig.js';
import { recoveryEmailTracking, recoveryCampaignMetadata } from './storefrontRecoveryAttribution.js';

const query = <T extends object = Record<string, unknown>>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction) =>
  sequelize.query<T>(`/* cart_followup */ ${sql}`, { type: QueryTypes.SELECT, replacements, transaction });
type Delivery = { id: string; cart_id: string; status: string; preview_version: string | null; promotion_id: number | null };
type Prepared = { quote: StorefrontQuote; offer: RecoveryOffer; email: ReturnType<typeof buildStorefrontCartRecoveryEmail>; previewVersion: string; dueAt: string; due: boolean; productDetails: Array<[number, StorefrontCartRecoveryProduct]>; tracking: ReturnType<typeof recoveryEmailTracking>; generated: boolean };

export const loadCartFollowupConfig = async () => {
  await refreshConfigCacheKeys([CART_FOLLOWUP_KEY, CART_FOLLOWUP_BATCH_KEY, 'STOREFRONT_ABANDONED_CART_EMAIL_ENABLED', 'STOREFRONT_RECOVERY_EMAIL_SHOW_MEETING_POINT', ...RECOVERY_TRACKING_KEYS]);
  return parseCartFollowupConfig(getConfigValue(CART_FOLLOWUP_KEY) ?? DEFAULT_CART_FOLLOWUP);
};

const assertNotOptedOut = async (email: string, transaction?: Transaction) => {
  const address = normalizeAddress('email', email);
  if (!address) throw new HttpError(409, 'This cart has no valid email address.');
  const blocked = await query(`SELECT 1 FROM message_center_contact_preferences
    WHERE channel='email' AND contact_key=:key AND opted_out_at IS NOT NULL
      AND (opted_in_at IS NULL OR opted_out_at >= opted_in_at) LIMIT 1`, { key: contactKey('email', address) }, transaction);
  if (blocked.length) throw new HttpError(409, 'This customer has opted out of email.');
};

const mergedIds = (cart: StorefrontOngoingCart) => [Number(cart.id),
  ...(Array.isArray(cart.metadata?.mergedCartIds) ? cart.metadata.mergedCartIds.map(Number).filter(n => Number.isSafeInteger(n) && n > 0) : []),
];

const assertNoPriorDelivery = async (cart: StorefrontOngoingCart, transaction?: Transaction) => {
  const prior = await query<Delivery>(`SELECT id,cart_id,status,preview_version,promotion_id FROM storefront_cart_followup_deliveries
    WHERE cart_id IN (:ids) AND status <> 'failed' LIMIT 1`, { ids: mergedIds(cart) }, transaction);
  if (prior.length) throw new HttpError(409, `A follow-up for this cart is already ${prior[0].status}. It will not be sent again automatically.`);
};

const candidateCode = async (pattern: string, name: string, transaction?: Transaction) => {
  for (let attempt = 0; attempt < 8; attempt++) {
    const code = followupCode(pattern, name, attempt ? randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase() : '');
    if (!await StorefrontPromotion.findOne({ where: { code }, transaction })) return code;
  }
  throw new HttpError(409, 'Could not allocate a unique personal coupon code. Try again.');
};

const prepare = async (cart: StorefrontOngoingCart, config: CartFollowupConfig, now: Date, transaction?: Transaction, code?: string): Promise<Prepared> => {
  const baseline = await quoteStorefrontCart(cart.cart, transaction, { currencyCode: cart.currency });
  const timing = followupEligibility(cart, config, now, baseline.items);
  // Default promotion covers the entire booking including extras, using exactly
  // the same price calculation as live checkout. An explicit cart coupon wins.
  let offer: RecoveryOffer;
  let quote: StorefrontQuote;
  const override = cart.metadata?.recoveryOfferOverride as { mode?: string } | undefined;
  const generated = override?.mode !== 'coupon' && config.discount.source !== 'existing';
  if (override?.mode === 'coupon') {
    const evaluation = await evaluateRecoveryOffer(cart);
    if (evaluation.error || !evaluation.offer) throw new HttpError(409, evaluation.error ?? 'The manual coupon does not improve the cart total.');
    offer = { ...evaluation.offer, applyAutomatically: config.discount.applyAutomatically }; quote = evaluation.quote;
  } else if (config.discount.source === 'existing') {
    const promotion = await StorefrontPromotion.findByPk(config.discount.promotionId!, { transaction });
    if (!promotion || !promotion.isActive || isPersonalRecoveryPromotion(promotion.metadata)) throw new HttpError(409, 'Choose an active reusable discount code.');
    const discounted = await quoteStorefrontCart({ ...cart.cart, discountCode: promotion.code, discountCodes: [promotion.code] }, transaction, { currencyCode: cart.currency });
    const discount = discounted.discounts.find(row => Number(row.promotionId) === Number(promotion.id));
    if (!discount || discounted.total >= baseline.total) throw new HttpError(409, 'The cart already has an equal or better discount.');
    quote = discounted;
    const expiry = Math.min(timing.expiresAt.getTime(), promotion.validTo ? new Date(promotion.validTo).getTime() : Infinity);
    offer = { promotionId: Number(promotion.id), code: promotion.code, name: promotion.name, amount: Number(discount.amount),
      originalTotal: discounted.total + Number(discount.amount), total: discounted.total, currency: discounted.currency,
      source: 'rule', ruleId: config.id ?? 'primary', ruleName: config.name ?? 'Recovery follow-up',
      applyAutomatically: config.discount.applyAutomatically, validTo: new Date(expiry).toISOString(), cartFingerprint: ongoingCartFingerprint(cart.cart) };
  } else {
    const calculation = promotionRules(config.discount as unknown as Record<string, unknown>);
    const amount = promotionDiscountAmount(config.discount.type, config.discount.value, baseline.items, calculation);
    const originalTotal = Math.round((baseline.subtotal + baseline.addonTotal) * 100) / 100;
    const total = Math.round((originalTotal - amount) * 100) / 100;
    if (amount <= 0 || total >= baseline.total) throw new HttpError(409, 'The cart already has an equal or better discount.');
    const personalCode = code ?? await candidateCode(config.discount.codePattern, cart.customer.fullName, transaction);
    offer = {
      promotionId: 0, code: personalCode, name: 'Your personal recovery offer', amount, originalTotal, total,
      currency: baseline.currency, source: 'rule', ruleId: config.id ?? 'personal-followup', ruleName: config.name ?? 'Personal recovery follow-up',
      applyAutomatically: config.discount.applyAutomatically, validTo: timing.expiresAt.toISOString(), cartFingerprint: ongoingCartFingerprint(cart.cart),
    };
    quote = { ...baseline, discountTotal: amount, total, discountCode: personalCode, discountCodes: [personalCode], promotionId: null,
      discounts: [{ promotionId: 0, code: personalCode, name: offer.name, amount, productIds: [...new Set(baseline.items.map(item => item.productId))], ...calculation, type: config.discount.type, value: config.discount.value }] };
  }
  const products = await loadStorefrontCartRecoveryProducts(cart);
  const productDetails = [...products.entries()].sort(([a], [b]) => a - b);
  const tracking = recoveryEmailTracking('followup');
  const previewVersion = followupHash({ config, tracking, cart: cart.cart, customer: cart.customer, quote, productDetails,
    offer: { ...offer, validTo: config.discount.expiry === 'hours_after_send' ? null : offer.validTo },
    showMeetingPoint: getConfigValue('STOREFRONT_RECOVERY_EMAIL_SHOW_MEETING_POINT') === true,
  });
  const email = buildStorefrontCartRecoveryEmail({ ...cart, publicId: cart.publicId,
    recoveryToken: `${cart.recoveryToken ?? 'preview'}.${previewVersion}`, customer: cart.customer, quoteSnapshot: quote,
  }, products, offer, config);
  return { quote, offer, email, previewVersion, dueAt: timing.dueAt.toISOString(), due: timing.due, productDetails, tracking, generated };
};

export const previewCartFollowup = async (publicId: string, draft?: unknown) => {
  const saved = await loadCartFollowupConfig();
  const settings = draft === undefined ? saved : parseCartFollowupConfig(draft);
  const cart = await StorefrontOngoingCart.findOne({ where: { publicId: parseStorefrontUuid(publicId, 'Cart ID') } });
  if (!cart) throw new HttpError(404, 'Cart not found.');
  await assertNoPriorDelivery(cart);
  const config = draft === undefined ? selectCartFollowupRule(cart, settings, new Date(), true) : settings;
  await assertNotOptedOut(cart.customer.email);
  if (await findPaidCartMatch(cart)) throw new HttpError(409, 'This customer already has a matching paid booking.');
  const prepared = await prepare(cart, config, new Date());
  return { ...prepared.email, previewVersion: prepared.previewVersion, code: prepared.offer.code, discount: prepared.offer.amount,
    total: prepared.offer.total, currency: prepared.offer.currency, expiresAt: prepared.offer.validTo,
    dueAt: prepared.dueAt, due: prepared.due, enabled: config.enabled,
    deliveryAvailable: draft === undefined && !isOutboundEmailDisabled(), to: cart.customer.email };
};

const assertSendingEnabled = async (config: CartFollowupConfig) => {
  assertOutboundEmailAllowed();
  if (process.env.DISABLE_OUTBOUND_MESSAGES === 'true') throw new HttpError(503, 'Outbound messages are disabled in this environment.');
  if (!config.enabled || getConfigValue('STOREFRONT_ABANDONED_CART_EMAIL_ENABLED') !== true) throw new HttpError(409, 'Cart recovery or its personal follow-up is disabled.');
  const actorId = getConfigValueActor(CART_FOLLOWUP_KEY);
  if (!actorId) throw new HttpError(409, 'An administrator must save the follow-up configuration before sending.');
  await assertMessageAccess(await requestForActor(actorId), 'create');
};

export const sendCartFollowup = async (publicId: string, reviewed?: { version: string; code: string }) => {
  const settings = await loadCartFollowupConfig();
  assertOutboundEmailAllowed();
  const now = new Date();
  let claimed: { cart: StorefrontOngoingCart; config: CartFollowupConfig; deliveryId: string; prepared: Prepared; generated: boolean; previousStatus: string; customerHash: string };
  // Cart lock + unique delivery row guard every worker, manual send and retry.
  // No provider call takes place in this transaction.
  claimed = await sequelize.transaction(async transaction => {
    const cart = await StorefrontOngoingCart.findOne({ where: { publicId: parseStorefrontUuid(publicId, 'Cart ID') }, transaction, lock: transaction.LOCK.UPDATE });
    if (!cart) throw new HttpError(404, 'Cart not found.');
    await assertNoPriorDelivery(cart, transaction);
    const config = selectCartFollowupRule(cart, settings, now);
    await assertSendingEnabled(config);
    await assertNotOptedOut(cart.customer.email, transaction);
    if (await findPaidCartMatch(cart, transaction)) throw new HttpError(409, 'This customer already has a matching paid booking.');
    await assertCartPaymentsEditable([cart], transaction);
    const prepared = await prepare(cart, config, now, transaction, reviewed?.code);
    if (!prepared.due) throw new HttpError(409, 'This follow-up is not due yet.');
    if (reviewed && reviewed.version !== prepared.previewVersion) throw new HttpError(409, 'The cart, price or configuration changed. Review a new preview.');
    const generated = prepared.generated;
    const deliveryId = randomUUID();
    const old = await query<Delivery>('SELECT id,cart_id,status,promotion_id FROM storefront_cart_followup_deliveries WHERE cart_id=:cartId', { cartId: cart.id }, transaction);
    if (old[0]?.promotion_id) await StorefrontPromotion.update({ isActive: false }, { where: { id: old[0].promotion_id, 'metadata.cartFollowup.cartPublicId': cart.publicId }, transaction });
    if (generated) {
      const metadata = { ...promotionRules(config.discount as unknown as Record<string, unknown>), minGuests: config.minGuests, productIds: [...new Set(prepared.quote.items.map(item => item.productId))],
        cartFollowup: { cartPublicId: cart.publicId, deliveryId, recipientHash: followupHash(cart.customer.email.trim().toLowerCase()),
          experiences: prepared.quote.items.map(experienceKey), expiresAt: prepared.offer.validTo } };
      const inserted = await query<{ id: number }>(`INSERT INTO storefront_promotions
        (code,name,type,value,currency,min_subtotal,max_redemptions,redemption_count,valid_from,valid_to,is_active,metadata,created_at,updated_at)
        VALUES (:code,:name,:type,:value,:currency,0,1,0,:now,:expires,true,CAST(:metadata AS jsonb),:now,:now)
        ON CONFLICT (code) DO NOTHING RETURNING id`, { code: prepared.offer.code, name: prepared.offer.name, type: config.discount.type,
        value: config.discount.value, currency: prepared.offer.currency, now, expires: prepared.offer.validTo, metadata: JSON.stringify(metadata) }, transaction);
      if (!inserted[0]) throw new HttpError(409, 'That personal code was just allocated to another cart. Refresh the preview.');
      prepared.offer.promotionId = Number(inserted[0].id);
      const actual = await quoteStorefrontCart({ ...cart.cart, discountCode: prepared.offer.code, discountCodes: [prepared.offer.code] }, transaction, { currencyCode: cart.currency });
      if (actual.total !== prepared.quote.total) throw new HttpError(409, 'The discounted price changed. Review a new preview.');
      prepared.quote = actual;
    }
    if (!cart.recoveryToken) await cart.update({ recoveryToken: randomUUID() }, { transaction });
    // Keep the preview version stable; only the real coupon ID is substituted.
    prepared.email = buildStorefrontCartRecoveryEmail({ publicId: cart.publicId,
      recoveryToken: `${cart.recoveryToken}.${prepared.previewVersion}`, customer: cart.customer, quoteSnapshot: prepared.quote,
    }, new Map(prepared.productDetails), prepared.offer, config);
    await query(`INSERT INTO storefront_cart_followup_deliveries
      (id,cart_id,status,due_at,config_hash,preview_version,promotion_id,payload_encrypted)
      VALUES (:id,:cartId,'sending',:dueAt,:hash,:version,:promotion,:payload)
      ON CONFLICT (cart_id) DO UPDATE SET id=EXCLUDED.id,status='sending',due_at=EXCLUDED.due_at,
        config_hash=EXCLUDED.config_hash,preview_version=EXCLUDED.preview_version,promotion_id=EXCLUDED.promotion_id,
        payload_encrypted=EXCLUDED.payload_encrypted,error=NULL,updated_at=now() RETURNING id`,
      { id: deliveryId, cartId: cart.id, dueAt: prepared.dueAt, hash: followupHash(config), version: prepared.previewVersion,
        promotion: prepared.offer.promotionId, payload: seal({ to: cart.customer.email, config, ...prepared }) }, transaction);
    const previousStatus = cart.status;
    await cart.update({ status: 'sending_recovery' }, { transaction });
    return { cart, config, deliveryId, prepared, generated, previousStatus, customerHash: followupHash(cart.customer) };
  });
  const { cart, config, deliveryId, prepared, generated, previousStatus } = claimed;
  let providerStarted = false;
  try {
    const latestConfig = await loadCartFollowupConfig();
    await assertSendingEnabled(config);
    if (followupHash(latestConfig) !== followupHash(settings)
      || followupHash(recoveryEmailTracking('followup')) !== followupHash(prepared.tracking)) throw new HttpError(409, 'Follow-up settings changed before delivery.');
    await cart.reload();
    if (cart.status !== 'sending_recovery' || ongoingCartFingerprint(cart.cart) !== prepared.offer.cartFingerprint
      || followupHash(cart.customer) !== claimed.customerHash) throw new HttpError(409, 'This cart or its customer changed before delivery.');
    if (firstCartStart(cart.quoteSnapshot.items, config.timeZone).getTime() <= Date.now()) throw new HttpError(409, 'The experience has already started.');
    if (prepared.offer.validTo && Date.parse(prepared.offer.validTo) <= Date.now()) throw new HttpError(409, 'The offer has expired.');
    if (!generated) {
      const currentQuote = await quoteStorefrontCart({ ...cart.cart, discountCode: prepared.offer.code, discountCodes: [prepared.offer.code] }, undefined, { currencyCode: cart.currency });
      if (currentQuote.total !== prepared.quote.total || !currentQuote.discounts.some(discount => Number(discount.promotionId) === prepared.offer.promotionId)) throw new HttpError(409, 'The selected coupon or discounted price changed before delivery.');
    }
    await assertNotOptedOut(cart.customer.email);
    if (await findPaidCartMatch(cart)) throw new HttpError(409, 'A matching booking has been paid.');
    // Publish the link binding before calling Gmail: even an accepted message
    // whose acknowledgement is lost has a working, traceable recovery offer.
    await cart.update({ metadata: { ...cart.metadata, recoveryAutomationClosedAt: new Date().toISOString(),
      ...recoveryCampaignMetadata(cart.metadata, prepared.email.recoveryUrl, 'followup'),
      recoveryOfferSent: { ...prepared.offer, previewVersion: prepared.previewVersion } } });
    providerStarted = true;
    const result = await deliverStorefrontCartRecoveryEmail(cart, prepared);
    const sentAt = new Date();
    await sequelize.transaction(async transaction => {
      const current = await StorefrontOngoingCart.findByPk(cart.id, { transaction, lock: transaction.LOCK.UPDATE });
      if (!current) throw new Error('Follow-up cart was removed.');
      const events = Array.isArray(current.metadata?.events) ? current.metadata.events : [];
      await current.update({ ...(current.status === 'sending_recovery' ? { status: 'recovery_sent' } : {}),
        lastRecoverySentAt: sentAt, recoveryCount: Number(current.recoveryCount || 0) + 1,
        recoveryMessageId: result.messageId, recoveryError: null,
        metadata: { ...current.metadata, recoveryCount: Number(current.recoveryCount || 0) + 1, events: [...events, { id: randomUUID(), occurredAt: sentAt.toISOString(),
          type: 'recovery_email_sent', severity: 'info', message: `Personal recovery follow-up sent with code ${prepared.offer.code}.`,
          details: { followupDeliveryId: deliveryId, offer: prepared.offer, previewVersion: prepared.previewVersion } }].slice(-100) },
      }, { transaction });
      await query(`UPDATE storefront_cart_followup_deliveries SET status='sent',sent_at=:sentAt,
        provider_message_id=:messageId,updated_at=now() WHERE id=:id RETURNING id`, { id: deliveryId, sentAt, messageId: result.messageId }, transaction);
    });
    return { id: deliveryId, status: 'sent' };
  } catch (error) {
    const message = (error instanceof Error ? error.message : 'Follow-up failed.').slice(0, 2000);
    // A provider timeout is NOT evidence that no email was delivered.
    await query(`UPDATE storefront_cart_followup_deliveries SET status=:status,error=:error,updated_at=now()
      WHERE id=:id AND status='sending' RETURNING id`, { id: deliveryId, status: providerStarted ? 'unknown' : 'failed', error: message });
    if (!providerStarted && generated) await StorefrontPromotion.update({ isActive: false }, { where: { id: prepared.offer.promotionId } });
    await StorefrontOngoingCart.update({ status: previousStatus, recoveryError: message }, { where: { id: cart.id, status: 'sending_recovery' } });
    throw error;
  }
};

let cursor = 0;
export const runCartFollowups = async (): Promise<number> => {
  if (isOutboundEmailDisabled() || process.env.DISABLE_BACKGROUND_JOBS === 'true' || process.env.DISABLE_OUTBOUND_MESSAGES === 'true') return 0;
  const config = await loadCartFollowupConfig();
  // Recover crashed claims as uncertain. Never re-send them; release their cart
  // editing lock so a customer can still complete payment.
  await sequelize.transaction(async transaction => {
    const stale = await query<Delivery>(`UPDATE storefront_cart_followup_deliveries SET status='unknown',
      error='Delivery interrupted; check Gmail before any manual action. Automatic retry blocked.',updated_at=now()
      WHERE status='sending' AND updated_at < now() - interval '30 minutes' RETURNING id,cart_id`, {}, transaction);
    if (stale.length) await StorefrontOngoingCart.update({ status: 'recovery_sent' }, { where: { id: { [Op.in]: stale.map(row => row.cart_id) }, status: 'sending_recovery' }, transaction });
  });
  const rules = cartFollowupRules(config).filter(rule => rule.enabled && rule.startsAt);
  if (!rules.length || getConfigValue('STOREFRONT_ABANDONED_CART_EMAIL_ENABLED') !== true) return 0;
  await assertSendingEnabled(rules[0]);
  const limit = Math.max(1, Math.min(100, Math.floor(Number(getConfigValue(CART_FOLLOWUP_BATCH_KEY)) || 25)));
  const carts = await StorefrontOngoingCart.findAll({ where: {
    id: { [Op.gt]: cursor }, status: { [Op.in]: ['active', 'checkout_started', 'recovery_sent'] },
    [Op.or]: rules.map(rule => rule.cartPublicIds.length ? { publicId: { [Op.in]: rule.cartPublicIds } } : { firstRecoverySentAt: { [Op.gte]: new Date(rule.startsAt!) } }),
  }, order: [['id', 'ASC']], limit });
  let sent = 0;
  for (const cart of carts) {
    cursor = Number(cart.id);
    try { const rule = selectCartFollowupRule(cart, config, new Date()); if (!followupEligibility(cart, rule, new Date()).due) continue; await sendCartFollowup(cart.publicId); sent++; }
    catch (error) { if (!(error instanceof HttpError && [400, 409].includes(error.status))) logger.error(`[cart-followup] Cart ${cart.publicId}: ${error instanceof Error ? error.message.slice(0, 1000) : 'Unexpected failure'}`); }
  }
  if (carts.length < limit) cursor = 0;
  return sent;
};

export const cartFollowupHistory = async (page: number) => {
  const limit = 25; const offset = (page - 1) * limit;
  const [count] = await query<{ count: string }>('SELECT count(*) FROM storefront_cart_followup_deliveries');
  const deliveries = await query(`SELECT d.id,c.public_id AS "cartPublicId",d.status,d.due_at AS "dueAt",d.sent_at AS "sentAt",
    d.created_at AS "createdAt",d.error,p.code,d.provider_message_id AS "messageId"
    FROM storefront_cart_followup_deliveries d JOIN storefront_ongoing_carts c ON c.id=d.cart_id
    LEFT JOIN storefront_promotions p ON p.id=d.promotion_id ORDER BY d.created_at DESC,d.id DESC LIMIT :limit OFFSET :offset`, { limit, offset });
  return { deliveries, total: Number(count?.count ?? 0), page, pageSize: limit };
};

export const cartFollowupSentPreview = async (id: string) => {
  const [delivery] = await query<{ payload_encrypted: string | null }>('SELECT payload_encrypted FROM storefront_cart_followup_deliveries WHERE id=:id', { id: parseStorefrontUuid(id, 'Delivery ID') });
  if (!delivery?.payload_encrypted) throw new HttpError(404, 'The saved delivery preview was not found.');
  const saved = unseal<{ email: Prepared['email']; to: string }>(delivery.payload_encrypted);
  return { ...saved.email, to: saved.to };
};
