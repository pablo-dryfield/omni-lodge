jest.mock('../../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({ PartnerAffiliate: { findOne: jest.fn() }, PartnerEvent: { findAll: jest.fn(), findOne: jest.fn(), create: jest.fn() } }));
jest.mock('../../../models/AffiliatePayoutLog.js', () => ({ __esModule: true, default: { findAll: jest.fn(), findByPk: jest.fn() } }));
jest.mock('../../../finance/models/FinanceTransaction.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../../finance/models/FinanceFile.js', () => ({ __esModule: true, default: { findOne: jest.fn(), create: jest.fn() } }));
jest.mock('../../../finance/services/transactionService.js', () => ({ assertGeneralInvoiceFile: jest.fn() }));
jest.mock('../../../finance/services/driveService.js', () => ({ uploadFinanceFile: jest.fn(), deleteFinanceFileFromDrive: jest.fn(), computeBufferSha256: jest.fn() }));
jest.mock('../partnerSalesReportService.js', () => ({ partnerSalesReport: jest.fn() }));
jest.mock('../partnerEvents.js', () => ({ partnerEvent: jest.fn() }));
jest.mock('../partnerBillingService.js', () => ({ assertPartnerBillingAccess: jest.fn() }));
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { PartnerAffiliate, PartnerEvent } from '../../../models/Partner';
import AffiliatePayoutLog from '../../../models/AffiliatePayoutLog';
import FinanceFile from '../../../finance/models/FinanceFile';
import { uploadFinanceFile } from '../../../finance/services/driveService';
import { partnerSalesReport } from '../partnerSalesReportService';
import { appliedAffiliatePayment, attachPartnerPaymentInvoice, partnerPaidDate, partnerPaymentHistory, partnerPaymentInvoice, uploadPartnerPaymentInvoice } from '../partnerPaymentHistoryService';
import type { PartnerContext } from '../partnerAccess';
dayjs.extend(utc); dayjs.extend(timezone);
const context = { partner: { id: 9 }, actorId: 3, admin: false, role: 'owner', scopes: null } as PartnerContext;
const event = (id: number, type: string, direction: string) => ({ id, partnerId: 9, bookingId: 10, type, data: { direction, amount: 50, reference: `REF${id}`, paidDate: '2027-01-05' }, createdAt: new Date('2027-01-05T12:00:00Z') });
beforeEach(() => {
  jest.clearAllMocks();
  (partnerSalesReport as jest.Mock).mockResolvedValue({ paymentCohort: [{ source: 'partner', partnerBookingId: 10, bookingIds: [] }, { source: 'affiliate', affiliateUserId: 3, bookingIds: [11] }] });
  (PartnerEvent.findAll as jest.Mock).mockResolvedValue([]); (PartnerEvent.findOne as jest.Mock).mockResolvedValue(null);
  (AffiliatePayoutLog.findAll as jest.Mock).mockResolvedValue([]); (FinanceFile.findOne as jest.Mock).mockResolvedValue(null);
});
it('shows January payments covering December commissions and excludes incoming payments and non-payments', async () => {
  (PartnerEvent.findAll as jest.Mock).mockResolvedValue([event(1, 'settlement.recorded', 'platform_to_partner'), event(2, 'settlement.recorded', 'partner_to_platform'), event(3, 'booking.created', 'platform_to_partner')]);
  const result = await partnerPaymentHistory(context, { month: '2026-12' });
  expect(result.rows).toHaveLength(1); expect(result.rows[0]).toMatchObject({ key: 'event:1', date: '2027-01-05', amount: 50 });
  expect(partnerSalesReport).toHaveBeenCalledWith(context, expect.objectContaining({ startDate: '2026-12-01', endDate: '2026-12-31' }), true);
});
it('uses saved allocations for payments spanning statement months instead of guessing', () => {
  expect(appliedAffiliatePayment({ bookingIds: [11, 12], bookingAmounts: { 11: 2000, 12: 3000 }, amountMinor: 5000 }, new Set([11]))).toBe(20);
  expect(appliedAffiliatePayment({ bookingIds: [11, 12], bookingAmounts: null, amountMinor: 5000 }, new Set([11]))).toBeNull();
  expect(appliedAffiliatePayment({ bookingIds: [11, 12], bookingAmounts: null, amountMinor: 5000 }, new Set([11, 12]))).toBe(50);
});
it('keeps incoming payment documents separate from outbound payment history', async () => {
  (PartnerEvent.findAll as jest.Mock).mockResolvedValue([event(1, 'settlement.recorded', 'platform_to_partner'), event(2, 'settlement.recorded', 'partner_to_platform')]);
  const result = await partnerPaymentHistory(context, { direction: 'incoming' });
  expect(result.rows.map(row => row.key)).toEqual(['event:2']);
  expect(partnerSalesReport).toHaveBeenCalledWith(context, expect.objectContaining({ source: 'partner' }), true);
});
it('never offers an unrelated affiliate invoice', async () => {
  (AffiliatePayoutLog.findByPk as jest.Mock).mockResolvedValue({ affiliateUserId: 4 }); (PartnerAffiliate.findOne as jest.Mock).mockResolvedValue({ partnerId: 9, userId: 4 });
  await expect(partnerPaymentInvoice(context, 'affiliate:7')).rejects.toThrow('Payment not found');
  expect(FinanceFile.findOne).not.toHaveBeenCalled();
});
it('scopes event invoice lookup to the current partner', async () => {
  await expect(partnerPaymentInvoice(context, 'event:1')).rejects.toThrow('Payment not found');
  expect(PartnerEvent.findOne).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 1, partnerId: 9 } }));
});
it('blocks external uploads for money paid to them before any provider upload', async () => {
  (PartnerEvent.findOne as jest.Mock).mockResolvedValue(event(1, 'settlement.recorded', 'platform_to_partner'));
  await expect(uploadPartnerPaymentInvoice(context, 'event:1')).rejects.toThrow('only for payments');
  expect(uploadFinanceFile).not.toHaveBeenCalled();
});
it('does not let external owners attach arbitrary existing finance files', async () => {
  await expect(attachPartnerPaymentInvoice(context, 'event:1', 42)).rejects.toThrow('Only internal management');
});
it.each(['2026-02-30', '', '2026-12-01T10:00:00Z'])('rejects invalid paid dates %s', value => {
  expect(() => partnerPaidDate(value)).toThrow('valid payment date');
});
