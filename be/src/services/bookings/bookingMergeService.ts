import { createHash, randomUUID } from 'node:crypto';
import { Op, QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import Booking from '../../models/Booking.js';
import Counter from '../../models/Counter.js';
import StorefrontOrder from '../../models/StorefrontOrder.js';
import StorefrontOrderItem from '../../models/StorefrontOrderItem.js';
import AuditLog from '../../models/AuditLog.js';
import CounterChannelMetric from '../../models/CounterChannelMetric.js';
import CounterRegistryService from '../counterRegistryService.js';
import HttpError from '../../errors/HttpError.js';
import { getStorefrontStripeClient } from '../../finance/services/stripeClient.js';
import { balancePolicy, balanceRows, recordedXperienceDeposit, savedCash, type BalanceCollection } from './bookingBalanceService.js';
import { balanceFingerprint, minor, money } from './bookingBalancePolicy.js';

const query = <T extends object>(sql: string, replacements: Record<string, unknown>, transaction?: Transaction) =>
  sequelize.query<T>(sql, { replacements, transaction, type: QueryTypes.SELECT, logging: false });
const hash = (x: unknown) => createHash('sha256').update(JSON.stringify(x)).digest('hex');
const email = (x: unknown) => {const v=String(x??'').trim().toLowerCase();return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)&&! /^(?:no[._-]?reply|friends|info|support|booking|bookings)@/.test(v)?v:'';};
const phone = (x: unknown) => {const v=String(x??'').replace(/\D/g,'');return v.length>=8&&v.length<=15?v:'';};
const name = (b: Booking) => [b.guestFirstName, b.guestLastName].filter(Boolean).join(' ').trim().toLowerCase().replace(/\s+/g, ' ');
const info = (b: Booking) => ({ id: Number(b.id), reference: b.platformBookingId, platform: b.platform,
  name: [b.guestFirstName,b.guestLastName].filter(Boolean).join(' '), guests: b.partySizeTotal,
  attended: b.attendedTotal, date: b.experienceDate, time: b.experienceStartAt, product: b.productName });

/** A stored order link selects the Stripe account/payment. No caller-supplied payment ID is accepted. */
export async function verifiedMergeReceipt(source: Booking, allowRefund = false) {
  if (source.platform !== 'omnilodge' || !source.platformOrderId) throw new HttpError(409, 'Choose the replacement storefront booking.');
  const order = await StorefrontOrder.findOne({ where: { publicId: source.platformOrderId } });
  if (!order?.stripePaymentIntentId || !/^pi_[A-Za-z0-9]+$/.test(order.stripePaymentIntentId))
    throw new HttpError(409, 'The replacement booking has no verifiable Stripe payment.');
  const items = await StorefrontOrderItem.findAll({ where: { orderId: order.id } });
  const siblings = await Booking.findAll({ where: { platform: 'omnilodge', platformOrderId: order.publicId }, attributes: ['id'] });
  if (items.length !== 1 || siblings.length !== 1 || Number(siblings[0].id) !== Number(source.id) ||
      Number(items[0].productId) !== Number(source.productId) || Number(items[0].quantity) !== Number(source.partySizeTotal) ||
      Number(items[0].addonTotal) !== 0 || (items[0].addons ?? []).some(a => Number(a.quantity ?? a.qty ?? 0) > 0))
    throw new HttpError(409, 'Only a single-experience replacement payment without add-ons can be merged automatically. Review other orders separately.');
  await balancePolicy();
  const intent = await getStorefrontStripeClient().paymentIntents.retrieve(order.stripePaymentIntentId,
    { expand: ['latest_charge.balance_transaction'] }, { maxNetworkRetries: 0, timeout: 12000 });
  const charge = typeof intent.latest_charge === 'object' ? intent.latest_charge : null;
  const live = process.env.NODE_ENV === 'production';
  const expected = minor(order.total);
  if (intent.livemode !== live || intent.status !== 'succeeded' || intent.currency !== 'pln' || order.currency !== 'PLN' ||
      intent.amount !== expected || intent.amount_received !== expected || !charge?.paid || !charge.captured ||
      charge.amount !== expected || charge.amount_captured !== expected || charge.currency !== 'pln' || charge.livemode !== live ||
      (typeof charge.payment_intent === 'string' ? charge.payment_intent : charge.payment_intent?.id) !== intent.id)
    throw new HttpError(409, 'Stripe has not verified the replacement payment in the configured account and mode.');
  if (charge.amount_refunded > 0 && !allowRefund) throw new HttpError(409, 'The replacement payment has a refund and needs manual financial reconciliation.');
  const transaction = typeof charge.balance_transaction === 'object' ? charge.balance_transaction : null;
  return { paymentIntentId: intent.id, chargeId: charge.id, amount: money(expected), refundedAmount: money(charge.amount_refunded),
    brand: charge.payment_method_details?.card?.brand ?? null, last4: charge.payment_method_details?.card?.last4 ?? null,
    paidAt: new Date(charge.created * 1000).toISOString(), stripeMode: live ? 'live' as const : 'test' as const,
    processingFee: transaction ? money(transaction.fee) : null, processingFeeCurrency: transaction?.currency.toUpperCase() ?? null };
}

