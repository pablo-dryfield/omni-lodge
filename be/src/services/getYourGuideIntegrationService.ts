import { randomUUID } from 'node:crypto';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { Op, type Transaction } from 'sequelize';
import database from '../config/database.js';
import { GYG_CURRENCIES, parseGygProductMappings, type GygApiMode, type GygProductMapping } from '../config/getYourGuideApiConfig.js';
import Booking from '../models/Booking.js';
import BookingEvent from '../models/BookingEvent.js';
import Channel from '../models/Channel.js';
import Product from '../models/Product.js';
import GetYourGuideReservation from '../models/GetYourGuideReservation.js';
import HttpError from '../errors/HttpError.js';
import { suppressPreparedUpgradeProviderReplay } from './bookings/preparedBookingUpgradeService.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { evaluateStorefrontAvailability } from './storefrontAvailabilityService.js';
import { defaultBookingPickup } from './bookings/bookingPickupPolicy.js';
import { applyAutomaticBookingReassignmentRules } from './bookings/bookingReassignmentRulesService.js';
import type { GygAvailabilityItem } from './getYourGuideOutboundService.js';
import { projectGygAddons, syncGygBookingAddons } from './getYourGuideAddonService.js';

dayjs.extend(utc);
dayjs.extend(timezone);

type Operation = 'reserve' | 'upsert' | 'cancel' | 'cancel-reservation';
type Items = Array<{ category: string; count: number }>;
type IngestResult = { booking: Booking | null; bookingReference: string | null; reservationReference: string | null; reservationExpiration: string | null };
const PLATFORM = 'getyourguide';
const fail = (code: string, message: string, details = {}): never => { throw new HttpError(400, message, { errorCode: code, ...details }); };
const object = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown): string => typeof value === 'string' ? value.trim() : '';
const reference = (value: unknown, name: string, max = 192): string => {
  const result = text(value);
  if (!result || result.length > max) return fail('VALIDATION_FAILURE', `Missing or invalid ${name}`);
  return result;
};
const newReference = (prefix: string) => `${prefix}${randomUUID().replace(/-/g, '').slice(0, 22)}`;
const utcOffset = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, '+00:00');
const mappingKey = (mode: GygApiMode) => mode === 'test' ? 'GYG_API_TEST_PRODUCT_MAPPINGS' : 'GYG_API_PRODUCT_MAPPINGS';

export async function getGygMappings(mode: GygApiMode = 'prod'): Promise<GygProductMapping[]> {
  await refreshConfigCacheKeys([mappingKey(mode), 'GETYOURGUIDE_TIMEZONE', 'GYG_API_RESERVATION_MINUTES']);
  return parseGygProductMappings(getConfigValue(mappingKey(mode)) ?? '[]');
}
const timeZone = () => String(getConfigValue('GETYOURGUIDE_TIMEZONE') || 'Europe/Warsaw');
const parseTimestamp = (value: unknown): Date => {
  const input = text(value);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(input)) return fail('VALIDATION_FAILURE', 'dateTime must include an ISO date, time and UTC offset');
  const date = new Date(input);
  if (!Number.isFinite(date.getTime()) || !dayjs(input.slice(0, 10)).isValid() || dayjs(input.slice(0, 10)).format('YYYY-MM-DD') !== input.slice(0, 10)) return fail('VALIDATION_FAILURE', 'Invalid dateTime');
  return date;
};
const readItems = (input: unknown, mapping?: GygProductMapping): Items => {
  if (!Array.isArray(input) || !input.length || input.length > 100) return fail('VALIDATION_FAILURE', 'bookingItems are required');
  const counts = new Map<string, number>();
  for (const raw of input) {
    const item = object(raw), category = text(item.category);
    if (mapping && !mapping.categories.includes(category as never)) return fail('INVALID_TICKET_CATEGORY', 'Unsupported ticket category', { ticketCategory: category });
    if (typeof item.count !== 'number' || !Number.isInteger(item.count) || item.count < 1 || item.count > 5000) return fail('VALIDATION_FAILURE', 'Ticket counts must be positive integers');
    counts.set(category, (counts.get(category) ?? 0) + item.count);
  }
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  if (mapping && (total > mapping.maxParticipants || total < (mapping.minParticipants ?? 1))) return fail('INVALID_PARTICIPANTS_CONFIGURATION', 'Participants configuration is not supported', { participantsConfiguration: { min: mapping.minParticipants ?? 1, max: mapping.maxParticipants } });
  for (const [c, count] of counts) {
    const definition = mapping?.categoryDefinitions?.find(d => d.category === c);
    if (definition && (count < definition.minTicketAmount || count > definition.maxTicketAmount)) return fail('INVALID_PARTICIPANTS_CONFIGURATION', 'Ticket count is outside its configured category bounds');
  }
  return [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([category, count]) => ({ category, count }));
};
const totalItems = (items: Items) => items.reduce((sum, item) => sum + item.count, 0);
const sameItems = (a: Items, b: Items) => a.length === b.length && a.every(item => b.some(other => other.category === item.category && other.count === item.count));

