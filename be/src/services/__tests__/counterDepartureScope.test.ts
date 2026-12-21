import { Op } from 'sequelize';
import { configuredCounterDepartures, normalizeCounterDepartureTime, counterDepartureWindow,
  counterBookingWhere, bookingMatchesCounterDeparture, counterScopesOverlap } from '../counterDepartureScope.js';
const early = { date: '2026-12-31', productId: 32, departureTime: '17:00', departureTimeZone: 'Europe/Warsaw' };
const late = { ...early, departureTime: '19:30' };
const booking = { experienceDate: early.date, productId: 32, experienceStartAt: '2026-12-31T16:00:00Z' };
test('matches the exact persisted departure, excluding unknown times and sibling products/days', () => {
  expect(bookingMatchesCounterDeparture(early, booking)).toBe(true);
  expect(bookingMatchesCounterDeparture(late, booking)).toBe(false);
  expect(bookingMatchesCounterDeparture(early, { ...booking, experienceStartAt: null })).toBe(false);
  expect(bookingMatchesCounterDeparture(early, { ...booking, productId: 28 })).toBe(false);
  expect(bookingMatchesCounterDeparture(early, { ...booking, experienceDate: '2027-01-01' })).toBe(false);
  expect(bookingMatchesCounterDeparture({ ...early, departureTime: null }, { ...booking, experienceStartAt: null })).toBe(true);
});
test('uses winter/summer offsets and rejects a skipped DST time', () => {
  expect(counterDepartureWindow(early)?.start.toISOString()).toBe('2026-12-31T16:00:00.000Z');
  expect(counterDepartureWindow({ ...early, date: '2026-07-01' })?.start.toISOString()).toBe('2026-07-01T15:00:00.000Z');
  expect(() => counterDepartureWindow({ ...early, date: '2027-03-28', departureTime: '02:30' })).toThrow('does not exist');
});
test('normalizes configured options and rejects malformed manual times', () => {
  expect(configuredCounterDepartures({ startTimes: ['19:30', '17:00', '19:30', '25:30'], defaultStartTime: '17:00' })).toEqual(['17:00', '19:30']);
  expect(normalizeCounterDepartureTime(' 17:00 ')).toBe('17:00');
  expect(() => normalizeCounterDepartureTime('17:00:00')).toThrow();
});
test('daily records overlap every departure while distinct slots do not overlap', () => {
  expect(counterScopesOverlap(early, late)).toBe(false);
  expect(counterScopesOverlap(early, { ...late, departureTime: null })).toBe(true);
  expect(counterScopesOverlap(early, { ...early })).toBe(true);
});
test('a search or supplied predicate cannot expand the persisted counter scope', () => {
  const where = counterBookingWhere(early, { experienceDate: '2027-01-01', [Op.or]: [{ id: 1 }] }) as Record<symbol | string, unknown>;
  expect(where.experienceDate).toBe(early.date);
  expect(where.productId).toBe(32);
  expect(where[Op.and]).toEqual(expect.arrayContaining([expect.objectContaining({ experienceStartAt: expect.any(Object) })]));
});
