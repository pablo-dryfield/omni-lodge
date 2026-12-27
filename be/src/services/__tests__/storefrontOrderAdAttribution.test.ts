jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findAll: jest.fn(), create: jest.fn() } }));
jest.mock('../../models/BookingAddon.js', () => ({ __esModule: true, default: { findAll: jest.fn(), create: jest.fn() } }));
jest.mock('../../models/Guest.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), create: jest.fn() } }));
jest.mock('../../models/StorefrontOrder.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/StorefrontOrderItem.js', () => ({ __esModule: true, default: {} }));
import Booking from '../../models/Booking.js';
import BookingAddon from '../../models/BookingAddon.js';
import Guest from '../../models/Guest.js';
import { projectStorefrontOrderBookings } from '../storefrontOrderProjectionService.js';
const order = { publicId: 'order-test', attribution: { utm_source: 'Google Ads', utm_term: 'pub crawl krakow', utm_content: '9876543210123456789' },
  subtotal: '100', addonTotal: '0', discountTotal: '0', total: '100', currency: 'PLN', customerFirstName: 'Test', customerLastName: 'Guest',
  items: [{ id: 1, total: '100', addonTotal: '0', quantity: 1, addons: [], experienceDate: '2027-01-02', experienceTime: '21:00' }] };
const tx = { LOCK: { UPDATE: 'update' } };
const options = { bookingStatus: 'confirmed', paymentStatus: 'paid', paymentMethod: 'stripe', actorId: 1 } as const;
beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(Booking.findAll).mockResolvedValue([]);
  jest.mocked(Booking.create).mockImplementation(async values => ({ id: 1, ...values }) as never);
  jest.mocked(BookingAddon.findAll).mockResolvedValue([]);
  jest.mocked(Guest.create).mockResolvedValue({ id: 2 } as never);
  jest.mocked(Guest.findByPk).mockResolvedValue({ id: 2 } as never);
});
it('projects recorded attribution onto paid bookings without changing price', async () => {
  await projectStorefrontOrderBookings(order as never, options, tx as never);
  expect(Booking.create).toHaveBeenCalledWith(expect.objectContaining({ utmTerm: 'pub crawl krakow', utmContent: '9876543210123456789', baseAmount: 100 }), expect.anything());
});
it('persists Meta platform, campaign, ad set and ad without creating a Google ad ID', async () => {
  const attribution = { utm_source: 'ig', utm_medium: 'paid_social', utm_campaign: 'ktk_nye_2026',
    utm_term: '52551622854851', utm_content: '9876543210123456789' };
  await projectStorefrontOrderBookings({ ...order, attribution } as never, options, tx as never);
  expect(Booking.create).toHaveBeenCalledWith(expect.objectContaining({
    utmSource: 'ig', utmMedium: 'paid_social', utmCampaign: 'ktk_nye_2026', utmTerm: '52551622854851',
    utmContent: '9876543210123456789', googleAdsAdId: null, baseAmount: 100,
  }), expect.anything());
});
it('repairs missing attribution during paid retries while preserving staff amendments', async () => {
  const update = jest.fn();
  jest.mocked(Booking.findAll).mockResolvedValue([{ platformBookingId: 'order-test-1', guestId: 2, utmTerm: 'saved keyword', utmContent: null,
    experienceStartAt: new Date(), addonsSnapshot: {}, update }] as never);
  await projectStorefrontOrderBookings(order as never, { ...options, preserveExistingBookingState: true }, tx as never);
  const repair = update.mock.calls[0][0];
  expect(repair.utmContent).toBe('9876543210123456789');
  for (const field of ['utmTerm', 'productId', 'experienceDate', 'baseAmount', 'status', 'paymentStatus']) expect(repair).not.toHaveProperty(field);
});
