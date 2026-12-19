import type { Transaction } from 'sequelize';
import database from '../../config/database.js';
import GetYourGuideReservation from '../../models/GetYourGuideReservation.js';
import { getConfigValue } from '../configService.js';

/** API and email deliveries serialize even if neither has created the canonical row yet. */
export async function lockGygEmailDelivery(platform: string, reference: string, transaction: Transaction): Promise<void> {
  if (platform !== 'getyourguide') return;
  const mappings = getConfigValue('GYG_API_PRODUCT_MAPPINGS');
  if (!mappings || (Array.isArray(mappings) ? mappings.length === 0 : String(mappings).trim() === '[]')) return;
  await database.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `gyg:booking:${reference}` }, transaction });
}

/** Keep email contents visible, but do not replay them over a booking owned by the API. */
export async function isGygApiOwnedBooking(booking: { platform: string; platformBookingId: string; platformOrderId: string | null }, transaction: Transaction): Promise<boolean> {
  if (booking.platform !== 'getyourguide' || !booking.platformOrderId?.startsWith('bk')) return false;
  return Boolean(await GetYourGuideReservation.findOne({ where: {
    mode: 'prod', gygBookingReference: booking.platformBookingId, bookingReference: booking.platformOrderId,
  }, transaction }));
}
