jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
import { Op } from 'sequelize';
import Booking from '../../models/Booking.js';
import Product from '../../models/Product.js';
import { getCounterDepartureOptions } from '../counterDepartureOptionsService.js';

beforeEach(() => {
  jest.clearAllMocks();
  (Product.findByPk as jest.Mock).mockResolvedValue({ id: 32, status: true,
    storefrontConfig: { startTimes: ['17:00', '19:30'], timeZone: 'Europe/Warsaw' } });
  (Booking.findAll as jest.Mock).mockResolvedValue([]);
});

test('includes older booked times alongside configured slots, scoped to active unmerged bookings for the selected date/product', async () => {
  (Booking.findAll as jest.Mock).mockResolvedValue([
    { experienceStartAt: '2026-12-31T18:30:00Z' }, { experienceStartAt: '2026-12-31T20:00:00Z' },
    { experienceStartAt: '2026-12-31T20:00:00Z' },
  ]);
  expect(await getCounterDepartureOptions('2026-12-31', 32)).toMatchObject({ times: ['17:00', '19:30', '21:00'],
    bookedTimes: ['19:30', '21:00'], timeZone: 'Europe/Warsaw', missingTimeBookings: 0 });
  const where = (Booking.findAll as jest.Mock).mock.calls[0][0].where;
  expect(where).toMatchObject({ experienceDate: '2026-12-31', productId: 32 });
  expect(where.status[Op.in]).not.toContain('cancelled');
  expect(where[Op.and]).toBeDefined(); // canonical booking-merges exclusion
});

test('a different date loses the old booked slot while retaining scheduled departures', async () => {
  expect((await getCounterDepartureOptions('2027-01-01', 32)).times).toEqual(['17:00', '19:30']);
  expect(Booking.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ experienceDate: '2027-01-01' }) }));
});

test('uses the product timezone including summer offset and never invents missing or inconsistent times', async () => {
  (Product.findByPk as jest.Mock).mockResolvedValue({ id: 7, storefrontConfig: { timeZone: 'Europe/Lisbon' } });
  (Booking.findAll as jest.Mock).mockResolvedValue([{ experienceStartAt: '2027-06-01T18:00:00Z' },
    { experienceStartAt: null }, { experienceStartAt: '2027-06-03T18:00:00Z' }]);
  expect(await getCounterDepartureOptions('2027-06-01', 7)).toMatchObject({ times: ['19:00'], missingTimeBookings: 2 });
});

test('rejects invalid date/product inputs before querying bookings', async () => {
  await expect(getCounterDepartureOptions('2026-02-30', 32)).rejects.toThrow('valid counter date');
  await expect(getCounterDepartureOptions('2026-12-31', NaN)).rejects.toThrow('Select a product');
  expect(Booking.findAll).not.toHaveBeenCalled();
});
