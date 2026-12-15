jest.mock('../../../models/Booking.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/StorefrontOrder.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({ PartnerAffiliate: { findAll: jest.fn() }, PartnerBooking: { findAll: jest.fn() } }));
jest.mock('../../../models/AffiliatePayoutLog.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/User.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/Product.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../affiliateService.js', () => ({ getAffiliateOverview: jest.fn() }));
jest.mock('../partnerBookingService.js', () => ({ partnerBookingDetails: jest.fn() }));
jest.mock('../partnerStripeService.js', () => ({ partnerStatement: jest.fn() }));
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { PartnerAffiliate, PartnerBooking } from '../../../models/Partner';
import AffiliatePayoutLog from '../../../models/AffiliatePayoutLog';
import User from '../../../models/User';
import Product from '../../../models/Product';
import Booking from '../../../models/Booking';
import StorefrontOrder from '../../../models/StorefrontOrder';
import { getAffiliateOverview } from '../../affiliateService';
import { partnerBookingDetails } from '../partnerBookingService';
import { partnerStatement } from '../partnerStripeService';
import { partnerSalesReport } from '../partnerSalesReportService';
import type { PartnerContext } from '../partnerAccess';
dayjs.extend(utc); dayjs.extend(timezone);
const context = { partner: { id: 9 }, actorId: 3, admin: false } as unknown as PartnerContext;
beforeEach(() => {
  jest.clearAllMocks();
  (PartnerAffiliate.findAll as jest.Mock).mockResolvedValue([{ userId: 3 }]);
  (PartnerBooking.findAll as jest.Mock).mockResolvedValue([{ id: 10, externalReference: 'PARTNER-ORDER', createdAt: new Date('2026-12-15T12:00:00Z'), status: 'confirmed', paymentMode: 'platform', paymentReceived: true, total: 100, refundedAmount: 0,
    selection: { customer: { firstName: 'Partner', lastName: 'Guest' }, items: [{ productId: 28, quantity: 1 }] } }]);
  (partnerStatement as jest.Mock).mockReturnValue({ id: 10, commission: 10, transferred: 5, commissionOutstanding: 5, partnerOwes: 0, customerTotal: 100, refunded: 0 });
  (partnerBookingDetails as jest.Mock).mockResolvedValue({ id: 10 });
  (getAffiliateOverview as jest.Mock).mockResolvedValue({ bookings: [
    { id: 11, affiliateUserId: 3, platform: 'omnilodge', platformBookingId: 'AFFILIATE-ORDER', sourceReceivedAt: '2026-12-14T12:00:00Z', guestName: 'Referral Guest', currency: 'PLN', productId: 28, productName: 'Pub Crawl', status: 'confirmed', paymentStatus: 'paid', partySizeTotal: 2, priceNet: 200, baseAmount: 200, affiliateCommissionAmount: 50, isCommissionPaid: true, commissionSource: 'partner_agreement' },
    { id: 12, affiliateUserId: 3, platform: 'omnilodge', platformBookingId: 'MANAGED-PROJECTION', sourceReceivedAt: '2026-12-15T12:00:00Z', affiliateCommissionAmount: 10, commissionSource: 'partner_settlement' },
  ] });
  (AffiliatePayoutLog.findAll as jest.Mock).mockResolvedValue([{ id: 7, affiliateUserId: 3, paidDate: '2026-12-15', currencyCode: 'PLN', amountMinor: 5000, rangeStart: '2026-12-01', rangeEnd: '2026-12-14' }]);
  (User.findAll as jest.Mock).mockResolvedValue([{ id: 3, firstName: 'Affiliate', lastName: 'Demo' }]);
  (Product.findAll as jest.Mock).mockResolvedValue([{ id: 28, name: 'Pub Crawl' }]);
});
it('combines both sales sources without counting a partner booking projection twice', async () => {
  const report = await partnerSalesReport(context, {});
  expect(report.count).toBe(2);
  expect(report.summary).toMatchObject({ bookings: 2, guests: 3, currencies: { PLN: { commission: 60, paid: 55, outstanding: 5 } } });
  expect(report.rows.map(row => 'source' in row ? row.source : null)).toEqual(['partner', 'affiliate']);
  expect(getAffiliateOverview).toHaveBeenCalledTimes(1);
  expect(PartnerAffiliate.findAll).toHaveBeenCalledWith({ where: { partnerId: 9, userId: 3 } });
});
it('provides actual booking-table IDs without substituting a partner order ID or external reference', async () => {
  (PartnerBooking.findAll as jest.Mock).mockResolvedValue([{ id: 10, orderId: 77, externalReference: 'EXTERNAL-REF', createdAt: new Date('2026-12-15T12:00:00Z'), status: 'confirmed', paymentMode: 'platform', paymentReceived: true, total: 100, refundedAmount: 0, selection: { items: [{ productId: 28, quantity: 1 }] } }]);
  (StorefrontOrder.findAll as jest.Mock).mockResolvedValue([{ id: 77, publicId: 'own-public-order' }]);
  (Booking.findAll as jest.Mock).mockResolvedValue([{ id: 811, platformOrderId: 'own-public-order' }, { id: 999, platformOrderId: 'another-order' }]);
  const report = await partnerSalesReport(context, { source: 'partner', search: '811' });
  expect(report.count).toBe(1);
  expect(report.rows[0]).toHaveProperty('bookingIds', [811]);
  expect((await partnerSalesReport(context, { source: 'affiliate' })).rows[0]).toHaveProperty('bookingIds', [11]);
});
it('shows payout events alongside commissions without adding their amount to earnings again', async () => {
  const report = await partnerSalesReport(context, { view: 'finance' });
  expect(report.count).toBe(3);
  expect(report.summary.currencies.PLN.commission).toBe(60);
  expect(report.summary.payoutTotals).toEqual({ PLN: 50 });
  expect(partnerBookingDetails).not.toHaveBeenCalled();
});
it('filters and paginates the combined list rather than filtering separate partial pages', async () => {
  const report = await partnerSalesReport(context, { source: 'affiliate', page: 9, limit: 10, search: 'AFFILIATE-ORDER' });
  expect(report.count).toBe(1); expect(report.page).toBe(1); expect(report.summary.bookings).toBe(1);
  expect(('reference' in report.rows[0] ? report.rows[0].reference : null)).toBe('AFFILIATE-ORDER');
});
it('keeps payout-only history separate from booking-earned commission', async () => {
  const report = await partnerSalesReport(context, { view: 'finance', kind: 'payout' });
  expect(report.count).toBe(1); expect(report.summary.bookings).toBe(0);
  expect(report.summary.currencies).toEqual({}); expect(report.summary.payoutTotals).toEqual({ PLN: 50 });
});

it('groups monthly statements by currency without adding payout transactions to earned commission', async () => {
  const report = await partnerSalesReport(context, { view: 'monthly' });
  expect(report.count).toBe(1);
  expect(report.rows[0]).toMatchObject({ month: '2026-12', currency: 'PLN', bookings: 2, guests: 3, commission: 60, paid: 55, outstanding: 5, payouts: 50 });
  expect(JSON.stringify(report.rows)).not.toContain('guestName');
});
it('does not expose customer names through results or name-search side channels', async () => {
  const report = await partnerSalesReport(context, {});
  expect(JSON.stringify(report.rows)).not.toContain('Referral Guest');
  expect(JSON.stringify(report.rows)).not.toContain('Partner Guest');
  expect((await partnerSalesReport(context, { search: 'Referral Guest' })).count).toBe(0);
  const internal = await partnerSalesReport({ ...context, admin: true }, { search: 'Referral Guest' });
  expect(internal.count).toBe(1);
  expect(internal.rows[0]).toHaveProperty('guestName', 'Referral Guest');
});
it('does not create an empty commission statement solely for a later payout month', async () => {
  (AffiliatePayoutLog.findAll as jest.Mock).mockResolvedValue([{ id: 8, affiliateUserId: 3, paidDate: '2027-01-05', currencyCode: 'PLN', amountMinor: 5000 }]);
  const report = await partnerSalesReport(context, { view: 'monthly', endDate: '2027-01-31' });
  expect(report.rows).toEqual(expect.arrayContaining([
    expect.objectContaining({ month: '2026-12', commission: 60, payouts: 0 }),
  ]));
  expect(report.rows).toHaveLength(1);
});

it('keeps customer revenue out of partner reports while retaining commission and internal financial reporting', async () => {
  const external = await partnerSalesReport(context, { view: 'monthly' });
  expect(external.rows[0]).not.toHaveProperty('value');
  expect(external.summary.currencies.PLN).not.toHaveProperty('value');
  expect(external.dailySeries[0]).not.toHaveProperty('revenue');
  expect(external.rows[0]).toHaveProperty('commission', 60);
  const internal = await partnerSalesReport({ ...context, admin: true }, { view: 'monthly' });
  expect(internal.rows[0]).toHaveProperty('value', 300);
  expect(internal.dailySeries[0]).toHaveProperty('revenue');
});

it('keeps the complete trend unchanged by table search, payment, sorting and pagination', async () => {
  const baseline = await partnerSalesReport(context, {});
  for (const filters of [{ search: 'AFFILIATE-ORDER' }, { paymentMode: 'arrival' }, { sort: 'guests_asc', page: 9, limit: 10 }]) {
    const result = await partnerSalesReport(context, filters);
    expect(result.dailySeries).toEqual(baseline.dailySeries);
    expect(result.trendCurrencies).toEqual(baseline.trendCurrencies);
  }
  expect((await partnerSalesReport(context, { source: 'affiliate' })).dailySeries).not.toEqual(baseline.dailySeries);
});
it('sorts the full booking result before applying pagination', async () => {
  (PartnerAffiliate.findAll as jest.Mock).mockResolvedValue([]);
  (PartnerBooking.findAll as jest.Mock).mockResolvedValue(Array.from({ length: 12 }, (_, index) => ({ id: index + 1, externalReference: `ORDER-${index + 1}`, createdAt: new Date('2026-12-15T12:00:00Z'), status: 'confirmed', paymentMode: 'platform', paymentReceived: true, total: 100, refundedAmount: 0,
    selection: { customer: {}, items: [{ productId: 28, quantity: index + 1, experienceDate: '2027-01-01', experienceTime: '21:00' }] } })));
  const first = await partnerSalesReport(context, { sort: 'guests_desc', limit: 10 });
  const second = await partnerSalesReport(context, { sort: 'guests_desc', limit: 10, page: 2 });
  expect(first.count).toBe(12);
  expect(first.rows.map(row => 'guests' in row ? row.guests : null)).toEqual([12, 11, 10, 9, 8, 7, 6, 5, 4, 3]);
  expect(second.rows.map(row => 'guests' in row ? row.guests : null)).toEqual([2, 1]);
  expect(first.dailySeries).toEqual(second.dailySeries);
});
it.each(['reference', 'date', 'source', 'experience', 'experience_date', 'guests', 'status', 'commission'])('supports ascending and descending sorting by %s', async field => {
  for (const direction of ['asc', 'desc']) await expect(partnerSalesReport(context, { sort: `${field}_${direction}` })).resolves.toHaveProperty('count', 2);
});
it('rejects unsupported sort expressions rather than accepting arbitrary fields', async () => {
  await expect(partnerSalesReport(context, { sort: 'guestEmail_asc' })).rejects.toThrow(/valid report filters/);
});

it('applies booking status to both the trend and the table and restores every status with all', async () => {
  const baseline = await partnerSalesReport(context, {});
  const filtered = await partnerSalesReport(context, { status: 'cancelled' });
  expect(filtered.count).toBe(0);
  expect(filtered.dailySeries).toEqual([]);
  expect(filtered.trendCurrencies).toEqual({});
  const allStatuses = await partnerSalesReport(context, { status: 'all' });
  expect(allStatuses.count).toBe(baseline.count);
  expect(allStatuses.dailySeries).toEqual(baseline.dailySeries);
});