async function prepare(primary: Booking, source: Booking, transaction?: Transaction) {
  if (primary.platform !== 'xperiencepoland' || source.platform !== 'omnilodge')
    throw new HttpError(409, 'Keep the Xperience booking as primary and select its replacement storefront booking.');
  if (!primary.productId || !primary.experienceDate || primary.productId !== source.productId || primary.experienceDate !== source.experienceDate ||
      !primary.experienceStartAt || !source.experienceStartAt || new Date(primary.experienceStartAt).getTime() !== new Date(source.experienceStartAt).getTime() ||
      Number(primary.partySizeTotal) !== Number(source.partySizeTotal) || Number(primary.partySizeTotal) < 1 ||
      primary.currency !== 'PLN' || source.currency !== 'PLN' || ['cancelled','no_show'].includes(primary.status) || ['cancelled','no_show'].includes(source.status))
    throw new HttpError(409, 'The bookings must have the same product, date, start time, currency and guest count, and remain active.');
  const merges = await query('SELECT source_booking_id FROM booking_merges WHERE source_booking_id IN(:ids) OR primary_booking_id=:source',
    { ids: [primary.id, source.id], source: source.id }, transaction);
  if (merges.length) throw new HttpError(409, 'One of these bookings is already part of a merge. Open its primary booking.');
  const matchedBy = email(primary.guestEmail) && email(primary.guestEmail) === email(source.guestEmail) ? 'email'
    : phone(primary.guestPhone) && phone(primary.guestPhone) === phone(source.guestPhone) ? 'phone'
      : name(primary) && name(primary) === name(source) ? 'name' : null;
  if (!matchedBy) throw new HttpError(409, 'The customer identity does not match by email, phone or exact full name.');
  if (['paid','refunded'].includes(primary.paymentStatus))
    throw new HttpError(409, 'The primary booking already records a settled payment. Reconcile it before assigning another receipt.');
  const counters = await Counter.findAll({where:{productId:primary.productId,date:primary.experienceDate},transaction});
  if (counters.some(c => {const cash=savedCash(c,Number(primary.id));return cash.guests>0 || cash.amount>0;}))
    throw new HttpError(409, 'The counter already records cash for this booking. Reconcile that collection before assigning another payment.');
  const rows = await balanceRows(Number(primary.id), transaction);
  if (rows.some(r => ['creating','pending','unknown','refunded'].includes(r.status) || r.snapshot.reconciliationRequired === true))
    throw new HttpError(409, 'Resolve the primary booking’s pending payment or refund before merging.');
  const paid = rows.filter(r => r.status === 'paid');
  const amountDue = minor(primary.baseAmount ?? primary.priceNet) - paid.reduce((n,r) => n + minor(r.amount), 0);
  if (amountDue <= 0 || paid.length) throw new HttpError(409, 'This booking already has recorded balance payments. Review those receipts before merging.');
  return { matchedBy, amountDue };
}
export async function previewBookingMerge(primaryId: number, sourceId: number) {
  if (primaryId === sourceId) throw new HttpError(400, 'Select a different booking.');
  const primary = await Booking.findByPk(primaryId), source = await Booking.findByPk(sourceId);
  if (!primary || !source) throw new HttpError(404, 'Booking not found.');
  const match = await prepare(primary, source);
  const receipt = await verifiedMergeReceipt(source);
  if (minor(receipt.amount) !== match.amountDue) throw new HttpError(409,
    'The verified replacement payment does not equal the original outstanding balance. Review the amounts before merging.');
  const external = await recordedXperienceDeposit(primary);
  const snapshot = { primary: primary.toJSON(), source: source.toJSON(), receipt, external };
  return { primary: info(primary), source: info(source), matchedBy: match.matchedBy, receipt,
    fingerprint: hash(snapshot), resultingGuests: Number(primary.partySizeTotal),
    resultingAttended: Math.max(Number(primary.attendedTotal ?? 0), Number(source.attendedTotal ?? 0)),
    resultingChannel: 'XperiencePoland', bookingTotal: external?.fullValue ?? Number(primary.priceGross), collectedBalance: receipt.amount,
    externalEvidenceEventId: external?.sourceEventId ?? null, externalDeposit: external?.deposit ?? null, recordedCustomerPayments: external ? money(minor(external.deposit)+minor(receipt.amount)) : null };
}

