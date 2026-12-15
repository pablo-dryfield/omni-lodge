import dayjs from 'dayjs';
import { Op, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import Booking from '../../models/Booking.js';
import User from '../../models/User.js';
import Product from '../../models/Product.js';
import AffiliatePayoutLog from '../../models/AffiliatePayoutLog.js';
import { PartnerAffiliate, PartnerBooking, PartnerEmailNotification, PartnerEvent, PartnerMember, PartnerNotificationPreference, PartnerProfile } from '../../models/Partner.js';
import { getAffiliateOverview, type AffiliateBookingRow } from '../affiliateService.js';
import { isOutboundEmailDisabled } from '../../config/outboundEmailPolicy.js';
import { sendMessage } from '../bookings/gmailClient.js';
import { loadPartnerConfig } from './partnerConfig.js';
import { partnerNotificationEmail, partnerNotificationKinds, type PartnerNotificationKind, type PartnerNotificationPayload } from './partnerNotificationEmail.js';
import logger from '../../utils/logger.js';

let running = false, preferenceCursor = 0;
type Payload = PartnerNotificationPayload & { sourceType: 'integration' | 'tracking' | 'event' | 'affiliate'; sourceId: number; bookingIds?: number[]; sourceDate?: string };
export const isOutgoingPartnerPayment = (event: Pick<PartnerEvent, 'type' | 'data'>) => Number.isFinite(Number(event.data.amount)) && Number(event.data.amount) > 0 &&
  (event.type === 'commission.transferred' || ['settlement.recorded', 'settlement.returned'].includes(event.type) && event.data.direction === 'platform_to_partner');

async function enqueue(preference: PartnerNotificationPreference, kind: PartnerNotificationKind, sourceKey: string, payload: Payload, transaction: Transaction) {
  await PartnerEmailNotification.findOrCreate({ where: { preferenceId: preference.id, sourceKey }, defaults: { preferenceId: preference.id, sourceKey, kind, payload, status: 'pending' }, transaction });
}
async function activeRecipient(preference: PartnerNotificationPreference, transaction?: Transaction) {
  const member = await PartnerMember.findOne({ where: { partnerId: preference.partnerId, userId: preference.userId, active: true }, transaction });
  const user = member ? await User.findOne({ where: { id: preference.userId, status: true, approved: true }, attributes: ['id', 'firstName', 'email'], transaction }) : null;
  const partner = await PartnerProfile.findOne({ where: { id: preference.partnerId, status: 'active' }, transaction });
  return user && partner ? { user, partner } : null;
}
async function trackingRows(preference: PartnerNotificationPreference, start: string, end: string, transaction?: Transaction) {
  const link = await PartnerAffiliate.findOne({ where: { partnerId: preference.partnerId, userId: preference.userId }, transaction });
  if (!link) return [];
  const report = await getAffiliateOverview({ startDate: start, endDate: end, selectedAffiliateUserId: preference.userId, currentUserId: preference.userId, currentRoleSlug: 'affiliate', affiliateScopeUserIds: [preference.userId], transaction });
  return report.bookings.filter(row => row.affiliateUserId === preference.userId && row.status === 'confirmed' && row.paymentStatus === 'paid' && row.commissionSource === 'partner_agreement');
}
const trackingKey = (row: AffiliateBookingRow) => `${row.platform}:${row.platformOrderId || row.id}`;

async function scanPreference(id: number, batch: number, kind: PartnerNotificationKind) {
  await sequelize.transaction(async transaction => {
    const preference = await PartnerNotificationPreference.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE, skipLocked: true });
    if (!preference) return;
    if (!await activeRecipient(preference, transaction)) {
      await preference.update({ trackingBookings: false, integrationBookings: false, paymentsReceived: false, enabledSince: {} }, { transaction });
      return;
    }
    const state = { ...preference.scanState };
    if (kind === 'integrationBookings' && preference.integrationBookings && preference.enabledSince.integrationBookings) {
      const events = await PartnerEvent.findAll({ where: { partnerId: preference.partnerId, type: 'booking.confirmed', createdAt: { [Op.gte]: new Date(preference.enabledSince.integrationBookings) }, id: { [Op.gt]: state.integrationBookings?.id ?? 0 } }, order: [['id', 'ASC']], limit: batch, transaction });
      for (const event of events) {
        state.integrationBookings = { id: event.id };
        const sale = event.bookingId ? await PartnerBooking.findOne({ where: { id: event.bookingId, partnerId: preference.partnerId, status: 'confirmed' }, transaction }) : null;
        if (!sale) continue;
        const items = (sale.selection as { items?: Array<{ productId: number; experienceDate: string; experienceTime?: string; quantity: number }> }).items ?? [];
        const products = items.length ? await Product.findAll({ where: { id: { [Op.in]: items.map(item => item.productId) } }, attributes: ['id', 'name'], transaction }) : [];
        await enqueue(preference, 'integrationBookings', `integration:${sale.id}`, { sourceType: 'integration', sourceId: sale.id, reference: sale.externalReference, source: 'Integration Bookings', experiences: items.map(item => ({ name: products.find(p => p.id === item.productId)?.name ?? 'Experience', date: item.experienceDate, time: item.experienceTime, guests: item.quantity })) }, transaction);
      }
    }
    if (kind === 'trackingBookings' && preference.trackingBookings && preference.enabledSince.trackingBookings) {
      const since = new Date(preference.enabledSince.trackingBookings), cursor = state.trackingBookings ?? { time: since.toISOString(), id: 0 };
      const changed = await Booking.findAll({ where: { createdAt: { [Op.gte]: since }, sourceReceivedAt: { [Op.gte]: since },
        [Op.or]: [{ updatedAt: { [Op.gt]: new Date(cursor.time!) } }, { updatedAt: new Date(cursor.time!), id: { [Op.gt]: cursor.id } }] }, attributes: ['id', 'updatedAt', 'sourceReceivedAt'], order: [['updatedAt', 'ASC'], ['id', 'ASC']], limit: batch, transaction });
      if (changed.length) {
        const start = dayjs(new Date(Math.min(...changed.map(row => row.sourceReceivedAt!.getTime())))).tz('Europe/Warsaw').format('YYYY-MM-DD');
        const rows = await trackingRows(preference, start, dayjs().tz('Europe/Warsaw').format('YYYY-MM-DD'), transaction);
        const ids = new Set(changed.map(row => row.id)), grouped = new Set(rows.filter(row => ids.has(row.id)).map(trackingKey));
        for (const key of grouped) {
          const lines = rows.filter(row => trackingKey(row) === key), first = lines[0];
          if (!first) continue;
          await enqueue(preference, 'trackingBookings', `tracking:${key}`, { sourceType: 'tracking', sourceId: first.id, bookingIds: lines.map(row => row.id), sourceDate: start, reference: first.platformBookingId, source: 'Affiliate Links Bookings', experiences: lines.map(row => ({ name: row.productName ?? 'Experience', date: row.experienceDate ?? '', guests: row.partySizeTotal })) }, transaction);
        }
        const last = changed[changed.length - 1]; state.trackingBookings = { time: last.updatedAt.toISOString(), id: last.id };
      }
    }
    if (kind === 'paymentsReceived' && preference.paymentsReceived && preference.enabledSince.paymentsReceived) {
      const since = new Date(preference.enabledSince.paymentsReceived);
      const events = await PartnerEvent.findAll({ where: { partnerId: preference.partnerId, type: { [Op.in]: ['commission.transferred', 'settlement.recorded', 'settlement.returned'] }, createdAt: { [Op.gte]: since }, id: { [Op.gt]: state.paymentsReceived?.id ?? 0 } }, order: [['id', 'ASC']], limit: batch, transaction });
      for (const event of events) {
        state.paymentsReceived = { id: event.id };
        if (!isOutgoingPartnerPayment(event)) continue;
        const key = event.type === 'commission.transferred' && event.data.transferId ? `transfer:${String(event.data.transferId)}` : `event:${event.id}`;
        await enqueue(preference, 'paymentsReceived', key, { sourceType: 'event', sourceId: event.id, reference: String(event.data.reference || event.data.transferId || `Payment #${event.id}`), source: event.type === 'commission.transferred' ? 'Stripe Connect commission transfer' : 'Recorded partner payment', amount: Number(event.data.amount), currency: 'PLN', paidDate: String(event.data.paidDate || dayjs(event.createdAt).tz('Europe/Warsaw').format('YYYY-MM-DD')) }, transaction);
      }
      const link = await PartnerAffiliate.findOne({ where: { partnerId: preference.partnerId, userId: preference.userId }, transaction });
      if (link) {
        const payouts = await AffiliatePayoutLog.findAll({ where: { affiliateUserId: preference.userId, createdAt: { [Op.gte]: since }, id: { [Op.gt]: state.affiliatePayouts?.id ?? 0 } }, order: [['id', 'ASC']], limit: batch, transaction });
        for (const payout of payouts) {
          state.affiliatePayouts = { id: payout.id };
          if (payout.amountMinor <= 0) continue;
          await enqueue(preference, 'paymentsReceived', `affiliate:${payout.id}`, { sourceType: 'affiliate', sourceId: payout.id, reference: `Payout #${payout.id}`, source: 'Tracking link commission payment', amount: payout.amountMinor / 100, currency: payout.currencyCode, paidDate: payout.paidDate }, transaction);
        }
      }
    }
    await preference.update({ scanState: state }, { transaction });
  });
}

