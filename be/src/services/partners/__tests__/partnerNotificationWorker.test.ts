jest.mock('../../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({ PartnerAffiliate: { findOne: jest.fn() }, PartnerBooking: { findOne: jest.fn() }, PartnerMember: { findOne: jest.fn() }, PartnerProfile: { findOne: jest.fn() }, PartnerEvent: { findAll: jest.fn(), findOne: jest.fn() }, PartnerNotificationPreference: { findAll: jest.fn(), findByPk: jest.fn() }, PartnerEmailNotification: { findAll: jest.fn(), findByPk: jest.fn(), findOrCreate: jest.fn(), update: jest.fn() } }));
jest.mock('../../../models/Booking.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/User.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../../models/Product.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/AffiliatePayoutLog.js', () => ({ __esModule: true, default: { findAll: jest.fn(), findOne: jest.fn() } }));
jest.mock('../../affiliateService.js', () => ({ getAffiliateOverview: jest.fn() }));
jest.mock('../../bookings/gmailClient.js', () => ({ sendMessage: jest.fn() }));
jest.mock('../partnerConfig.js', () => ({ loadPartnerConfig: jest.fn(async () => ({ emailNotificationsEnabled: true, emailBatchSize: 20, emailSourceBatchSize: 100, emailSendReviewMinutes: 10, baseUrl: 'https://omni-lodge.com' })) }));
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import sequelize from '../../../config/database';
import { PartnerAffiliate, PartnerBooking, PartnerEmailNotification, PartnerEvent, PartnerMember, PartnerNotificationPreference, PartnerProfile } from '../../../models/Partner';
import Booking from '../../../models/Booking';
import User from '../../../models/User';
import Product from '../../../models/Product';
import AffiliatePayoutLog from '../../../models/AffiliatePayoutLog';
import { getAffiliateOverview } from '../../affiliateService';
import { sendMessage } from '../../bookings/gmailClient';
import { processPartnerNotifications } from '../partnerNotificationWorker';
dayjs.extend(utc); dayjs.extend(timezone);

const originalJobs = process.env.DISABLE_BACKGROUND_JOBS, originalEmail = process.env.DISABLE_OUTBOUND_EMAIL;
let preference: any, queue: any[];
beforeEach(() => {
  jest.clearAllMocks(); process.env.DISABLE_BACKGROUND_JOBS = 'false'; process.env.DISABLE_OUTBOUND_EMAIL = 'false'; queue = [];
  const since = new Date(Date.now() - 60000).toISOString();
  preference = { id: 1, partnerId: 9, userId: 3, integrationBookings: true, trackingBookings: false, paymentsReceived: false, secondaryEmail: null, scanState: {}, enabledSince: { integrationBookings: since, trackingBookings: since, paymentsReceived: since } };
  preference.update = jest.fn(async (values: object) => Object.assign(preference, values));
  (sequelize.transaction as jest.Mock).mockImplementation(fn => fn({ LOCK: { UPDATE: 'UPDATE' } }));
  (PartnerNotificationPreference.findAll as jest.Mock).mockResolvedValue([preference]);
  (PartnerNotificationPreference.findByPk as jest.Mock).mockImplementation(async () => preference);
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ userId: 3, active: true });
  (PartnerProfile.findOne as jest.Mock).mockResolvedValue({ id: 9, status: 'active' });
  (User.findOne as jest.Mock).mockResolvedValue({ id: 3, firstName: 'Alex', email: 'account@example.test' });
  (Product.findAll as jest.Mock).mockResolvedValue([{ id: 28, name: 'Pub Crawl' }]);
  (PartnerBooking.findOne as jest.Mock).mockResolvedValue({ id: 7, partnerId: 9, status: 'confirmed', externalReference: 'PARTNER-7', selection: { customer: { email: 'private@example.test' }, items: [{ productId: 28, experienceDate: '2026-12-20', quantity: 2 }] } });
  (PartnerEvent.findAll as jest.Mock).mockImplementation(async ({ where }) => typeof where.type === 'string' ? [{ id: 11, bookingId: 7 }] : [{ id: 12, type: 'settlement.recorded', data: { amount: 50, direction: 'partner_to_platform' } }, { id: 13, type: 'commission.transferred', data: { amount: 20, transferId: 'tr_local' }, createdAt: new Date() }]);
  (PartnerEvent.findOne as jest.Mock).mockResolvedValue({ type: 'commission.transferred', data: { amount: 20, transferId: 'tr_local' } });
  (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue({ partnerId: 9, userId: 3 });
  (AffiliatePayoutLog.findAll as jest.Mock).mockResolvedValue([{ id: 5, amountMinor: 3000, currencyCode: 'PLN', paidDate: '2026-12-15' }]);
  (AffiliatePayoutLog.findOne as jest.Mock).mockResolvedValue({ id: 5 });
  (PartnerEmailNotification.findOrCreate as jest.Mock).mockImplementation(async ({ where, defaults }) => {
    const old = queue.find(row => row.sourceKey === where.sourceKey);
    if (old) return [old, false];
    const row = { ...defaults, id: queue.length + 1, createdAt: new Date() } as any;
    row.update = jest.fn(async (values: object) => Object.assign(row, values)); queue.push(row); return [row, true];
  });
  (PartnerEmailNotification.findByPk as jest.Mock).mockImplementation(async id => queue.find(row => row.id === id));
  (PartnerEmailNotification.findAll as jest.Mock).mockImplementation(async () => queue.filter(row => row.status === 'pending'));
  (PartnerEmailNotification.update as jest.Mock).mockImplementation(async (values, { where }) => { for (const row of queue) if (row.id === where.id && row.status === where.status) Object.assign(row, values); });
  (sendMessage as jest.Mock).mockResolvedValue({ id: 'local-provider-id' });
});
afterEach(() => {
  if (originalJobs === undefined) delete process.env.DISABLE_BACKGROUND_JOBS; else process.env.DISABLE_BACKGROUND_JOBS = originalJobs;
  if (originalEmail === undefined) delete process.env.DISABLE_OUTBOUND_EMAIL; else process.env.DISABLE_OUTBOUND_EMAIL = originalEmail;
});
it.each([null, 'secondary@example.test'])('uses secondary email %s with account fallback and single-attempt delivery', async secondary => {
  preference.secondaryEmail = secondary;
  await processPartnerNotifications();
  expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ to: secondary || 'account@example.test', singleAttempt: true }));
  expect(queue[0].status).toBe('sent');
  expect(JSON.stringify((sendMessage as jest.Mock).mock.calls)).not.toContain('private@example.test');
});
it('deduplicates confirmed bookings and notifies only actual outgoing partner payments', async () => {
  preference.paymentsReceived = true;
  await processPartnerNotifications(); await processPartnerNotifications();
  expect(queue.map(row => row.sourceKey).sort()).toEqual(['affiliate:5', 'integration:7', 'transfer:tr_local']);
  expect(sendMessage).toHaveBeenCalledTimes(3);
});
it('isolates a broken tracking scan so confirmed integration and payment notifications still send', async () => {
  preference.trackingBookings = true; preference.paymentsReceived = true;
  (Booking.findAll as jest.Mock).mockRejectedValue(new Error('Tracking source unavailable'));
  await processPartnerNotifications();
  expect(queue.map(row => row.sourceKey).sort()).toEqual(['affiliate:5', 'integration:7', 'transfer:tr_local']);
  expect(sendMessage).toHaveBeenCalledTimes(3);
});
it('does not automatically resend when the provider result is uncertain', async () => {
  (sendMessage as jest.Mock).mockRejectedValue(new Error('Uncertain transport result'));
  await processPartnerNotifications(); await processPartnerNotifications();
  expect(queue[0].status).toBe('unknown'); expect(sendMessage).toHaveBeenCalledTimes(1);
});
it('keeps a pre-send source lookup failure queued and sends once when verification recovers', async () => {
  const sale = { id: 7, partnerId: 9, status: 'confirmed', externalReference: 'PARTNER-7', selection: { items: [] } };
  (PartnerBooking.findOne as jest.Mock).mockResolvedValueOnce(sale).mockRejectedValueOnce(new Error('Read temporarily unavailable'));
  await processPartnerNotifications();
  expect(queue[0].status).toBe('pending'); expect(sendMessage).not.toHaveBeenCalled();
  await processPartnerNotifications();
  expect(queue[0].status).toBe('sent'); expect(sendMessage).toHaveBeenCalledTimes(1);
});
it('groups a multi-experience tracking order into one email without customer data', async () => {
  preference.integrationBookings = false; preference.trackingBookings = true;
  (Booking.findAll as jest.Mock).mockResolvedValue([11, 12].map(id => ({ id, sourceReceivedAt: new Date(), updatedAt: new Date() })));
  (getAffiliateOverview as jest.Mock).mockResolvedValue({ bookings: [11, 12].map(id => ({ id, affiliateUserId: 3, status: 'confirmed', paymentStatus: 'paid', commissionSource: 'partner_agreement', platform: 'omnilodge', platformOrderId: 'order-1', platformBookingId: 'PUBLIC-1', guestName: 'Sensitive Customer', priceNet: 98765, productName: 'Pub Crawl', experienceDate: '2026-12-20', partySizeTotal: 2 })) });
  await processPartnerNotifications();
  expect(sendMessage).toHaveBeenCalledTimes(1);
  expect(JSON.stringify((sendMessage as jest.Mock).mock.calls)).not.toMatch(/Sensitive Customer|98765/);
});
it('honours local email isolation before reading or creating any deliveries', async () => {
  process.env.DISABLE_OUTBOUND_EMAIL = 'true';
  await processPartnerNotifications();
  expect(PartnerNotificationPreference.findAll).not.toHaveBeenCalled(); expect(sendMessage).not.toHaveBeenCalled();
});
it('does not notify cancelled or inactive-company bookings', async () => {
  (PartnerBooking.findOne as jest.Mock).mockResolvedValue(null);
  await processPartnerNotifications(); expect(sendMessage).not.toHaveBeenCalled();
  (PartnerProfile.findOne as jest.Mock).mockResolvedValue(null);
  await processPartnerNotifications(); expect(preference.integrationBookings).toBe(false);
});