export async function mergeBookings(primaryId: number, sourceId: number, fingerprint: string, reason: string, identityConfirmed: boolean, actorId: number) {
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 2000) throw new HttpError(400, 'Provide a reason for this merge.');
  const preview = await previewBookingMerge(primaryId, sourceId);
  if (preview.fingerprint !== fingerprint) throw new HttpError(409, 'The bookings changed. Preview the merge again.');
  if (preview.matchedBy === 'name' && identityConfirmed !== true) throw new HttpError(400, 'Verify the customer identity before merging a name-only match.');
  await sequelize.transaction(async transaction => {
    // Counter before bookings, matching reservation saves. No provider mutation occurs.
    const counters = await Counter.findAll({ where: { productId: (await Booking.findByPk(primaryId))!.productId,
      date: preview.primary.date }, order: [['id','ASC']], transaction, lock: transaction.LOCK.UPDATE });
    if (counters.length > 1) throw new HttpError(409, 'Reconcile duplicate counters for this experience before merging.');
    const bookings = await Booking.findAll({ where: { id: { [Op.in]: [primaryId,sourceId] } }, order: [['id','ASC']], transaction, lock: transaction.LOCK.UPDATE });
    const primary = bookings.find(b => Number(b.id) === primaryId), source = bookings.find(b => Number(b.id) === sourceId);
    if (!primary || !source) throw new HttpError(404, 'Booking not found.');
    await prepare(primary, source, transaction);
    if (hash({ primary: primary.toJSON(), source: source.toJSON(), receipt: preview.receipt,
      external: await recordedXperienceDeposit(primary, transaction) }) !== fingerprint)
      throw new HttpError(409, 'The bookings changed. Preview the merge again.');
    const receipt = preview.receipt, id = randomUUID();
    await query(`INSERT INTO booking_merges(source_booking_id,primary_booking_id,reason,snapshot,created_by)
      VALUES(:source,:primary,:reason,CAST(:snapshot AS jsonb),:actor) RETURNING source_booking_id`,
      { source: sourceId, primary: primaryId, reason: reason.trim(), snapshot: JSON.stringify({ ...preview, fingerprint: undefined }), actor: actorId }, transaction);
    await query(`INSERT INTO booking_balance_collections(id,booking_id,kind,status,amount,currency,guest_quantity,request_hash,
      payment_intent_id,charge_id,linked_booking_id,stripe_mode,snapshot,created_by,paid_at,last_verified_at)
      VALUES(:id,:primary,'linked_booking','paid',:amount,'PLN',:guests,:hash,:intent,:charge,:source,:mode,CAST(:snapshot AS jsonb),:actor,:paid,now()) RETURNING id`,
      { id, primary: primaryId, amount: receipt.amount, guests: primary.partySizeTotal, hash: fingerprint,
        intent: receipt.paymentIntentId, charge: receipt.chargeId, source: sourceId, mode: receipt.stripeMode,
        snapshot: JSON.stringify({ fingerprint: balanceFingerprint(primary), receipt, source: 'verified replacement storefront payment' }), actor: actorId, paid: receipt.paidAt }, transaction);
    const attended = preview.resultingAttended;
    await primary.update({ paymentStatus: 'paid', attendedTotal: attended,
      attendanceStatus: attended >= Number(primary.partySizeTotal) ? 'checked_in_full' : attended > 0 ? 'checked_in_partial' : primary.attendanceStatus,
      checkedInAt: primary.checkedInAt ?? source.checkedInAt, checkedInBy: primary.checkedInBy ?? source.checkedInBy,
      updatedBy: actorId }, { transaction });
    for (const counter of counters) {
      const metrics = await CounterChannelMetric.findAll({ where: { counterId: counter.id }, transaction });
      await CounterRegistryService.upsertMetrics(Number(counter.id), metrics.map(m => ({ channelId: m.channelId, addonId: m.addonId,
        period: m.period, tallyType: m.tallyType, kind: m.kind, qty: Number(m.qty) })), actorId, undefined, transaction, { preserveAttendance: false });
    }
    await AuditLog.create({ actorId, action: 'booking.merge', entity: 'booking', entityId: String(primaryId),
      metaJson: { sourceId, reason: reason.trim(), receipt, guests: primary.partySizeTotal, attended, channel: primary.platform,
        identityMatch: preview.matchedBy, identityConfirmed } }, { transaction });
  });
  return { primaryBookingId: primaryId, sourceBookingId: sourceId, guests: preview.resultingGuests, paymentStatus: 'paid' };
}