async function productMapping(externalProductId: string, mode: GygApiMode, transaction?: Transaction) {
  const mapping = (await getGygMappings(mode)).find((m) => m.externalProductId === externalProductId);
  if (!mapping) return fail('INVALID_PRODUCT', 'This GetYourGuide option is not configured', { productId: externalProductId });
  const product = await Product.findByPk(mapping.productId, { transaction });
  if (!product?.status) return fail('INVALID_PRODUCT', 'This product is unavailable', { productId: externalProductId });
  return { mapping, product };
}

/** Also taken by email ingestion before a canonical booking exists. */
export async function lockGygBookingIdentity(gygReference: string, transaction: Transaction): Promise<void> {
  await database.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `gyg:booking:${gygReference}` }, transaction });
}
const lockInventory = async (productId: number, transaction: Transaction) => {
  await database.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `gyg:inventory:${productId}` }, transaction });
};

/** Amendment holds and the existing booking consume the greater quantity for the same departure. */
async function usedPlaces(productId: number, from: Date, to: Date, mode: GygApiMode, transaction?: Transaction, excludeGyg?: string) {
  const [bookings, holds] = await Promise.all([
    mode === 'prod' ? Booking.findAll({ where: { productId, experienceStartAt: { [Op.between]: [from, to] }, status: { [Op.ne]: 'cancelled' } }, transaction }) : Promise.resolve([]),
    GetYourGuideReservation.findAll({ where: { mode, productId, departureAt: { [Op.between]: [from, to] }, status: { [Op.in]: mode === 'test' ? ['held', 'confirmed'] : ['held'] }, [Op.or]: [{ status: 'confirmed' }, { expiresAt: { [Op.gt]: new Date() } }] }, transaction }),
  ]);
  const usage = new Map<string, Map<string, number>>();
  const add = (departure: Date, key: string, count: number) => {
    const slot = departure.toISOString(), entries = usage.get(slot) ?? new Map<string, number>();
    entries.set(key, Math.max(entries.get(key) ?? 0, count)); usage.set(slot, entries);
  };
  for (const b of bookings) {
    if (!b.experienceStartAt || (b.platform === PLATFORM && b.platformBookingId === excludeGyg)) continue;
    add(new Date(b.experienceStartAt), b.platform === PLATFORM ? `gyg:${b.platformBookingId}` : `booking:${b.id}`, Number(b.partySizeTotal ?? (Number(b.partySizeAdults ?? 0) + Number(b.partySizeChildren ?? 0))));
  }
  for (const h of holds) {
    if (h.gygBookingReference === excludeGyg) continue;
    add(new Date(h.departureAt), `gyg:${h.gygBookingReference}`, h.participants);
  }
  return new Map([...usage].map(([slot, entries]) => [slot, [...entries.values()].reduce((sum, n) => sum + n, 0)]));
}

function departureRules(mapping: GygProductMapping, product: Product, departure: Date, now = new Date()) {
  const local = dayjs(departure).tz(timeZone()), date = local.format('YYYY-MM-DD'), time = local.format('HH:mm');
  const evaluated = evaluateStorefrontAvailability(product.storefrontConfig ?? {}, { experienceDate: date, experienceTime: time, now });
  const cutoffMinutes = Math.max(mapping.cutoffMinutes, evaluated.cutoffMinutes);
  return {
    available: mapping.startTimes.includes(time) && local.second() === 0 && local.millisecond() === 0 && mapping.weekdays.includes(local.day() || 7) && evaluated.available && departure.getTime() > now.getTime() + cutoffMinutes * 60000,
    cutoffMinutes,
  };
}

