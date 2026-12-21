import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import Booking from '../../models/Booking.js';
import BookingAddon from '../../models/BookingAddon.js';
import BookingEvent from '../../models/BookingEvent.js';
import AuditLog from '../../models/AuditLog.js';
import StorefrontOrder from '../../models/StorefrontOrder.js';
import StorefrontSavedCartModel from '../../models/StorefrontSavedCart.js';
import { getStorefrontStripeClient } from '../../finance/services/stripeClient.js';
import { getConfigValue } from '../configService.js';
import type StorefrontSavedCart from '../../models/StorefrontSavedCart.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import type { StorefrontQuote } from '../storefrontCommerceService.js';
import { assertBookingManagementAccess } from '../localBookingActionPolicy.js';
import { requireProductAccess } from '../productScopeService.js';
import { applyBookingUpgradeCredit, assertUpgradeableBooking, bookingUpgradeFingerprint,
  parseBookingUpgrade, type BookingUpgradeInput } from './bookingUpgradePolicy.js';

type UpgradeRow = {
  id: string; original_booking_id: string; saved_cart_id: string; order_id: string | null;
  status: string; principal_choice: 'existing' | 'new'; prior_payment_amount: string;
  prior_commission_amount: string; original_fingerprint: string;
  original_snapshot: { booking: Record<string, unknown>; addons: Record<string, unknown>[]; previousUpgradeId?: string };
  original_processing_fee: string | null; original_fee_currency: string | null;
  additional_processing_fee: string | null; additional_fee_currency: string | null;
  reason: string; created_by: number; principal_booking_id: string | null;
  final_snapshot: Record<string, unknown> | null;
};
const query = <T extends object>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction): Promise<T[]> =>
  sequelize.query<T>(sql, { replacements, transaction, type: QueryTypes.SELECT });
const snapshot = async (booking: Booking, transaction?: Transaction) => ({
  booking: booking.toJSON() as unknown as Record<string, unknown>,
  addons: (await BookingAddon.findAll({ where: { bookingId: booking.id }, order: [['id', 'ASC']], transaction }))
    .map(row => row.toJSON() as unknown as Record<string, unknown>),
});
const fingerprint = (value: Awaited<ReturnType<typeof snapshot>>) => bookingUpgradeFingerprint(value.booking, value.addons);
const inputFrom = (row: UpgradeRow): BookingUpgradeInput => ({ bookingId: Number(row.original_booking_id),
  principal: row.principal_choice, priorPaymentAmount: Number(row.prior_payment_amount),
  priorCommissionAmount: Number(row.prior_commission_amount), reason: row.reason });
const publicInfo = (row: UpgradeRow) => ({ originalBookingId: Number(row.original_booking_id),
  originalReference: String(row.original_snapshot.booking.platformBookingId ?? row.original_booking_id),
  originalProduct: String(row.original_snapshot.booking.productName ?? ''),
  originalDate: row.original_snapshot.booking.experienceDate,
  originalStartAt: row.original_snapshot.booking.experienceStartAt,
  originalTime: row.original_snapshot.booking.experienceStartAt
    ? new Intl.DateTimeFormat('en-GB', { timeZone: String(getConfigValue('SCHED_TZ') || 'Europe/Warsaw'), hour: '2-digit', minute: '2-digit' })
      .format(new Date(String(row.original_snapshot.booking.experienceStartAt))) : '',
  originalGuests: Number(row.original_snapshot.booking.partySizeTotal),
  principal: row.principal_choice, priorPaymentAmount: Number(row.prior_payment_amount) });

// Marketplace order references share the booking field, but are not native order UUIDs.
const storefrontOrderReference = (value: unknown): string | null =>
  typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
    ? value : null;

