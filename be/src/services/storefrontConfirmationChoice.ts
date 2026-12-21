import { createHash } from 'node:crypto';
import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import type StorefrontOrder from '../models/StorefrontOrder.js';
import { contactKey, normalizeAddress } from './messageCenter/policy.js';

const VERSION = 'ktk-confirmation-picks-v1';
const LIFETIME_MS = 30 * 60 * 1000;
const UUID_V4 = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const digest = (text: string) => createHash('sha256').update(text).digest('hex');
const unavailable = () => new HttpError(409, 'This confirmation choice is no longer available.');
const invalid = () => new HttpError(400, 'Invalid confirmation choice.');

// Checkout can reuse an order and payment intent but issues a new confirmation
// token. Bind to that generation without persisting another bearer credential.
function attemptHash(order: StorefrontOrder): string | null {
  const generation = order.metadata?.confirmationTokenHash;
  const total = Number(order.total);
  if (order.orderSource !== 'storefront' || order.paymentMethod !== 'stripe'
    || !order.stripePaymentIntentId || !Number.isFinite(total) || total <= 0
    || order.metadata?.savedCartPublicId || order.metadata?.sharedCartPublicId
    || typeof generation !== 'string' || !/^[a-f0-9]{64}$/.test(generation)) return null;
  return digest(JSON.stringify([order.stripePaymentIntentId, generation, total, order.currency]));
}

// An anonymous checkout may have no ongoing cart. When present it must still
// belong to this order and must not have been reopened through a recovery URL.
async function directCheckout(order: StorefrontOrder, transaction: Transaction): Promise<boolean> {
  const cart = order.metadata?.ongoingCartPublicId;
  if (cart === undefined) return true;
  if (typeof cart !== 'string' || !UUID_V4.test(cart)) return false;
  const rows = await sequelize.query(`
    SELECT 1 FROM storefront_ongoing_carts
    WHERE public_id = $cart AND order_id = $orderId AND status IN ('checkout_started', 'converted')
      AND opened_at IS NULL AND recovery_opened_at IS NULL AND recovered_at IS NULL
  `, { type: QueryTypes.SELECT, bind: { cart, orderId: order.id }, transaction });
  return rows.length === 1;
}

// Caller holds the same order lock as delivery and has authenticated this
// checkout's confirmation token. Neither path writes a contact subscription.
export async function saveConfirmationChoice(
  order: StorefrontOrder, input: Record<string, unknown>, transaction: Transaction,
): Promise<void> {
  const withdraw = input.action === 'withdraw';
  const fields = ['confirmationToken', 'action', 'choiceId', ...(withdraw ? [] : ['version', 'source', 'decidedAt'])];
  if ((!withdraw && input.action !== 'request') || Object.keys(input).some(key => !fields.includes(key))
    || typeof input.choiceId !== 'string' || !UUID_V4.test(input.choiceId)) throw invalid();
  const now = Date.now();
  const decidedAt = input.decidedAt;
  if (!withdraw && (input.version !== VERSION || (input.source !== 'all-with-email' && input.source !== 'custom-email')
    || typeof decidedAt !== 'number' || !Number.isSafeInteger(decidedAt)
    || decidedAt > now || now - decidedAt > LIFETIME_MS)) throw invalid();

  const pending = order.status === 'pending_payment' && order.paymentStatus === 'unpaid';
  const settled = order.status === 'confirmed' && order.paymentStatus === 'paid';
  const attempt = attemptHash(order);
  const address = normalizeAddress('email', order.customerEmail);
  if (!attempt || !address || order.customerEmailSentAt || (!pending && !(withdraw && settled))
    || (!withdraw && !(await directCheckout(order, transaction)))) throw unavailable();

  const identity = { orderId: order.id, choice: digest(input.choiceId.toLowerCase()) };
  const evidence = {
    ...identity, attempt, recipient: contactKey('email', address),
    version: withdraw ? null : VERSION, source: withdraw ? null : input.source,
    decided: withdraw ? null : new Date(Number(decidedAt)),
  };
  // Both choice and order are unique. A revoke arriving before its grant writes
  // a tombstone; a later request cannot replace it, even with another UUID.
  await sequelize.query(`
    INSERT INTO storefront_confirmation_choices
      (choice_hash, order_id, attempt_hash, recipient_key, version, source, decided_at, withdrawn_at)
    VALUES ($choice, $orderId, $attempt, $recipient, $version, $source, $decided,
      CASE WHEN $withdraw THEN clock_timestamp() END)
    ON CONFLICT DO NOTHING
  `, { bind: { ...evidence, withdraw }, transaction });
  const rows = withdraw
    ? await sequelize.query(`
        UPDATE storefront_confirmation_choices SET withdrawn_at = COALESCE(withdrawn_at, clock_timestamp())
        WHERE order_id = $orderId AND choice_hash = $choice
        RETURNING 1
      `, { type: QueryTypes.SELECT, bind: identity, transaction })
    : await sequelize.query(`
        SELECT 1 FROM storefront_confirmation_choices
        WHERE order_id = $orderId AND choice_hash = $choice AND attempt_hash = $attempt
          AND recipient_key = $recipient AND withdrawn_at IS NULL
          AND version = $version AND source = $source AND decided_at = $decided
      `, { type: QueryTypes.SELECT, bind: evidence, transaction });
  if (rows.length !== 1) throw unavailable();
}

// Run in the delivery savepoint with the order still locked. A local withdrawal
// also vetoes a standing opt-in for this order. A contact opt-out always wins.
export async function confirmationActivitiesAllowed(order: StorefrontOrder, transaction: Transaction): Promise<boolean> {
  const address = normalizeAddress('email', order.customerEmail);
  if (!order.id || !address) return false;
  const attempt = attemptHash(order);
  const rows = await sequelize.query<{ subscribed: boolean; requested: boolean }>(`
    WITH preference AS (
      SELECT opted_in_at, opted_out_at FROM message_center_contact_preferences
      WHERE channel = 'email' AND contact_key = $key
    ), choice AS (
      SELECT recipient_key, attempt_hash, version, decided_at, withdrawn_at
      FROM storefront_confirmation_choices WHERE order_id = $orderId
    )
    SELECT EXISTS (SELECT 1 FROM preference WHERE opted_in_at IS NOT NULL
             AND (opted_out_at IS NULL OR opted_in_at > opted_out_at)) AS subscribed,
           NOT EXISTS (SELECT 1 FROM preference) AND EXISTS (
             SELECT 1 FROM choice WHERE recipient_key = $key AND attempt_hash = $attempt
               AND version = $version AND decided_at IS NOT NULL AND withdrawn_at IS NULL
           ) AS requested
    WHERE NOT EXISTS (SELECT 1 FROM choice WHERE withdrawn_at IS NOT NULL)
  `, {
    type: QueryTypes.SELECT, transaction,
    bind: { key: contactKey('email', address), orderId: order.id, attempt, version: VERSION },
  });
  if (rows.length !== 1) return false;
  return rows[0].subscribed === true
    || (rows[0].requested === true && !!attempt && await directCheckout(order, transaction));
}