export async function getGetYourGuideAvailabilities(query: Record<string, unknown>, mode: GygApiMode = 'prod') {
  const externalProductId = reference(query.productId, 'productId');
  const { mapping, product } = await productMapping(externalProductId, mode);
  const from = parseTimestamp(query.fromDateTime), to = parseTimestamp(query.toDateTime);
  if (to < from || to.getTime() - from.getTime() > 366 * 86400000) return fail('VALIDATION_FAILURE', 'Availability window must be ordered and no longer than 366 days');
  const used = await usedPlaces(mapping.productId, from, to, mode);
  const availabilities: Array<GygAvailabilityItem & { productId: string; cutoffSeconds: number }> = [];
  let date = dayjs(from).tz(timeZone()).format('YYYY-MM-DD');
  const end = dayjs(to).tz(timeZone()).format('YYYY-MM-DD');
  while (date <= end) {
    for (const time of mapping.startTimes) {
      const local = dayjs.tz(`${date} ${time}`, timeZone()), departure = local.toDate();
      if (local.format('HH:mm') !== time || departure < from || departure > to) continue;
      const rules = departureRules(mapping, product, departure);
      if (!rules.available) continue;
      const vacancies = Math.max(0, mapping.capacity - (used.get(departure.toISOString()) ?? 0));
      availabilities.push({
        productId: externalProductId, dateTime: local.format('YYYY-MM-DDTHH:mm:ssZ'),
        ...(mapping.availabilityMode === 'byCategory' ? { vacanciesByCategory: mapping.categories.map(category => ({ category, vacancies })) } : { vacancies }),
        cutoffSeconds: rules.cutoffMinutes * 60,
        ...(mapping.priceMode === 'flat' ? { currency: mapping.currency, pricesByCategory: { retailPrices: mapping.prices! } } : {}),
        ...(mapping.priceMode === 'tiered' ? { currency: mapping.currency, tieredPricesByCategory: { retailPrices: mapping.tieredPrices! } } : {}),
      });
    }
    date = dayjs(`${date}T12:00:00`).add(1, 'day').format('YYYY-MM-DD');
  }
  return { productId: externalProductId, productName: product.name, timezone: timeZone(), availabilities };
}

/** Bad retail-price metadata must never reject a paid booking. */
function retailTotal(items: unknown, currency: string): string | null {
  try {
    if (!GYG_CURRENCIES.has(currency) || !Array.isArray(items) || !items.length) return null;
    const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
    let total = 0;
    for (const item of items) {
      const r = object(item);
      if (!Number.isSafeInteger(r.retailPrice) || Number(r.retailPrice) < 0 || !Number.isSafeInteger(r.count)) return null;
      total += Number(r.retailPrice) * Number(r.count);
    }
    const amount = total / 10 ** digits;
    return Number.isSafeInteger(total) && amount <= 9999999999.99 ? amount.toFixed(2) : null;
  } catch { return null; }
}
const resultFor = (hold: GetYourGuideReservation, booking: Booking | null = null): IngestResult => ({ booking, bookingReference: hold.bookingReference, reservationReference: hold.reservationReference, reservationExpiration: utcOffset(new Date(hold.expiresAt)) });