async function assertOriginal(booking: Booking, transaction?: Transaction) {
  assertUpgradeableBooking(booking);
  if ((await query(`SELECT 1 FROM storefront_orders WHERE public_id=:reference
    AND metadata->>'partnerId' IS NOT NULL`, { reference: storefrontOrderReference(booking.platformOrderId) }, transaction)).length) {
    throw new HttpError(409, 'Use the partner amendment workflow for this integrated booking so its agreement and payment ledger remain reconciled.');
  }
  if ((await query('SELECT 1 FROM booking_merges WHERE source_booking_id=:id', { id: booking.id }, transaction)).length) {
    throw new HttpError(409, 'Select the principal booking instead of an already merged booking.');
  }
  if ((await query(`SELECT 1 FROM booking_balance_collections WHERE booking_id=:id
    AND (status IN('creating','pending','unknown','refunded') OR snapshot->>'reconciliationRequired'='true')`,
  { id: booking.id }, transaction)).length) throw new HttpError(409, 'Resolve the booking’s pending payment or refund first.');
}

export async function previewPreparedBookingUpgrade(req: AuthenticatedRequest, value: unknown, quote: StorefrontQuote) {
  const input = parseBookingUpgrade(value);
  if (!input) return null;
  const booking = await Booking.findByPk(input.bookingId);
  if (!booking) throw new HttpError(404, 'Original booking not found.');
  await assertBookingManagementAccess(req, booking);
  await requireProductAccess(req, quote.items[0]?.productId);
  await assertOriginal(booking);
  const original = await snapshot(booking);
  return { input, original, fingerprint: fingerprint(original), quote: applyBookingUpgradeCredit(quote, input) };
}

export async function attachPreparedBookingUpgrade(
  savedCart: StorefrontSavedCart, preview: NonNullable<Awaited<ReturnType<typeof previewPreparedBookingUpgrade>>>,
  actorId: number, transaction: Transaction,
) {
  const original = await Booking.findByPk(preview.input.bookingId, { transaction, lock: transaction.LOCK.UPDATE });
  if (!original) throw new HttpError(404, 'Original booking not found.');
  await assertOriginal(original, transaction);
  if (fingerprint(await snapshot(original, transaction)) !== preview.fingerprint) throw new HttpError(409, 'The original booking changed. Review the upgrade again.');
  const active = await query('SELECT id FROM booking_upgrade_requests WHERE original_booking_id=:id AND status IN(\'active\',\'needs_review\')', { id: original.id }, transaction);
  if (active.length) throw new HttpError(409, 'This booking already has an active upgrade link. Resolve or disable that link first.');
  const input = preview.input;
  const [previous] = await query<UpgradeRow>("SELECT * FROM booking_upgrade_requests WHERE principal_booking_id=:id AND status='settled' ORDER BY id DESC LIMIT 1", { id: original.id }, transaction);
  const originalSnapshot = { ...preview.original, ...(previous ? { previousUpgradeId: previous.id } : {}) };
  const nonStripe = !['omnilodge', 'direct', 'ecwid'].includes(original.platform)
    || /^(cash|bank.?transfer|free)/i.test(original.paymentMethod ?? '');
  const originalFee = original.processingFee ?? (nonStripe ? '0' : null);
  const [row] = await query<UpgradeRow>(`INSERT INTO booking_upgrade_requests(original_booking_id,saved_cart_id,
    principal_choice,currency,prior_payment_amount,prior_commission_amount,original_processing_fee,original_fee_currency,original_fingerprint,original_snapshot,reason,created_by)
    VALUES(:booking,:cart,:principal,'PLN',:payment,:commission,:fee,:feeCurrency,:fingerprint,CAST(:snapshot AS jsonb),:reason,:actor) RETURNING *`,
  { booking: original.id, cart: savedCart.id, principal: input.principal, payment: input.priorPaymentAmount,
    commission: input.priorCommissionAmount, fee: originalFee, feeCurrency: originalFee === '0' ? 'PLN' : original.processingFeeCurrency,
    fingerprint: preview.fingerprint, snapshot: JSON.stringify(originalSnapshot),
    reason: input.reason, actor: actorId }, transaction);
  await savedCart.update({ metadata: { ...savedCart.metadata, bookingUpgradeRequestId: row.id,
    bookingUpgrade: publicInfo(row) } }, { transaction });
  await AuditLog.create({ actorId, action: 'booking.upgrade.prepared', entity: 'booking', entityId: String(original.id),
    metaJson: { upgradeId: row.id, savedCartPublicId: savedCart.publicId, ...input, fullTotal: preview.quote.totalBeforeCredit,
      amountDue: preview.quote.total } }, { transaction });
}

