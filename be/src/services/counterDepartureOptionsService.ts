import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { Op, type Transaction } from 'sequelize';
import Booking from '../models/Booking.js';
import Product from '../models/Product.js';
import HttpError from '../errors/HttpError.js';
import { excludeMergedBookings } from './bookings/canonicalBookingScope.js';
import { configuredCounterDepartures, counterDepartureTimeZone } from './counterDepartureScope.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';

dayjs.extend(utc);
dayjs.extend(timezone);

export async function getCounterDepartureOptions(date: string, productId: number, options?: { transaction: Transaction; fallbackTimeZone: string; lockSources?: boolean }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || dayjs(date).format('YYYY-MM-DD') !== date) {
    throw new HttpError(400, 'Choose a valid counter date.');
  }
  if (!Number.isSafeInteger(productId) || productId < 1) throw new HttpError(400, 'Select a product.');
  const product = await Product.findByPk(productId, options ? { transaction: options.transaction, ...(options.lockSources ? { lock: options.transaction.LOCK.SHARE } : {}) } : undefined);
  if (!product || product.status === false) throw new HttpError(400, 'Invalid product.');
  if (!options) await refreshConfigCacheKeys(['COUNTER_DEFAULT_TIMEZONE']);
  const timeZone = counterDepartureTimeZone(product.storefrontConfig, options ? options.fallbackTimeZone : String(getConfigValue('COUNTER_DEFAULT_TIMEZONE') || 'Europe/Warsaw'));
  const configuredTimes = configuredCounterDepartures(product.storefrontConfig);
  const bookings = await Booking.findAll({
    where: excludeMergedBookings({ experienceDate: date, productId,
      status: { [Op.in]: ['pending', 'confirmed', 'amended', 'completed', 'rebooked', 'no_show'] } }),
    attributes: ['experienceStartAt'],
    ...(options ? { transaction: options.transaction, ...(options.lockSources ? { lock: options.transaction.LOCK.SHARE } : {}) } : {}),
  });
  const bookedTimes = new Set<string>();
  let missingTimeBookings = 0;
  for (const booking of bookings) {
    if (!booking.experienceStartAt) { missingTimeBookings += 1; continue; }
    const start = dayjs(booking.experienceStartAt).tz(timeZone);
    if (!start.isValid() || start.format('YYYY-MM-DD') !== date) { missingTimeBookings += 1; continue; }
    bookedTimes.add(start.format('HH:mm'));
  }
  return { date, productId, timeZone, configuredTimes, bookedTimes: [...bookedTimes].sort(),
    times: [...new Set([...configuredTimes, ...bookedTimes])].sort(), missingTimeBookings };
}