export async function ingestGetYourGuidePayload(payload: unknown, options: { operation?: Operation; requestedPlatformBookingId?: string | null; mode?: GygApiMode } = {}): Promise<IngestResult> {
  const data = object(object(payload).data), operation = options.operation ?? 'upsert', mode = options.mode ?? 'prod';
  const gygReference = reference(data.gygBookingReference, 'gygBookingReference');
  if (options.requestedPlatformBookingId && options.requestedPlatformBookingId !== gygReference) return fail('VALIDATION_FAILURE', 'URL and body booking references do not match');
  return database.transaction(async (transaction) => {
    await lockGygBookingIdentity(gygReference, transaction);
    if (operation === 'cancel' || operation === 'cancel-reservation') {
      const referenceKey = operation === 'cancel' ? 'bookingReference' : 'reservationReference';
      const requestedReference = reference(data[referenceKey], referenceKey, 25);
      const hold = await GetYourGuideReservation.findOne({ where: { mode, gygBookingReference: gygReference, [referenceKey]: requestedReference }, transaction, lock: true });
      if (!hold) return fail(operation === 'cancel' ? 'INVALID_BOOKING' : 'INVALID_RESERVATION', 'Unknown supplier reference');
      if (operation === 'cancel' && reference(data.productId, 'productId') !== hold.externalProductId) return fail('INVALID_BOOKING', 'Product and booking reference do not match');
      if (operation === 'cancel-reservation' && hold.status === 'confirmed') return resultFor(hold);
      if (hold.status === 'cancelled') return resultFor(hold);
      let booking: Booking | null = null;
      if (operation === 'cancel' && mode === 'prod' && hold.bookingId) {
        booking = await Booking.findOne({ where: { id: hold.bookingId, platform: PLATFORM, platformBookingId: gygReference }, transaction, lock: true });
        // Amendments cancel the old version AFTER confirming its replacement.
        if (booking?.platformOrderId === hold.bookingReference) {
          await suppressPreparedUpgradeProviderReplay(booking, new Date(), transaction);
          await booking.update({ status: 'cancelled', cancelledAt: new Date(), statusChangedAt: new Date(), processedAt: new Date() }, { transaction });
          await BookingEvent.create({ bookingId: booking.id, platform: PLATFORM, eventType: 'cancelled', statusAfter: 'cancelled', occurredAt: new Date(), processedAt: new Date(), eventPayload: { source: 'getyourguide-api', operation, bookingReference: hold.bookingReference } } as never, { transaction });
        }
      }
      await hold.update({ status: 'cancelled' }, { transaction });
      return resultFor(hold, booking);
    }
    const externalProductId = reference(data.productId, 'productId');
    const departure = parseTimestamp(data.dateTime);
    if (operation === 'reserve') {
      const { mapping, product } = await productMapping(externalProductId, mode, transaction);
      const items = readItems(data.bookingItems, mapping), participants = totalItems(items);
      await lockInventory(mapping.productId, transaction);
      const previous = await GetYourGuideReservation.findAll({ where: { mode, gygBookingReference: gygReference, status: { [Op.in]: ['held', 'confirmed'] } }, transaction, order: [['id', 'DESC']], lock: true });
      const same = previous.find((h, index) => h.externalProductId === externalProductId && new Date(h.departureAt).getTime() === departure.getTime() && sameItems(h.bookingItems, items) && ((h.status === 'confirmed' && index === 0) || (h.status === 'held' && new Date(h.expiresAt) > new Date())));
      if (same) return resultFor(same);
      if (!departureRules(mapping, product, departure).available) return fail('NO_AVAILABILITY', 'This departure is unavailable or past its cutoff');
      const used = await usedPlaces(mapping.productId, departure, departure, mode, transaction, gygReference);
      if ((used.get(departure.toISOString()) ?? 0) + participants > mapping.capacity) return fail('NO_AVAILABILITY', 'Not enough guest places');
      const minutes = Math.max(60, Math.min(180, Number(getConfigValue('GYG_API_RESERVATION_MINUTES')) || 60));
      const hold = await GetYourGuideReservation.create({ mode, externalProductId, productId: mapping.productId, gygBookingReference: gygReference, reservationReference: newReference('res'), bookingReference: null, bookingId: null, status: 'held', departureAt: departure, participants, bookingItems: items, expiresAt: new Date(Date.now() + minutes * 60000) } as never, { transaction });
      return resultFor(hold);
    }
    const reservationReference = reference(data.reservationReference, 'reservationReference', 25);
    const hold = await GetYourGuideReservation.findOne({ where: { mode, gygBookingReference: gygReference, reservationReference }, transaction, lock: true });
    if (!hold || hold.externalProductId !== externalProductId) return fail('INVALID_RESERVATION', 'Unknown reservation for this product and booking');
    const items = readItems(data.bookingItems);
    if (new Date(hold.departureAt).getTime() !== departure.getTime() || !sameItems(hold.bookingItems, items)) return fail('INVALID_RESERVATION', 'Booking must match its reserved departure and tickets');
    if (hold.bookingReference) {
      const booking = mode === 'prod' && hold.bookingId ? await Booking.findOne({ where: { id: hold.bookingId }, transaction }) : null;
      return resultFor(hold, booking);
    }
    if (hold.status !== 'held' || new Date(hold.expiresAt) <= new Date()) return fail('INVALID_RESERVATION', 'Reservation expired or was cancelled');
    const product = await Product.findByPk(hold.productId, { transaction });
    if (!product) return fail('INVALID_RESERVATION', 'Reserved product is unavailable');
    const bookingReference = newReference('bk');
    let booking: Booking | null = null;
    if (mode === 'prod') {
      booking = await Booking.findOne({ where: { platform: PLATFORM, platformBookingId: gygReference }, transaction, lock: true });
      const lead = object(Array.isArray(data.travelers) ? data.travelers[0] : null);
      await refreshConfigCacheKeys(['BOOKING_PLATFORM_CHANNEL_MAP']);
      let channelName = 'GetYourGuide';
      try {
        const configured = object(JSON.parse(String(getConfigValue('BOOKING_PLATFORM_CHANNEL_MAP') || '{}')));
        channelName = text(configured.getyourguide) || channelName;
      } catch { /* The existing default is safe when no channel map is configured. */ }
      const channel = await Channel.findOne({ where: { name: channelName }, transaction });
      if (!channel) throw new HttpError(503, 'GetYourGuide channel is not configured');
      const currency = text(data.currency).toUpperCase(), ticketsTotal = retailTotal(data.bookingItems, currency), now = new Date();
      const { mapping } = await productMapping(externalProductId, mode, transaction);
      const extras = await projectGygAddons(data.addonItems, mapping, currency, transaction);
      const total = ticketsTotal !== null && extras.amount !== null ? Number(ticketsTotal) + Number(extras.amount) : null;
      const gross = total !== null && Number.isFinite(total) && total <= 9999999999.99 ? total.toFixed(2) : null;
      const children = items.filter((item) => ['CHILD', 'INFANT'].includes(item.category)).reduce((sum, item) => sum + item.count, 0);
      const patch = {
        channelId: channel.id, productId: product.id, productName: product.name,
        partySizeTotal: hold.participants, partySizeAdults: hold.participants - children, partySizeChildren: children,
        experienceDate: dayjs(departure).tz(timeZone()).format('YYYY-MM-DD'), experienceStartAt: departure,
        ...(text(lead.firstName) ? { guestFirstName: text(lead.firstName).slice(0, 255) } : {}),
        ...(text(lead.lastName) ? { guestLastName: text(lead.lastName).slice(0, 255) } : {}),
        ...(text(lead.email) && text(lead.email).length <= 320 ? { guestEmail: text(lead.email) } : {}),
        ...(text(lead.phoneNumber) && text(lead.phoneNumber).length <= 64 ? { guestPhone: text(lead.phoneNumber) } : {}),
        ...(text(data.travelerHotel) ? { hotelName: text(data.travelerHotel).slice(0, 255) } : {}),
        ...(text(data.comment) ? { notes: text(data.comment) } : {}),
        ...(!booking?.pickupLocation ? { pickupLocation: defaultBookingPickup(product.storefrontConfig) } : {}),
        addonsSnapshot: extras.snapshot, addonsAmount: extras.amount,
        ...(GYG_CURRENCIES.has(currency) ? { currency } : {}),
        baseAmount: ticketsTotal, priceGross: gross,
        ...(booking && (gross === null || booking.currency !== currency || Number(booking.priceGross) !== Number(gross)) ? { priceNet: null, commissionAmount: null } : {}),
      };
      const reassignment = await applyAutomaticBookingReassignmentRules({ platform: PLATFORM, productId: booking?.productId ?? null, productName: booking?.productName ?? null, experienceDate: booking?.experienceDate ?? null, experienceStartAt: booking?.experienceStartAt ?? null }, patch, { transaction, timezoneName: timeZone() });
      const values = { ...reassignment.patch, platformOrderId: bookingReference, status: booking ? 'amended' as const : 'confirmed' as const, paymentStatus: 'paid' as const, cancelledAt: null, statusChangedAt: now, processedAt: now, sourceReceivedAt: now };
      const eventType = booking ? 'amended' : 'created';
      if (booking) {
        await suppressPreparedUpgradeProviderReplay(booking, now, transaction);
        await booking.update(values as Partial<Booking>, { transaction });
      }
      else booking = await Booking.create({ platform: PLATFORM, platformBookingId: gygReference, attendanceStatus: 'pending', ...values } as never, { transaction });
      await syncGygBookingAddons(booking.id, extras.snapshot.addons, currency, transaction);
      const sizeAddons = (mapping.addons ?? []).filter(a => a.fulfillment === 'size-follow-up').map(a => a.addonId);
      if (sizeAddons.length) await (await import('./messageCenter/tshirtSizes.js')).registerTshirtSizeRequests(booking, sizeAddons, transaction);
      await BookingEvent.create({ bookingId: booking.id, platform: PLATFORM, eventType, statusAfter: booking.status, occurredAt: now, processedAt: now, eventPayload: { source: 'getyourguide-api', operation, bookingReference, reservationReference, rawPayload: payload, retailPriceAvailable: gross !== null } } as never, { transaction });
    }
    await hold.update({ status: 'confirmed', bookingReference, bookingId: booking?.id ?? null }, { transaction });
    return resultFor(hold, booking);
  });
}
export const fetchGetYourGuideBooking = async (platformBookingId: string): Promise<Booking | null> => Booking.findOne({ where: { platform: PLATFORM, platformBookingId } });