export async function latestPreparedUpgradePayment(booking: Booking): Promise<StorefrontOrder | null> {
  if (!booking.notes?.includes('[Booking upgrade #')) return null;
  const [row] = await query<UpgradeRow>("SELECT * FROM booking_upgrade_requests WHERE principal_booking_id=:id AND status='settled' ORDER BY id DESC LIMIT 1", { id: booking.id });
  return row?.order_id ? StorefrontOrder.findByPk(Number(row.order_id)) : null;
}

/** Each Stripe leg is saved separately; the canonical booking reports their sum once. */
export async function recordPreparedUpgradeStripeFee(booking: Booking, amount: string | number, currency: string, transaction: Transaction) {
  const affected = await query<UpgradeRow>(`UPDATE booking_upgrade_requests r SET additional_processing_fee=:fee,
    additional_fee_currency=:currency,updated_at=now() FROM storefront_orders o WHERE r.order_id=o.id
    AND o.public_id=:reference AND :platform = 'omnilodge' RETURNING r.*`,
  { fee: amount, currency, reference: storefrontOrderReference(booking.platformOrderId), platform: booking.platform }, transaction);
  const baselines = await query<UpgradeRow>(`UPDATE booking_upgrade_requests SET original_processing_fee=:fee,
    original_fee_currency=:currency,updated_at=now() WHERE original_booking_id=:booking
    AND original_snapshot->>'previousUpgradeId' IS NULL RETURNING *`,
  { fee: amount, currency, booking: booking.id }, transaction);
  for (const changed of [...affected, ...baselines]) {
    if (!changed.principal_booking_id) continue;
    const [canonical] = await query<{ id: string }>(`WITH RECURSIVE chain(id,depth) AS (
      SELECT CAST(:id AS bigint),0 UNION ALL SELECT m.primary_booking_id,c.depth+1 FROM chain c
      JOIN booking_merges m ON m.source_booking_id=c.id WHERE c.depth<32)
      SELECT id FROM chain c WHERE NOT EXISTS(SELECT 1 FROM booking_merges m WHERE m.source_booking_id=c.id) LIMIT 1`,
    { id: changed.principal_booking_id }, transaction);
    if (!canonical) continue;
    let [current] = await query<UpgradeRow>("SELECT * FROM booking_upgrade_requests WHERE principal_booking_id=:id AND status='settled' ORDER BY id DESC LIMIT 1", { id: canonical.id }, transaction);
    let sum = 0, known = true, complete = false, depth = 0;
    const visited = new Set<string>();
    while (current && depth++ < 32 && !visited.has(current.id)) {
      visited.add(current.id);
      if (current.additional_processing_fee === null || (Number(current.additional_processing_fee) !== 0 && current.additional_fee_currency !== currency)) { known = false; break; }
      sum += Math.round(Number(current.additional_processing_fee) * 100);
      const previousId = current.original_snapshot.previousUpgradeId;
      if (!previousId) {
        if (current.original_processing_fee === null || (Number(current.original_processing_fee) !== 0 && current.original_fee_currency !== currency)) known = false;
        else sum += Math.round(Number(current.original_processing_fee) * 100);
        complete = true;
        break;
      }
      [current] = await query<UpgradeRow>('SELECT * FROM booking_upgrade_requests WHERE id=:id', { id: previousId }, transaction);
      if (!current) known = false;
    }
    if (!complete) known = false;
    const principal = await Booking.findByPk(Number(canonical.id), { transaction, lock: transaction.LOCK.UPDATE });
    if (principal) await principal.update({ processingFee: known ? (sum / 100).toFixed(2) : null,
      processingFeeCurrency: known ? currency : null }, { transaction });
  }
}

