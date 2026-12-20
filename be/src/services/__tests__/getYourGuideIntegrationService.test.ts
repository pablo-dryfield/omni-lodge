jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn(async (run) => run({})), query: jest.fn() } }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findOne: jest.fn(), create: jest.fn(), findAll: jest.fn() } }));
jest.mock('../../models/BookingEvent.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../models/GetYourGuideReservation.js', () => ({ __esModule: true, default: { findOne: jest.fn(), findAll: jest.fn(), create: jest.fn() } }));
jest.mock('../../models/Channel.js', () => ({ __esModule: true, default: { findOne: jest.fn(async () => ({ id: 3 })) } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../getYourGuideAddonService.js', () => ({ projectGygAddons: jest.fn(async () => ({ snapshot: { addons: [] }, amount: '0.00', complete: true })), syncGygBookingAddons: jest.fn() }));
jest.mock('../bookings/bookingReassignmentRulesService.js', () => ({ applyAutomaticBookingReassignmentRules: jest.fn(async (_, patch) => ({ patch })) }));

import { Op } from 'sequelize';
import Booking from '../../models/Booking.js';
import BookingEvent from '../../models/BookingEvent.js';
import Product from '../../models/Product.js';
import Reservation from '../../models/GetYourGuideReservation.js';
import { getConfigValue } from '../configService.js';
import { ingestGetYourGuidePayload, getGetYourGuideAvailabilities } from '../getYourGuideIntegrationService.js';

type Row = Record<string, any>;
const request = () => ({ data: {
  productId: '28', dateTime: '2027-01-04T21:00:00+01:00',
  gygBookingReference: 'GYGCONTRACT01', reservationReference: 'res-contract',
  currency: 'PLN', bookingItems: [{ category: 'ADULT', count: 3, retailPrice: 12000 }],
  travelers: [{ firstName: 'Test', lastName: 'Guest', email: 'test@example.invalid', phoneNumber: '+48123456789' }], comment: '\n',
} });
let holds: Row[], bookings: Row[], mapping: Row;
const comparable = (v: any) => v instanceof Date ? v.getTime() : v;
function matches(row: Row, where: Row): boolean {
  return Reflect.ownKeys(where).every(key => {
    const condition = where[key as any];
    if (key === Op.or) return condition.some((part: Row) => matches(row, part));
    const value = comparable(row[key as any]);
    if (condition && typeof condition === 'object' && !(condition instanceof Date)) {
      return Reflect.ownKeys(condition).every(op => {
        const expected = condition[op];
        if (op === Op.between) return value >= comparable(expected[0]) && value <= comparable(expected[1]);
        if (op === Op.in) return expected.includes(value);
        if (op === Op.ne) return value !== expected;
        if (op === Op.gt) return value > comparable(expected);
        throw new Error('Unrecognized query operator');
      });
    }
    return value === comparable(condition);
  });
}
const row = (values: Row, id: number) => {
  const r: Row = { id, ...values };
  r.update = jest.fn(async (patch: Row) => { Object.assign(r, patch); return r; });
  return r;
};
async function reserveThenBook(input = request(), mode: 'prod' | 'test' = 'prod') {
  const held = await ingestGetYourGuidePayload(input, { operation: 'reserve', mode });
  input.data.reservationReference = held.reservationReference!;
  return ingestGetYourGuidePayload(input, { operation: 'upsert', mode });
}
const availability = () => getGetYourGuideAvailabilities({ productId: '28', fromDateTime: '2027-01-04T00:00:00+01:00', toDateTime: '2027-01-04T23:59:59+01:00' });

describe('GetYourGuide official booking contract', () => {
  beforeEach(() => {
    jest.clearAllMocks(); jest.useFakeTimers().setSystemTime(new Date('2026-12-19T12:00:00Z'));
    holds = []; bookings = [];
    mapping = { externalProductId: '28', productId: 28, categories: ['ADULT'], startTimes: ['21:00'], capacity: 10, maxParticipants: 8, priceMode: 'manual' };
    (getConfigValue as jest.Mock).mockImplementation(key => key.includes('MAPPINGS') ? JSON.stringify([mapping]) : key.includes('TIMEZONE') ? 'Europe/Warsaw' : 60);
    (Product.findByPk as jest.Mock).mockResolvedValue({ id: 28, name: 'Pub Crawl', status: true, storefrontConfig: {} });
    (Booking.findOne as jest.Mock).mockImplementation(async ({ where }) => bookings.find(b => matches(b, where)) ?? null);
    (Booking.findAll as jest.Mock).mockImplementation(async ({ where }) => bookings.filter(b => matches(b, where)));
    (Booking.create as jest.Mock).mockImplementation(async values => { const b = row(values, bookings.length + 1); bookings.push(b); return b; });
    (Reservation.findOne as jest.Mock).mockImplementation(async ({ where }) => holds.find(h => matches(h, where)) ?? null);
    (Reservation.findAll as jest.Mock).mockImplementation(async ({ where, order }) => {
      const result = holds.filter(h => matches(h, where)); return order ? result.sort((a, b) => b.id - a.id) : result;
    });
    (Reservation.create as jest.Mock).mockImplementation(async values => { const h = row(values, holds.length + 1); holds.push(h); return h; });
  });
  afterEach(() => jest.useRealTimers());

  it('uses the provider departure timestamp', async () => {
    const result = await reserveThenBook();
    expect(result.booking?.experienceDate).toBe('2027-01-04');
    expect(result.booking?.experienceStartAt?.toISOString()).toBe('2027-01-04T20:00:00.000Z');
    expect(result.booking?.experienceEndAt).toBeUndefined();
  });
  it('counts bookingItems rather than the single lead traveler', async () => {
    const result = await reserveThenBook();
    expect(result.booking?.partySizeTotal).toBe(3);
    expect(result.booking?.partySizeAdults).toBe(3);
  });
  it('stores retail prices in major currency units and marks the confirmed booking paid', async () => {
    const result = await reserveThenBook();
    expect(Number(result.booking?.priceGross)).toBe(360);
    expect(result.booking?.paymentStatus).toBe('paid');
  });
  it('keeps cart holds out of the manifest and fixes the original expiry on retries', async () => {
    const first = await ingestGetYourGuidePayload(request(), { operation: 'reserve' });
    jest.setSystemTime(new Date('2026-12-19T12:20:00Z'));
    const second = await ingestGetYourGuidePayload(request(), { operation: 'reserve' });
    expect(first).toEqual(second); expect(holds).toHaveLength(1); expect(Booking.create).not.toHaveBeenCalled();
    expect(first.reservationExpiration).toBe('2026-12-19T13:00:00+00:00');
  });
  it('returns the identical booking confirmation on delivery retries without extra events', async () => {
    const input = request(), first = await reserveThenBook(input);
    const second = await ingestGetYourGuidePayload(input);
    expect(first.bookingReference).toBe(second.bookingReference);
    expect(bookings).toHaveLength(1); expect(BookingEvent.create).toHaveBeenCalledTimes(1);
  });
  it('keeps one canonical booking through an amendment and ignores cancellation of the old version', async () => {
    const firstInput = request(), first = await reserveThenBook(firstInput);
    const next = request(); next.data.bookingItems[0].count = 2;
    const second = await reserveThenBook(next);
    expect(second.bookingReference).not.toBe(first.bookingReference);
    await ingestGetYourGuidePayload({ data: { productId: '28', gygBookingReference: next.data.gygBookingReference, bookingReference: first.bookingReference } }, { operation: 'cancel' });
    expect(bookings).toHaveLength(1); expect(bookings[0].status).toBe('amended'); expect(bookings[0].partySizeTotal).toBe(2);
    await ingestGetYourGuidePayload({ data: { productId: '28', gygBookingReference: next.data.gygBookingReference, bookingReference: second.bookingReference } }, { operation: 'cancel' });
    expect(bookings[0].status).toBe('cancelled');
    await ingestGetYourGuidePayload(next);
    expect(bookings[0].status).toBe('cancelled');
  });
  it('reuses an existing email-imported canonical booking', async () => {
    bookings.push(row({ platform: 'getyourguide', platformBookingId: 'GYGCONTRACT01', productId: 28, experienceStartAt: new Date(request().data.dateTime), status: 'confirmed', partySizeTotal: 3, guestPhone: '+48999999999', priceGross: '360.00', currency: 'PLN', priceNet: '250.00' }, 99));
    const input = request(); input.data.travelers[0].phoneNumber = '';
    const result = await reserveThenBook(input);
    expect(result.booking?.id).toBe(99); expect(Booking.create).not.toHaveBeenCalled();
    expect(result.booking?.guestPhone).toBe('+48999999999'); expect(result.booking?.priceNet).toBe('250.00');
  });
  it('never cancels a confirmed booking on a late cart-cancellation request', async () => {
    const first = await reserveThenBook();
    await ingestGetYourGuidePayload({ data: { gygBookingReference: request().data.gygBookingReference, reservationReference: first.reservationReference } }, { operation: 'cancel-reservation' });
    expect(bookings[0].status).toBe('confirmed');
  });
  it('releases abandoned reservations and accepts duplicate cancellations', async () => {
    const held = await ingestGetYourGuidePayload(request(), { operation: 'reserve' });
    const data = { data: { gygBookingReference: request().data.gygBookingReference, reservationReference: held.reservationReference } };
    await ingestGetYourGuidePayload(data, { operation: 'cancel-reservation' });
    await ingestGetYourGuidePayload(data, { operation: 'cancel-reservation' });
    expect(holds[0].status).toBe('cancelled'); expect(bookings).toHaveLength(0);
    expect((await availability()).availabilities[0].vacancies).toBe(10);
  });
  it('rejects expired reservations and releases capacity without a cleanup job', async () => {
    const input = request(), held = await ingestGetYourGuidePayload(input, { operation: 'reserve' });
    input.data.reservationReference = held.reservationReference!;
    jest.setSystemTime(new Date('2026-12-19T13:00:01Z'));
    await expect(ingestGetYourGuidePayload(input)).rejects.toMatchObject({ details: { errorCode: 'INVALID_RESERVATION' } });
    expect((await availability()).availabilities[0].vacancies).toBe(10);
  });
  it('honors an existing hold even when the booking arrives past cutoff', async () => {
    jest.setSystemTime(new Date('2027-01-04T19:50:00Z'));
    const input = request(), held = await ingestGetYourGuidePayload(input, { operation: 'reserve' });
    input.data.reservationReference = held.reservationReference!;
    jest.setSystemTime(new Date('2027-01-04T20:05:00Z'));
    expect((await ingestGetYourGuidePayload(input)).booking?.partySizeTotal).toBe(3);
  });
  it('uses all-channel booking counts per departure and includes active holds', async () => {
    mapping.startTimes = ['18:00', '21:00'];
    bookings.push(row({ platform: 'viator', productId: 28, experienceStartAt: new Date('2027-01-04T20:00:00Z'), status: 'confirmed', partySizeTotal: 4 }, 8));
    bookings.push(row({ platform: 'viator', productId: 28, experienceStartAt: new Date('2027-01-04T17:00:00Z'), status: 'confirmed', partySizeTotal: 2 }, 9));
    await ingestGetYourGuidePayload(request(), { operation: 'reserve' });
    expect((await availability()).availabilities.map(s => s.vacancies)).toEqual([8, 3]);
  });
  it('does not count the same reference twice while an amendment is being held', async () => {
    await reserveThenBook(); const next = request(); next.data.bookingItems[0].count = 5;
    await ingestGetYourGuidePayload(next, { operation: 'reserve' });
    expect((await availability()).availabilities[0].vacancies).toBe(5);
  });
  it('does not fabricate category prices when pricing remains managed in GYG', async () => {
    const slot = (await availability()).availabilities[0];
    expect(slot).not.toHaveProperty('pricesByCategory'); expect(slot).not.toHaveProperty('currency');
    expect(slot.dateTime).toBe('2027-01-04T21:00:00+01:00');
  });
  it('reports category vacancies from the common pool and never also reports total vacancies', async () => {
    mapping.categories = ['ADULT', 'CHILD']; mapping.availabilityMode = 'byCategory';
    bookings.push(row({ platform: 'viator', productId: 28, experienceStartAt: new Date('2027-01-04T20:00:00Z'), status: 'confirmed', partySizeTotal: 4 }, 8));
    const slot = (await availability()).availabilities[0];
    expect(slot).not.toHaveProperty('vacancies');
    expect(slot.vacanciesByCategory).toEqual([{ category: 'ADULT', vacancies: 6 }, { category: 'CHILD', vacancies: 6 }]);
    const input = request(); input.data.bookingItems = [{ category: 'ADULT', count: 4, retailPrice: 12000 }, { category: 'CHILD', count: 3, retailPrice: 10000 }];
    await expect(ingestGetYourGuidePayload(input, { operation: 'reserve' })).rejects.toMatchObject({ details: { errorCode: 'NO_AVAILABILITY' } });
  });
  it('applies blocked storefront dates', async () => {
    (Product.findByPk as jest.Mock).mockResolvedValue({ id: 28, name: 'Pub Crawl', status: true, storefrontConfig: { availability: { blockedDates: [{ date: '2027-01-04' }] } } });
    expect((await availability()).availabilities).toEqual([]);
    await expect(ingestGetYourGuidePayload(request(), { operation: 'reserve' })).rejects.toMatchObject({ details: { errorCode: 'NO_AVAILABILITY' } });
  });
  it('never creates real bookings or events for sandbox requests', async () => {
    const result = await reserveThenBook(request(), 'test');
    expect(result.bookingReference).toMatch(/^bk/); expect(result.booking).toBeNull();
    expect(Booking.create).not.toHaveBeenCalled(); expect(BookingEvent.create).not.toHaveBeenCalled();
  });
  it.each([0, -1, 1.5, '2', null])('rejects invalid ticket count %p', async (count) => {
    const input = request(); (input.data.bookingItems[0] as Row).count = count;
    await expect(ingestGetYourGuidePayload(input, { operation: 'reserve' })).rejects.toMatchObject({ details: { errorCode: 'VALIDATION_FAILURE' } });
  });
  it('rejects unsupported ticket categories and oversized groups', async () => {
    const input = request(); input.data.bookingItems[0].category = 'GROUP';
    await expect(ingestGetYourGuidePayload(input, { operation: 'reserve' })).rejects.toMatchObject({ details: { errorCode: 'INVALID_TICKET_CATEGORY' } });
    input.data.bookingItems[0].category = 'ADULT'; input.data.bookingItems[0].count = 9;
    await expect(ingestGetYourGuidePayload(input, { operation: 'reserve' })).rejects.toMatchObject({ details: { errorCode: 'INVALID_PARTICIPANTS_CONFIGURATION' } });
  });
  it('accepts a paid booking with missing price metadata', async () => {
    const input = request(); delete (input.data.bookingItems[0] as Row).retailPrice;
    expect((await reserveThenBook(input)).booking?.paymentStatus).toBe('paid');
    expect(bookings[0].priceGross).toBeNull();
  });
  it('normalizes zero-decimal currency amounts', async () => {
    const input = request(); input.data.currency = 'JPY'; input.data.bookingItems[0].retailPrice = 12000;
    expect(Number((await reserveThenBook(input)).booking?.priceGross)).toBe(36000);
  });
  it('does not reject a confirmed payment when its retail metadata exceeds the database amount range', async () => {
    const input = request(); input.data.bookingItems[0].retailPrice = 9000000000000;
    expect((await reserveThenBook(input)).booking?.paymentStatus).toBe('paid');
    expect(bookings[0].priceGross).toBeNull();
  });
  it('clears stale financial values if an amendment has unusable price metadata', async () => {
    await reserveThenBook(); bookings[0].priceNet = '250.00'; bookings[0].commissionAmount = '110.00';
    const changed = request(); changed.data.bookingItems[0].count = 2;
    delete (changed.data.bookingItems[0] as Row).retailPrice;
    const result = await reserveThenBook(changed);
    expect(result.booking).toMatchObject({ priceGross: null, baseAmount: null, priceNet: null, commissionAmount: null, paymentStatus: 'paid' });
  });
  it('clears stale net amounts when an amendment changes the gross total', async () => {
    await reserveThenBook(); bookings[0].priceNet = '250.00';
    const next = request(); next.data.bookingItems[0].count = 2;
    const result = await reserveThenBook(next);
    expect(Number(result.booking?.priceGross)).toBe(240);
    expect(result.booking?.priceNet).toBeNull();
  });
  it('compares saved JSON tickets by values rather than database key order', async () => {
    const first = await ingestGetYourGuidePayload(request(), { operation: 'reserve' });
    holds[0].bookingItems = [{ count: 3, category: 'ADULT' }];
    const again = await ingestGetYourGuidePayload(request(), { operation: 'reserve' });
    expect(again.reservationReference).toBe(first.reservationReference);
    expect(holds).toHaveLength(1);
  });
  it('rejects bookings whose dates or counts differ from the held reservation', async () => {
    const input = request(), held = await ingestGetYourGuidePayload(input, { operation: 'reserve' });
    input.data.reservationReference = held.reservationReference!; input.data.bookingItems[0].count = 2;
    await expect(ingestGetYourGuidePayload(input)).rejects.toMatchObject({ details: { errorCode: 'INVALID_RESERVATION' } });
  });
  it('rejects inverted windows and dates without offsets', async () => {
    await expect(getGetYourGuideAvailabilities({ productId: '28', fromDateTime: '2027-01-05T00:00:00Z', toDateTime: '2027-01-04T00:00:00Z' })).rejects.toMatchObject({ details: { errorCode: 'VALIDATION_FAILURE' } });
    const input = request(); input.data.dateTime = '2027-01-04T21:00:00';
    await expect(ingestGetYourGuidePayload(input, { operation: 'reserve' })).rejects.toMatchObject({ details: { errorCode: 'VALIDATION_FAILURE' } });
  });
});
