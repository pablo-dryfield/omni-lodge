import dayjs from 'dayjs';
import type { PartnerMonthlyRow, PartnerSaleRow } from '../api/partnerReports';

const label = (value: string) => value.replace(/_/g, ' ').replace(/\b[a-z]/g, character => character.toUpperCase());
const money = (value: number, currency: string) => new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(value);
const bookingDate = (value: string) => new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Warsaw', dateStyle: 'medium', timeStyle: 'long', hourCycle: 'h23' }).format(new Date(value));
export const awaitingPartnerPayment = (row: PartnerSaleRow) => ['unpaid', 'deposit', 'partial'].includes(row.paymentStatus)
  && !['cancelled', 'refunded', 'rejected', 'expired', 'disputed'].includes(row.status);
export const partnerExperienceDate = (item: { date: string; time: string }) => `${item.date ? dayjs(item.date).format('D MMM YYYY') : '-'}${item.time ? `, ${item.time}` : ''}`;
export const partnerBookingLabel = (row: PartnerSaleRow) => [...new Set((row.bookingIds ?? row.partnerBooking?.bookings?.map(booking => booking.id) ?? row.affiliateBookings?.map(booking => booking.id) ?? []).filter(id => Number.isSafeInteger(id) && id > 0))].sort((a, b) => a - b).join(', ') || '-';

/** Export only the displayed table projection. Never serialize the raw API row. */
export function partnerTableCsv(mode: 'overview' | 'finance', rows: Array<PartnerSaleRow | PartnerMonthlyRow>, admin: boolean): string {
  const headers = mode === 'finance'
    ? ['Month', 'Bookings', 'Guests', ...(admin ? ['Booking Value', 'Refunded'] : []), 'Commission', 'Paid', 'Outstanding', 'Partner Owes', 'Partner Credit']
    : ['Booking', 'Booking Date', 'Source', 'Experience', 'Experience Date & Time', 'Guests', 'Status', ...(admin ? ['Booking Value'] : []), 'Commission'];
  const values = mode === 'finance'
    ? (rows as PartnerMonthlyRow[]).map(row => [dayjs(`${row.month}-01`).format('MMMM YYYY'), row.bookings, row.guests,
      ...(admin ? [money(row.value ?? 0, row.currency), money(row.refunded ?? 0, row.currency)] : []),
      ...[row.commission, row.paid, row.outstanding, row.partnerOwes, row.partnerCredit].map(amount => money(amount, row.currency))])
    : (rows as PartnerSaleRow[]).flatMap(row => {
      const experiences = row.experiences?.length ? row.experiences : [{ product: row.products.join(', ') || '-', date: '', time: '' }];
      // Match the table's merged booking cells: financial totals appear once,
      // even when a booking contains more than one experience.
      return experiences.map((item, index) => [index ? '' : partnerBookingLabel(row), index ? '' : bookingDate(row.date),
        index ? '' : row.source === 'affiliate' ? 'Affiliate Links Bookings' : 'Integration Bookings', item.product, partnerExperienceDate(item),
        index ? '' : row.guests, index ? '' : `${label(row.status)}${awaitingPartnerPayment(row) ? ' · Awaiting Payment' : ''}`,
        ...(admin ? [index ? '' : money(row.total ?? 0, row.currency)] : []), index ? '' : money(row.commission, row.currency)]);
    });
  const escape = (value: unknown) => `"${String(value ?? '').replace(/^(\s*[=+@-])/, "'$&").replace(/"/g, '""')}"`;
  return '\ufeff' + [headers, ...values].map(row => row.map(escape).join(',')).join('\r\n');
}