export async function quotePreparedBookingUpgrade(savedCart: StorefrontSavedCart, quote: StorefrontQuote, transaction?: Transaction) {
  const id = savedCart.metadata?.bookingUpgradeRequestId;
  if (!id) return quote;
  const [row] = await query<UpgradeRow>('SELECT * FROM booking_upgrade_requests WHERE id=:id AND saved_cart_id=:cart',
    { id, cart: savedCart.id }, transaction);
  if (!row || row.status !== 'active') throw new HttpError(409, 'This booking upgrade needs staff review.');
  const booking = await Booking.findByPk(Number(row.original_booking_id), { transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (!booking) throw new HttpError(409, 'The original booking is no longer available.');
  await assertOriginal(booking, transaction);
  if (fingerprint(await snapshot(booking, transaction)) !== row.original_fingerprint) throw new HttpError(409, 'The original booking changed. Ask staff to review this upgrade link.');
  return { ...applyBookingUpgradeCredit(quote, inputFrom(row)), bookingUpgrade: publicInfo(row) };
}

export async function linkPreparedUpgradeOrder(savedCart: StorefrontSavedCart, orderId: number, transaction: Transaction) {
  const id = savedCart.metadata?.bookingUpgradeRequestId;
  if (id) await query('UPDATE booking_upgrade_requests SET order_id=:order,updated_at=now() WHERE id=:id AND saved_cart_id=:cart RETURNING id',
    { id, order: orderId, cart: savedCart.id }, transaction);
}

/** Called under the paid order lock, in the same transaction as its booking projection. */
export async function settlePreparedBookingUpgrade(order: StorefrontOrder, projected: Booking[], transaction: Transaction) {
  const id = order.metadata?.bookingUpgradeRequestId;
  if (!id) return;
  const [row] = await query<UpgradeRow>('SELECT * FROM booking_upgrade_requests WHERE id=:id AND order_id=:order FOR UPDATE',
    { id, order: order.id }, transaction);
  if (!row) throw new HttpError(409, 'Booking upgrade payment association is missing.');
  if (row.status === 'settled') return;
  if (row.status === 'needs_review') {
    await order.update({ status: 'requires_review', metadata: { ...order.metadata, bookingUpgradeNeedsReview: true } }, { transaction });
    return;
  }
  if (!['active', 'needs_review'].includes(row.status)) throw new HttpError(409, 'The booking upgrade is not active.');
  const original = await Booking.findByPk(Number(row.original_booking_id), { transaction, lock: transaction.LOCK.UPDATE });
  const replacement = projected[0];
  if (!original || projected.length !== 1 || !replacement) throw new HttpError(409, 'Upgrade booking projection is incomplete.');
  const before = await snapshot(original, transaction);
  const expectedFull = Math.round(Number(replacement.priceNet) * 100);
  const received = Math.round(Number(order.total) * 100) + Math.round(Number(row.prior_payment_amount) * 100);
  const paymentMismatch = order.currency !== 'PLN' || replacement.currency !== 'PLN' || !Number.isFinite(expectedFull)
    || expectedFull !== received || Number(replacement.partySizeTotal) < 1;
  if (fingerprint(before) !== row.original_fingerprint || paymentMismatch) {
    for (const booking of [original, replacement]) await booking.update({ notes: `${booking.notes ?? ''} | [Booking upgrade #${id}] Paid upgrade awaiting review.` }, { transaction });
    // Keep the new paid financial record, but never count a second visit or overwrite a later staff/provider amendment.
    await query(`INSERT INTO booking_merges(source_booking_id,primary_booking_id,reason,snapshot,created_by)
      VALUES(:source,:primary,:reason,CAST(:snapshot AS jsonb),:actor) ON CONFLICT(source_booking_id) DO NOTHING RETURNING source_booking_id`,
    { source: replacement.id, primary: original.id, reason: 'Paid upgrade requires review: original booking changed.',
      snapshot: JSON.stringify({ upgradeId: id, orderPublicId: order.publicId, provisional: true, paymentMismatch }), actor: row.created_by }, transaction);
    await query("UPDATE booking_upgrade_requests SET status='needs_review',final_snapshot=CAST(:snapshot AS jsonb),updated_at=now() WHERE id=:id RETURNING id",
      { id, snapshot: JSON.stringify({ original: before, replacement: await snapshot(replacement, transaction), orderPublicId: order.publicId, paymentMismatch }) }, transaction);
    await order.update({ status: 'requires_review', metadata: { ...order.metadata, bookingUpgradeNeedsReview: true } }, { transaction });
    await AuditLog.create({ actorId: null, action: 'booking.upgrade.payment_needs_review', entity: 'booking', entityId: String(original.id),
      metaJson: { upgradeId: id, orderPublicId: order.publicId, amountReceived: Number(order.total) } }, { transaction });
    return;
  }
  assertUpgradeableBooking(original);
  const principal = row.principal_choice === 'existing' ? original : replacement;
  const source = row.principal_choice === 'existing' ? replacement : original;
  const replacementSnapshot = await snapshot(replacement, transaction);
  if (principal === original) {
    const fields = ['productId','productName','experienceDate','experienceStartAt','experienceEndAt','partySizeTotal',
      'partySizeAdults','partySizeChildren','currency','baseAmount','addonsAmount','discountAmount','discountCode',
      'priceGross','priceNet','addonsSnapshot','pickupLocation'];
    const values = Object.fromEntries(fields.map(key => [key, replacement.get(key)]));
    await original.update({ ...values, status: 'amended', paymentStatus: 'paid', paymentMethod: 'mixed',
      commissionAmount: String(row.prior_commission_amount), commissionRate: null, updatedBy: row.created_by } as never, { transaction });
    await BookingAddon.destroy({ where: { bookingId: original.id }, transaction });
    const addons = await BookingAddon.findAll({ where: { bookingId: replacement.id }, transaction });
    for (const addon of addons) {
      const { id: _id, bookingId: _booking, ...data } = addon.toJSON();
      await BookingAddon.create({ ...data, bookingId: original.id } as never, { transaction });
    }
  } else {
    await replacement.update({ commissionAmount: String(row.prior_commission_amount), commissionRate: null,
      processingFee: original.processingFee, processingFeeCurrency: original.processingFeeCurrency,
      paymentMethod: 'mixed', updatedBy: row.created_by } as never, { transaction });
  }
  await principal.update({ notes: `${principal.notes ?? ''} | [Booking upgrade #${id}] Prior customer payment PLN ${row.prior_payment_amount}; additional payment PLN ${order.total}.`,
    paymentStatus: 'paid' }, { transaction });
  await source.update({ notes: `${source.notes ?? ''} | [Booking upgrade #${id}] Merged into booking #${principal.id}.` }, { transaction });
  await query(`INSERT INTO booking_merges(source_booking_id,primary_booking_id,reason,snapshot,created_by)
    VALUES(:source,:primary,:reason,CAST(:snapshot AS jsonb),:actor) RETURNING source_booking_id`,
  { source: source.id, primary: principal.id, reason: row.reason, actor: row.created_by,
    snapshot: JSON.stringify({ upgradeId: id, original: before, replacement: replacementSnapshot,
      priorPaymentAmount: Number(row.prior_payment_amount), additionalPayment: Number(order.total), orderPublicId: order.publicId }) }, transaction);
  await query(`UPDATE booking_upgrade_requests SET status='settled',principal_booking_id=:principal,
    final_snapshot=CAST(:snapshot AS jsonb),settled_at=now(),updated_at=now() WHERE id=:id RETURNING id`,
  { id, principal: principal.id, snapshot: JSON.stringify({ booking: principal.toJSON(), sourceBookingId: source.id,
    orderPublicId: order.publicId, paymentIntentId: order.stripePaymentIntentId, amountReceived: Number(order.total) }) }, transaction);
  await order.update({ metadata: { ...order.metadata, bookingUpgradePrincipalId: Number(principal.id),
    bookingUpgradeNeedsReview: false } }, { transaction });
  await BookingEvent.create({ bookingId: principal.id, emailId: null, eventType: 'amended', platform: principal.platform,
    statusAfter: principal.status, occurredAt: new Date(), processedAt: new Date(), eventPayload: {
      source: 'prepared-booking-upgrade', upgradeId: id, sourceBookingId: source.id, before,
      after: principal.toJSON(), reason: row.reason, priorPayment: Number(row.prior_payment_amount), additionalPayment: Number(order.total),
    } } as never, { transaction });
  await AuditLog.create({ actorId: row.created_by, action: 'booking.upgrade.settled', entity: 'booking', entityId: String(principal.id),
    metaJson: { upgradeId: id, sourceBookingId: source.id, orderPublicId: order.publicId,
      principal: row.principal_choice, channel: principal.platform, priorPayment: Number(row.prior_payment_amount), amountReceived: Number(order.total) } }, { transaction });
}

export { assertPreparedUpgradeRefundSource } from './bookingUpgradePolicy.js';

/** An old provider snapshot cannot replace the final paid upgrade or resurrect removed extras. */
export async function suppressPreparedUpgradeProviderReplay(booking: Booking, occurredAt: Date, transaction: Transaction): Promise<boolean> {
  const marker = [...(booking.notes ?? '').matchAll(/\[Booking upgrade #(\d+)\]/g)].at(-1)?.[1];
  if (!marker) return false;
  const [row] = await query<{ settled_at: Date | string | null }>("SELECT settled_at FROM booking_upgrade_requests WHERE id=:id AND status='settled'", { id: marker }, transaction);
  if (!row?.settled_at) return false;
  if (occurredAt.getTime() > new Date(row.settled_at).getTime()) throw new HttpError(409,
    'This booking was upgraded with combined payments. Review this new provider amendment or cancellation manually before changing the final booking.');
  return true;
}

/** Release a pledged prior payment only after an associated Stripe intent is known to be cancelled. */
export async function disablePreparedBookingUpgrade(saved: StorefrontSavedCart, actorId: number) {
  const id = saved.metadata?.bookingUpgradeRequestId;
  if (!id) return false;
  const [row] = await query<UpgradeRow>('SELECT * FROM booking_upgrade_requests WHERE id=:id AND saved_cart_id=:cart', { id, cart: saved.id });
  if (!row || row.status !== 'active') throw new HttpError(409, 'This upgrade has a payment or review that must be resolved first.');
  const order = row.order_id ? await StorefrontOrder.findByPk(Number(row.order_id)) : null;
  if (order) {
    if (order.paymentStatus === 'paid') throw new HttpError(409, 'This upgrade has already been paid.');
    if (!order.stripePaymentIntentId && Number(order.total) > 0) throw new HttpError(409, 'The payment attempt has an unknown state. Review it before disabling this upgrade.');
    if (order.stripePaymentIntentId) {
      const stripe = getStorefrontStripeClient();
      const intent = await stripe.paymentIntents.retrieve(order.stripePaymentIntentId);
      if (!['requires_payment_method', 'requires_confirmation', 'canceled'].includes(intent.status)) {
        throw new HttpError(409, 'A payment has been submitted. Verify it before disabling this upgrade.');
      }
      if (intent.status !== 'canceled') await stripe.paymentIntents.cancel(intent.id, { cancellation_reason: 'abandoned' });
    }
  }
  await sequelize.transaction(async transaction => {
    const lockedOrder = order ? await StorefrontOrder.findByPk(order.id, { transaction, lock: transaction.LOCK.UPDATE }) : null;
    const cart = await StorefrontSavedCartModel.findByPk(saved.id, { transaction, lock: transaction.LOCK.UPDATE });
    const [current] = await query<UpgradeRow>('SELECT * FROM booking_upgrade_requests WHERE id=:id FOR UPDATE', { id }, transaction);
    if (!cart || !current || current.status !== 'active' || String(current.order_id ?? '') !== String(order?.id ?? '')
      || (cart.orderId ?? null) !== (order?.id ?? null) || lockedOrder?.paymentStatus === 'paid' || cart.status === 'paid') {
      throw new HttpError(409, 'Checkout changed while disabling this upgrade. Refresh and verify its payment.');
    }
    if (lockedOrder) await lockedOrder.update({ status: 'cancelled' }, { transaction });
    await cart.update({ status: 'disabled', disabledAt: new Date() }, { transaction });
    await query("UPDATE booking_upgrade_requests SET status='disabled',updated_at=now() WHERE id=:id RETURNING id", { id }, transaction);
    await AuditLog.create({ actorId, action: 'booking.upgrade.disabled', entity: 'booking', entityId: String(current.original_booking_id),
      metaJson: { upgradeId: id, savedCartPublicId: saved.publicId, orderPublicId: order?.publicId ?? null } }, { transaction });
  });
  return true;
}

const reviewBooking = (value: Awaited<ReturnType<typeof snapshot>>) => ({
  id: Number(value.booking.id), reference: value.booking.platformBookingId, platform: value.booking.platform,
  product: value.booking.productName, date: value.booking.experienceDate, startAt: value.booking.experienceStartAt,
  guests: Number(value.booking.partySizeTotal), status: value.booking.status,
  addons: value.addons.map(addon => ({ name: addon.platformAddonName, quantity: addon.quantity })),
});

export async function previewPreparedUpgradeReview(req: AuthenticatedRequest, saved: StorefrontSavedCart) {
  const [row] = await query<UpgradeRow>('SELECT * FROM booking_upgrade_requests WHERE id=:id AND saved_cart_id=:cart',
    { id: saved.metadata?.bookingUpgradeRequestId ?? null, cart: saved.id });
  if (!row || row.status !== 'needs_review' || !row.order_id) throw new HttpError(409, 'This upgrade is not awaiting review.');
  const original = await Booking.findByPk(Number(row.original_booking_id));
  const order = await StorefrontOrder.findByPk(Number(row.order_id));
  if (!original || !order || order.paymentStatus !== 'paid') throw new HttpError(409, 'The paid upgrade records are incomplete.');
  await assertBookingManagementAccess(req, original);
  const replacements = await Booking.findAll({ where: { platform: 'omnilodge', platformOrderId: order.publicId } });
  if (replacements.length !== 1) throw new HttpError(409, 'The replacement booking needs manual reconciliation.');
  await assertBookingManagementAccess(req, replacements[0]);
  const current = await snapshot(original);
  return { row, order, original, replacement: replacements[0], current,
    data: { fingerprint: fingerprint(current), original: reviewBooking(current),
      final: reviewBooking(await snapshot(replacements[0])), principal: row.principal_choice,
      priorPaymentAmount: Number(row.prior_payment_amount), priorCommissionAmount: Number(row.prior_commission_amount),
      amountReceived: Number(order.total), newTotal: Number(order.metadata?.totalBeforeCredit), reason: row.reason } };
}

export async function acceptPreparedUpgradeReview(req: AuthenticatedRequest, saved: StorefrontSavedCart, expected: unknown, reasonInput: unknown) {
  const preview = await previewPreparedUpgradeReview(req, saved);
  const reason = typeof reasonInput === 'string' ? reasonInput.trim() : '';
  if (reason.length < 3 || reason.length > 2000) throw new HttpError(400, 'Record the reason for approving these final booking details.');
  if (expected !== preview.data.fingerprint) throw new HttpError(409, 'The original booking changed. Review it again.');
  await assertOriginal(preview.original);
  if (Math.round(Number(preview.replacement.priceNet) * 100) !== Math.round(Number(preview.order.total) * 100) + Math.round(Number(preview.row.prior_payment_amount) * 100)) {
    throw new HttpError(409, 'The payment totals need financial reconciliation before this upgrade can be approved.');
  }
  if (Number(preview.order.total) > 0) {
    if (!preview.order.stripePaymentIntentId) throw new HttpError(409, 'The upgrade Stripe payment is not recorded.');
    const intent = await getStorefrontStripeClient().paymentIntents.retrieve(preview.order.stripePaymentIntentId, { expand: ['latest_charge'] });
    const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
    if (intent.id !== preview.order.stripePaymentIntentId || intent.status !== 'succeeded' || intent.currency !== 'pln' || intent.amount_received !== Math.round(Number(preview.order.total) * 100)
      || intent.amount !== intent.amount_received || !charge?.paid || Number(charge.amount_refunded) > 0
      || !charge.captured || charge.amount_captured !== intent.amount || charge.amount !== intent.amount || charge.currency !== intent.currency
      || charge.livemode !== intent.livemode || (typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id) !== intent.id
      || intent.metadata?.orderPublicId !== preview.order.publicId || intent.metadata?.orderId !== String(preview.order.id)
      || (intent.livemode ? 'live' : 'test') !== preview.order.metadata?.stripeMode) {
      throw new HttpError(409, 'Verify the upgrade payment and any refund before applying the final booking.');
    }
  }
  await sequelize.transaction(async transaction => {
    const order = await StorefrontOrder.findByPk(preview.order.id, { transaction, lock: transaction.LOCK.UPDATE });
    const [row] = await query<UpgradeRow>('SELECT * FROM booking_upgrade_requests WHERE id=:id FOR UPDATE', { id: preview.row.id }, transaction);
    const original = await Booking.findByPk(preview.original.id, { transaction, lock: transaction.LOCK.UPDATE });
    const replacement = await Booking.findByPk(preview.replacement.id, { transaction, lock: transaction.LOCK.UPDATE });
    if (!order || !row || !original || !replacement || row.status !== 'needs_review' || order.paymentStatus !== 'paid'
      || fingerprint(await snapshot(original, transaction)) !== expected || order.stripePaymentIntentId !== preview.order.stripePaymentIntentId
      || Number(order.total) !== Number(preview.order.total)) throw new HttpError(409, 'The upgrade changed. Review it again.');
    await assertOriginal(original, transaction);
    await query(`DELETE FROM booking_merges WHERE source_booking_id=:source AND primary_booking_id=:primary
      AND snapshot->>'upgradeId'=:id AND snapshot->>'provisional'='true' RETURNING source_booking_id`,
    { source: replacement.id, primary: original.id, id: String(row.id) }, transaction);
    await AuditLog.create({ actorId: req.authContext!.id, action: 'booking.upgrade.review_approved', entity: 'booking', entityId: String(original.id),
      metaJson: { upgradeId: row.id, previousReviewSnapshot: row.final_snapshot, currentOriginal: original.toJSON(), reason, expectedFingerprint: expected } }, { transaction });
    await query("UPDATE booking_upgrade_requests SET status='active',original_fingerprint=:fingerprint,reason=:reason,updated_at=now() WHERE id=:id RETURNING id",
      { id: row.id, fingerprint: expected, reason: `${row.reason}\nReview: ${reason}` }, transaction);
    await order.update({ status: 'confirmed' }, { transaction });
    await settlePreparedBookingUpgrade(order, [replacement], transaction);
    if (order.status !== 'confirmed' || order.metadata?.bookingUpgradeNeedsReview === true) {
      throw new HttpError(409, 'This upgrade still requires financial review and has not been applied.');
    }
  });
  return preview.order.publicId;
}