async function sourceStillValid(preference: PartnerNotificationPreference, payload: Payload) {
  if (payload.sourceType === 'integration') return !!await PartnerBooking.findOne({ where: { id: payload.sourceId, partnerId: preference.partnerId, status: 'confirmed' }, attributes: ['id'] });
  if (payload.sourceType === 'event') { const event = await PartnerEvent.findOne({ where: { id: payload.sourceId, partnerId: preference.partnerId } }); return !!event && isOutgoingPartnerPayment(event); }
  if (payload.sourceType === 'affiliate') {
    const link = await PartnerAffiliate.findOne({ where: { partnerId: preference.partnerId, userId: preference.userId } });
    return !!link && !!await AffiliatePayoutLog.findOne({ where: { id: payload.sourceId, affiliateUserId: preference.userId } });
  }
  const rows = await trackingRows(preference, payload.sourceDate!, dayjs().tz('Europe/Warsaw').format('YYYY-MM-DD'));
  return !!payload.bookingIds?.length && payload.bookingIds.every(id => rows.some(row => row.id === id));
}

async function deliver(id: number, baseUrl: string) {
  const candidate = await PartnerEmailNotification.findByPk(id, { attributes: ['id', 'preferenceId'] });
  if (!candidate) return;
  const claim = await sequelize.transaction(async transaction => {
    // Match preference-save lock order: preference first, then its pending rows.
    const preference = await PartnerNotificationPreference.findByPk(candidate.preferenceId, { transaction, lock: transaction.LOCK.UPDATE, skipLocked: true });
    if (!preference) return null;
    const row = await PartnerEmailNotification.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE, skipLocked: true });
    if (!row || row.status !== 'pending' || row.preferenceId !== preference.id) return null;
    const recipient = await activeRecipient(preference, transaction);
    if (!recipient || !preference[row.kind] || !preference.enabledSince[row.kind] || new Date(preference.enabledSince[row.kind]) > row.createdAt) {
      await row.update({ status: 'skipped', failureReason: 'Notification preference or partner access is no longer active.' }, { transaction }); return null;
    }
    await row.update({ status: 'sending', attemptedAt: new Date() }, { transaction });
    return { row, preference, ...recipient };
  });
  if (!claim) return;
  const { row, preference, user } = claim;
  let deliveryAttempted = false;
  try {
    const payload = row.payload as Payload;
    if (!await sourceStillValid(preference, payload)) { await row.update({ status: 'skipped', failureReason: 'The booking or payment is no longer eligible.' }); return; }
    const email = partnerNotificationEmail(row.kind, payload, user.firstName || 'there', preference.partnerId, baseUrl);
    deliveryAttempted = true;
    const sent = await sendMessage({ to: preference.secondaryEmail || user.email, ...email, singleAttempt: true, returnAccountReference: true, rfcMessageId: `<partner-notification-${row.id}@omni-lodge.com>` });
    if (!sent.id) throw new Error('No provider confirmation');
    await row.update({ status: 'sent', sentAt: new Date(), providerId: sent.id, failureReason: null });
  } catch {
    await PartnerEmailNotification.update({ status: deliveryAttempted ? 'unknown' : 'pending', failureReason: deliveryAttempted ? 'Delivery needs review. No automatic resend was attempted.' : 'Source verification temporarily unavailable. Delivery remains queued.' }, { where: { id: row.id, status: 'sending' } });
    logger.warn(`[partners] Notification ${row.id} ${deliveryAttempted ? 'needs delivery review' : 'awaits source verification'}.`);
  }
}

