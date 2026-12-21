import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { Op, type WhereOptions } from 'sequelize';
import HttpError from '../errors/HttpError.js';

dayjs.extend(utc);
dayjs.extend(timezone);

export type CounterDeparture = {
  date: string;
  productId?: number | null;
  departureTime?: string | null;
  departureTimeZone?: string | null;
};

export function normalizeCounterDepartureTime(value: unknown): string | null {
  if (value == null || value === '') return null;
  if (typeof value !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim())) {
    throw new HttpError(400, 'Select a departure time in HH:mm format.');
  }
  return value.trim();
}

export function configuredCounterDepartures(config: Record<string, unknown> | null | undefined): string[] {
  const values = [...(Array.isArray(config?.startTimes) ? config.startTimes : []), config?.defaultStartTime];
  return [...new Set(values.filter((value): value is string => typeof value === 'string'
    && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.trim())).map(value => value.trim()))].sort();
}

export function counterDepartureTimeZone(config: Record<string, unknown> | null | undefined, fallback: string): string {
  const zone = typeof config?.timeZone === 'string' && config.timeZone.trim() ? config.timeZone.trim() : fallback;
  try { new Intl.DateTimeFormat('en', { timeZone: zone }).format(); }
  catch { throw new HttpError(400, 'The product departure timezone is invalid.'); }
  return zone;
}

export function counterDepartureWindow(counter: CounterDeparture): { start: Date; end: Date } | null {
  if (!counter.departureTime) return null;
  const time = normalizeCounterDepartureTime(counter.departureTime)!;
  if (!counter.departureTimeZone) throw new HttpError(409, 'This departure counter has no timezone.');
  const key = `${String(counter.date).slice(0, 10)} ${time}`;
  const start = dayjs.tz(key, counter.departureTimeZone);
  if (!start.isValid() || start.format('YYYY-MM-DD HH:mm') !== key) {
    throw new HttpError(400, 'This departure time does not exist on the selected date in the product timezone.');
  }
  return { start: start.toDate(), end: start.add(1, 'minute').toDate() };
}

/** Use this for every booking/order-item read or write belonging to a counter. */
export function counterBookingWhere(counter: CounterDeparture, extra: WhereOptions = {}): WhereOptions {
  const window = counterDepartureWindow(counter);
  return {
    ...extra,
    experienceDate: counter.date,
    ...(counter.productId !== undefined ? { productId: counter.productId ?? null } : {}),
    ...(window ? { [Op.and]: [extra, { experienceStartAt: { [Op.gte]: window.start, [Op.lt]: window.end } }] } : {}),
  };
}

export function bookingMatchesCounterDeparture(counter: CounterDeparture,
  booking: { experienceDate?: string | null; productId?: number | null; experienceStartAt?: Date | string | null }): boolean {
  if (String(booking.experienceDate ?? '').slice(0, 10) !== String(counter.date).slice(0, 10)) return false;
  if (counter.productId != null && Number(booking.productId) !== Number(counter.productId)) return false;
  const window = counterDepartureWindow(counter);
  if (!window) return true;
  if (!booking.experienceStartAt) return false;
  const instant = new Date(booking.experienceStartAt).getTime();
  return Number.isFinite(instant) && instant >= window.start.getTime() && instant < window.end.getTime();
}

export function counterScopesOverlap(left: CounterDeparture, right: CounterDeparture): boolean {
  return left.date === right.date && left.productId === right.productId
    && (!left.departureTime || !right.departureTime || left.departureTime === right.departureTime);
}