export async function bookingMergeHistory(bookingId: number) {
  return query<{ source_booking_id: string; primary_booking_id: string; reason: string; created_at: string }>(
    'SELECT source_booking_id,primary_booking_id,reason,created_at FROM booking_merges WHERE primary_booking_id=:id OR source_booking_id=:id ORDER BY created_at',
    { id: bookingId });
}

export async function verifyLinkedBookingPayment(row: BalanceCollection) {
  const source = await Booking.findByPk(Number(row.linked_booking_id));
  if (!source) throw new HttpError(409, 'The linked payment booking is unavailable.');
  const receipt = await verifiedMergeReceipt(source, true);
  if (receipt.paymentIntentId !== row.payment_intent_id || receipt.chargeId !== row.charge_id || minor(receipt.amount) !== minor(row.amount) || receipt.stripeMode !== row.stripe_mode)
    throw new HttpError(409, 'The linked payment reference changed and needs reconciliation.');
  await sequelize.transaction(async transaction => {
    const primary = await Booking.findByPk(Number(row.booking_id), { transaction, lock: transaction.LOCK.UPDATE });
    if (!primary) throw new HttpError(404, 'Primary booking not found.');
    const changed = row.snapshot.fingerprint !== balanceFingerprint(primary);
    const refunded = receipt.refundedAmount > 0;
    const updated = await query<BalanceCollection>(`UPDATE booking_balance_collections SET status=:status,snapshot=CAST(:snapshot AS jsonb),
      last_verified_at=now(),updated_at=now(),failure_reason=:error WHERE id=:id RETURNING *`,
      { id: row.id, status: refunded ? 'refunded' : 'paid', snapshot: JSON.stringify({ ...row.snapshot, receipt, reconciliationRequired: changed }),
        error: changed ? 'The booking changed after this payment. Review the linked receipt.' : null }, transaction);
    if (refunded) await primary.update({ paymentStatus: 'partial' }, { transaction });
    if (refunded && row.status !== 'refunded') await AuditLog.create({ actorId: null, action: 'booking.merge.payment.refunded',
      entity: 'booking', entityId: String(primary.id), metaJson: { sourceId: source.id, collectionId: row.id, receipt } }, { transaction });
    return updated[0];
  });
}
