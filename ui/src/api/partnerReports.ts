import type { AffiliateBooking, AffiliateDailySeriesPoint } from './affiliates';
import type { PartnerBookingRow, PartnerStatement } from './partners';

export type PartnerSaleRow = {
  bookingIds?: number[];
  key: string; source: 'partner' | 'affiliate'; reference: string; guestName?: string; date: string; experiences: Array<{ product: string; date: string; time: string; guests: number }>;
  status: string; paymentMode: string; paymentStatus: string; currency: string;
  total?: number; guests: number; commission: number; paid: number; outstanding: number;
  productIds: number[]; products: string[]; partnerBookingId?: number; affiliateUserId?: number;
  partnerBooking?: PartnerBookingRow; affiliateBookings?: AffiliateBooking[];
};
export type PartnerFinanceRow = {
  key: string; source: 'partner' | 'affiliate'; kind: 'booking' | 'payout'; date: string;
  reference: string; guestName?: string; currency: string; status: string;
  customerTotal?: number | null; refunded?: number | null; commission: number | null;
  transferred: number; outstanding: number | null; partnerOwes: number | null;
  statement?: PartnerStatement; payout?: { id: number; affiliateUserId: number; name: string; rangeStart: string; rangeEnd: string; note: string | null };
};
export type PartnerMonthlyRow = { key: string; month: string; currency: string; bookings: number; guests: number; value?: number; refunded?: number; commission: number; paid: number; outstanding: number; payouts: number; partnerOwes: number; partnerCredit: number };
export type PartnerSalesReport = {
  view: 'bookings' | 'finance' | 'monthly'; rows: Array<PartnerSaleRow | PartnerFinanceRow | PartnerMonthlyRow>; count: number; page: number; limit: number;
  summary: { bookings: number; guests: number; currencies: Record<string, { value?: number; commission: number; paid: number; outstanding: number }>; payoutTotals: Record<string, number> };
  trendCurrencies?: PartnerSalesReport['summary']['currencies'];
  affiliateAccounts: Array<{ userId: number; name: string }>; products: Array<{ id: number; name: string }>; currencies: string[]; dailySeries: Array<Omit<AffiliateDailySeriesPoint, 'revenue'> & { revenue?: number }>;
};
