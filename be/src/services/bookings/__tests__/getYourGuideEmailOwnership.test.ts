jest.mock('../../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../../../models/GetYourGuideReservation.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../configService.js', () => ({ getConfigValue: jest.fn(() => '[]') }));
import { lockGygEmailDelivery, isGygApiOwnedBooking } from '../getYourGuideEmailOwnership.js';
import database from '../../../config/database.js';
import Reservation from '../../../models/GetYourGuideReservation.js';
import { getConfigValue } from '../../configService.js';

beforeEach(() => jest.clearAllMocks());
it('preserves ordinary email ingestion for bookings never delivered by the API', async () => {
  expect(await isGygApiOwnedBooking({ platform: 'getyourguide', platformBookingId: 'GYG1', platformOrderId: null }, {} as never)).toBe(false);
  expect(Reservation.findOne).not.toHaveBeenCalled();
});
it('does not trust a legacy supplier reference without a durable API confirmation', async () => {
  (Reservation.findOne as jest.Mock).mockResolvedValue(null);
  expect(await isGygApiOwnedBooking({ platform: 'getyourguide', platformBookingId: 'GYG1', platformOrderId: 'bkold' }, {} as never)).toBe(false);
});
it('recognizes API ownership and never matches sandbox confirmations', async () => {
  (Reservation.findOne as jest.Mock).mockResolvedValue({ id: 1 });
  expect(await isGygApiOwnedBooking({ platform: 'getyourguide', platformBookingId: 'GYG1', platformOrderId: 'bkcurrent' }, {} as never)).toBe(true);
  expect(Reservation.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { mode: 'prod', gygBookingReference: 'GYG1', bookingReference: 'bkcurrent' } }));
});
it('takes the API identity lock for configured integrations while leaving other platforms unchanged', async () => {
  (getConfigValue as jest.Mock).mockReturnValue('[{"externalProductId":"28"}]');
  await lockGygEmailDelivery('getyourguide', 'GYG1', {} as never);
  expect(database.query).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ replacements: { key: 'gyg:booking:GYG1' } }));
  await lockGygEmailDelivery('viator', 'BR1', {} as never);
  expect(database.query).toHaveBeenCalledTimes(1);
});
it('does not add API locks when the live mapping array is empty', async () => {
  (getConfigValue as jest.Mock).mockReturnValue([]);
  await lockGygEmailDelivery('getyourguide', 'GYG1', {} as never);
  expect(database.query).not.toHaveBeenCalled();
});