export async function processPartnerNotifications(): Promise<void> {
  if (running || process.env.DISABLE_BACKGROUND_JOBS === 'true' || isOutboundEmailDisabled()) return;
  running = true;
  try {
    const config = await loadPartnerConfig(false);
    if (!config.emailNotificationsEnabled) return;
    await PartnerEmailNotification.update({ status: 'unknown', failureReason: 'Email send was interrupted. Review delivery before resending.' }, { where: { status: 'sending', attemptedAt: { [Op.lt]: new Date(Date.now() - config.emailSendReviewMinutes * 60000) } } });
    const preferences = await PartnerNotificationPreference.findAll({ where: { id: { [Op.gt]: preferenceCursor }, [Op.or]: partnerNotificationKinds.map(kind => ({ [kind]: true })) }, order: [['id', 'ASC']], limit: config.emailBatchSize });
    for (const row of preferences) {
      preferenceCursor = row.id;
      for (const kind of partnerNotificationKinds) if (row[kind]) {
        try { await scanPreference(row.id, config.emailSourceBatchSize, kind); } catch { logger.warn(`[partners] Notification source scan ${row.id}/${kind} will resume on the next pass.`); }
      }
    }
    if (preferences.length < config.emailBatchSize) preferenceCursor = 0;
    const due = await PartnerEmailNotification.findAll({ where: { status: 'pending' }, order: [['id', 'ASC']], limit: config.emailBatchSize });
    for (const row of due) { try { await deliver(row.id, config.baseUrl); } catch { logger.warn(`[partners] Notification ${row.id} awaits processing.`); } }
  } finally { running = false; }
}
