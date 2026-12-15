import dayjs from 'dayjs';
import { Op } from 'sequelize';
import { PartnerAffiliate, PartnerBooking } from '../../models/Partner.js';
import AffiliatePayoutLog from '../../models/AffiliatePayoutLog.js';
import User from '../../models/User.js';
import Product from '../../models/Product.js';
import Booking from '../../models/Booking.js';
import StorefrontOrder from '../../models/StorefrontOrder.js';
import HttpError from '../../errors/HttpError.js';
import { getAffiliateOverview, type AffiliateBookingRow } from '../affiliateService.js';
import { partnerBookingDetails } from './partnerBookingService.js';
import { partnerStatement } from './partnerStripeService.js';
import { money } from './partnerPolicy.js';
import { partnerCustomerView, partnerRevenueView } from './partnerCustomerPrivacy.js';
import type { PartnerContext } from './partnerAccess.js';

type Statement = ReturnType<typeof partnerStatement>;
export type PartnerSaleRow = {
  bookingIds?: number[];
  key: string; source: 'partner' | 'affiliate'; reference: string; guestName?: string; date: string; experiences: Array<{ product: string; date: string; time: string; guests: number }>;
  status: string; paymentMode: string; paymentStatus: string; currency: string;
  total: number; guests: number; commission: number; paid: number; outstanding: number;
  productIds: number[]; products: string[]; partnerBookingId?: number; affiliateUserId?: number;
  partnerBooking?: Awaited<ReturnType<typeof partnerBookingDetails>>; affiliateBookings?: AffiliateBookingRow[];
};
export type PartnerFinanceRow = {
  key: string; source: 'partner' | 'affiliate'; kind: 'booking' | 'payout'; date: string;
  reference: string; guestName?: string; currency: string; status: string;
  customerTotal: number | null; refunded: number | null; commission: number | null;
  transferred: number; outstanding: number | null; partnerOwes: number | null;
  statement?: Statement; payout?: { id: number; affiliateUserId: number; name: string; rangeStart: string; rangeEnd: string; note: string | null };
};
export type PartnerMonthlyRow = { key: string; month: string; currency: string; bookings: number; guests: number; value: number; refunded: number; commission: number; paid: number; outstanding: number; payouts: number; partnerOwes: number; partnerCredit: number };
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const dateLabel = (value: Date | string) => dayjs(value).tz('Europe/Warsaw').format('YYYY-MM-DD');
const inPeriod = (value: string, start: string, end: string) => value.slice(0, 10) >= start && value.slice(0, 10) <= end;
const activeStatus = (value: string) => !['cancelled', 'rejected', 'expired', 'disputed'].includes(value);
const sortFields = ['date', 'reference', 'source', 'experience', 'experience_date', 'guests', 'status', 'total', 'commission', 'name', 'bookings', 'refunded', 'paid', 'outstanding', 'payouts', 'partner_owes', 'partner_credit'];
const moneySortFields = ['total', 'commission', 'refunded', 'paid', 'outstanding', 'payouts', 'partner_owes', 'partner_credit'];
function currencyTotals(rows: PartnerSaleRow[]) {
  const currencies: Record<string, { value: number; commission: number; paid: number; outstanding: number }> = {};
  for (const sale of rows) {
    const entry = currencies[sale.currency] ?? { value: 0, commission: 0, paid: 0, outstanding: 0 };
    entry.value = money(entry.value + (activeStatus(sale.status) ? sale.total : 0)); entry.commission = money(entry.commission + sale.commission);
    entry.paid = money(entry.paid + sale.paid); entry.outstanding = money(entry.outstanding + sale.outstanding); currencies[sale.currency] = entry;
  }
  return currencies;
}


export async function partnerSalesReport(ctx: PartnerContext, query: Record<string, unknown>, includePaymentCohort = false) {
  const view = text(query.view) || 'bookings';
  const source = text(query.source) || 'all';
  const kind = text(query.kind) || 'all';
  const requestedSort = text(query.sort) || 'date_desc';
  const sort = !ctx.admin && /^total_(asc|desc)$/.test(requestedSort) ? requestedSort.replace('total_', 'commission_') : requestedSort;
  const sortMatch = /^(.+)_(asc|desc)$/.exec(sort);
  const sortField = sortMatch?.[1] ?? '';
  const sortDirection = sortMatch?.[2] === 'asc' ? 1 : -1;
  const start = text(query.startDate) || '2000-01-01';
  const end = text(query.endDate) || dayjs().tz('Europe/Warsaw').format('YYYY-MM-DD');
  if (!['bookings', 'finance', 'monthly'].includes(view) || !['all', 'partner', 'affiliate'].includes(source) || !['all', 'booking', 'payout'].includes(kind)
    || (!sortMatch || !sortFields.includes(sortField))) throw new HttpError(400, 'Choose valid report filters.');
  if ([start, end].some(value => !/^\d{4}-\d{2}-\d{2}$/.test(value) || !dayjs(value).isValid() || dayjs(value).format('YYYY-MM-DD') !== value) || start > end) throw new HttpError(400, 'Choose a valid date range.');
  const page = query.page == null ? 1 : Number(query.page);
  const limit = query.limit == null ? 25 : Number(query.limit);
  if (!Number.isSafeInteger(page) || page < 1 || ![10, 25, 50, 100].includes(limit)) throw new HttpError(400, 'Choose a valid page and page size.');
  const search = text(query.search).toLowerCase().slice(0, 150);
  const status = text(query.status) === 'all' ? '' : text(query.status);
  const paymentMode = text(query.paymentMode);
  const currency = text(query.currency).toUpperCase();
  if (currency && !/^[A-Z]{3}$/.test(currency)) throw new HttpError(400, 'Choose a valid currency.');
  const productId = query.productId == null || query.productId === '' ? null : Number(query.productId);
  if (productId != null && (!Number.isSafeInteger(productId) || productId <= 0)) throw new HttpError(400, 'Choose a valid product.');

  // An ordinary team membership does not expose another affiliate's personal
  // history. Company administrators may see the explicitly linked accounts.
  const links = await PartnerAffiliate.findAll({ where: { partnerId: ctx.partner.id, ...(ctx.admin ? {} : { userId: ctx.actorId ?? 0 }) } });
  const referrals: AffiliateBookingRow[] = [];
  if (links.length) {
    const report = await getAffiliateOverview({ startDate: '2000-01-01', endDate: dayjs().tz('Europe/Warsaw').format('YYYY-MM-DD'),
      currentUserId: ctx.actorId ?? 0, currentRoleSlug: ctx.admin ? 'admin' : 'affiliate', affiliateScopeUserIds: links.map(link => link.userId) });
    referrals.push(...report.bookings.filter(row => row.commissionSource !== 'partner_settlement'));
  }
  const partners = await PartnerBooking.findAll({ where: { partnerId: ctx.partner.id }, order: [['id', 'DESC']] });
  const orderIds = partners.flatMap(row => row.orderId ? [row.orderId] : []);
  const orders = orderIds.length ? await StorefrontOrder.findAll({ where: { id: { [Op.in]: orderIds } }, attributes: ['id', 'publicId'] }) : [];
  const projected = orders.length ? await Booking.findAll({ where: { platform: 'omnilodge', platformOrderId: { [Op.in]: orders.map(row => row.publicId) } }, attributes: ['id', 'platformOrderId'] }) : [];
  const publicOrderIds = new Map(orders.map(order => [String(order.id), order.publicId]));
  const projectedIds = new Map<string, number[]>();
  for (const booking of projected) if (booking.platformOrderId) projectedIds.set(booking.platformOrderId, [...(projectedIds.get(booking.platformOrderId) ?? []), booking.id]);
  for (const ids of projectedIds.values()) ids.sort((a, b) => a - b);
  const sales: PartnerSaleRow[] = [];
  const finances: PartnerFinanceRow[] = [];
  const products = new Map<number, string>();
  for (const row of partners) {
    const selection = row.selection as { customer?: { firstName?: string; lastName?: string }; items?: Array<{ productId: number; quantity: number; experienceDate?: string; experienceTime?: string }> };
    const statement = partnerStatement(row);
    const name = [selection.customer?.firstName, selection.customer?.lastName].filter(Boolean).join(' ');
    const productIds = [...new Set((selection.items ?? []).map(item => Number(item.productId)))];
    const date = row.createdAt.toISOString();
    const total = money(Math.max(0, Number(row.total) - Number(row.refundedAmount)));
    sales.push({ key: `partner:${row.id}`, source: 'partner', reference: row.externalReference, guestName: name, date, experiences: (selection.items ?? []).map(item => ({ product: String(item.productId), date: item.experienceDate ?? '', time: item.experienceTime ?? '', guests: item.quantity })),
      status: row.status, paymentMode: row.paymentMode, paymentStatus: row.paymentReceived ? 'paid' : 'unpaid', currency: 'PLN', total,
      guests: activeStatus(row.status) ? (selection.items ?? []).reduce((sum, item) => sum + Number(item.quantity), 0) : 0,
      commission: statement.commission, paid: money(Math.max(0, statement.commission - statement.commissionOutstanding)), outstanding: statement.commissionOutstanding,
      productIds, products: [], partnerBookingId: row.id, bookingIds: projectedIds.get(publicOrderIds.get(String(row.orderId)) ?? '') ?? [] });
    finances.push({ key: `partner:${row.id}`, source: 'partner', kind: 'booking', date, reference: row.externalReference, guestName: name, currency: 'PLN',
      status: !row.paymentReceived ? 'awaiting_payment' : statement.commissionOutstanding > 0 ? 'outstanding' : 'settled', customerTotal: statement.customerTotal,
      refunded: statement.refunded, commission: statement.commission, transferred: statement.transferred, outstanding: statement.commissionOutstanding, partnerOwes: statement.partnerOwes, statement });
  }
  const grouped = new Map<string, AffiliateBookingRow[]>();
  for (const row of referrals) {
    const key = JSON.stringify([row.affiliateUserId, row.platform, row.platformOrderId || `booking:${row.id}`]);
    grouped.set(key, [...(grouped.get(key) ?? []), row]);
    if (row.productId) products.set(row.productId, row.productName ?? `Product #${row.productId}`);
  }
  for (const [key, rows] of grouped) {
    const first = rows[0];
    const commission = money(rows.reduce((sum, row) => sum + row.affiliateCommissionAmount, 0));
    const paid = money(rows.reduce((sum, row) => sum + (row.isCommissionPaid ? row.affiliateCommissionAmount : 0), 0));
    const total = money(rows.reduce((sum, row) => sum + Math.max(0, Number(row.priceNet ?? row.baseAmount) - Number(row.refundedAmount ?? 0)), 0));
    const date = rows.map(row => row.sourceReceivedAt ?? '').filter(Boolean).sort()[0];
    const currency = first.currency ?? 'UNK';
    if (rows.some(row => (row.currency ?? 'UNK') !== currency)) throw new HttpError(409, 'An affiliate order contains mixed currencies. Review its booking records.');
    const outstanding = money(commission - paid);
    sales.push({ key: `affiliate:${key}`, source: 'affiliate', reference: first.platformOrderId || first.platformBookingId, guestName: first.guestName, date, experiences: rows.map(row => ({ product: row.productName ?? 'Experience', date: row.experienceDate ?? '', time: row.experienceStartAt ? dayjs(row.experienceStartAt).tz('Europe/Warsaw').format('HH:mm') : '', guests: row.partySizeTotal })),
      status: rows.every(row => !activeStatus(row.status ?? 'confirmed')) ? 'cancelled' : rows.some(row => row.status === 'confirmed') ? 'confirmed' : first.status ?? 'unknown',
      paymentMode: 'affiliate', paymentStatus: rows.some(row => row.paymentStatus === 'unpaid') ? 'unpaid' : first.paymentStatus ?? 'unknown',
      currency, total, guests: rows.filter(row => activeStatus(row.status ?? 'confirmed')).reduce((sum, row) => sum + row.partySizeTotal, 0),
      commission, paid, outstanding, productIds: [...new Set(rows.flatMap(row => row.productId ? [row.productId] : []))], products: [...new Set(rows.map(row => row.productName ?? 'Experience'))],
      affiliateUserId: first.affiliateUserId!, affiliateBookings: rows, bookingIds: rows.map(row => row.id).sort((a, b) => a - b) });
    finances.push({ key: `affiliate:${key}`, source: 'affiliate', kind: 'booking', date, reference: first.platformOrderId || first.platformBookingId,
      guestName: first.guestName, currency, status: rows.some(row => row.paymentStatus === 'unpaid') ? 'awaiting_payment' : outstanding > 0 ? paid > 0 ? 'partially_paid' : 'outstanding' : paid > 0 ? 'settled' : 'no_commission',
      customerTotal: total + rows.reduce((sum, row) => sum + Number(row.refundedAmount ?? 0), 0), refunded: rows.reduce((sum, row) => sum + Number(row.refundedAmount ?? 0), 0),
      commission, transferred: paid, outstanding, partnerOwes: null });
  }
  const names = links.length ? await User.findAll({ where: { id: { [Op.in]: links.map(link => link.userId) } }, attributes: ['id', 'firstName', 'lastName'] }) : [];
  const payouts = links.length ? await AffiliatePayoutLog.findAll({ where: { affiliateUserId: { [Op.in]: links.map(link => link.userId) }, paidDate: { [Op.gte]: start, [Op.lte]: end } } }) : [];
  for (const payout of payouts) {
    const name = names.find(user => user.id === payout.affiliateUserId);
    finances.push({ key: `payout:${payout.id}`, source: 'affiliate', kind: 'payout', date: `${payout.paidDate}T12:00:00Z`, reference: `Payout #${payout.id}`,
      guestName: [name?.firstName, name?.lastName].filter(Boolean).join(' '), currency: payout.currencyCode, status: 'paid', customerTotal: null, refunded: null, commission: null,
      transferred: payout.amountMinor / 100, outstanding: null, partnerOwes: null,
      payout: { id: payout.id, affiliateUserId: payout.affiliateUserId, name: [name?.firstName, name?.lastName].filter(Boolean).join(' '), rangeStart: payout.rangeStart, rangeEnd: payout.rangeEnd, note: payout.note } });
  }
  const productRows = await Product.findAll({ where: { id: { [Op.in]: [...new Set(sales.flatMap(row => row.productIds))] } }, attributes: ['id', 'name'] });
  productRows.forEach(row => products.set(row.id, row.name));
  sales.filter(row => row.source === 'partner').forEach(row => { row.products = row.productIds.map(id => products.get(id) ?? `Product #${id}`); row.experiences.forEach(item => { item.product = products.get(Number(item.product)) ?? `Product #${item.product}`; }); });
  const availableCurrencies = [...new Set([...sales.map(row => row.currency), ...finances.map(row => row.currency)])].sort();
  const sourceMatches = (row: { source: string; currency: string }) => (source === 'all' || row.source === source) && (!currency || row.currency === currency);
  const scopeMatches = (row: PartnerSaleRow) => sourceMatches(row) && inPeriod(dateLabel(row.date), start, end) && (!productId || row.productIds.includes(productId))
    && (view !== 'bookings' || !status || row.status === status);
  const trendSales = sales.filter(scopeMatches);
  const saleMatches = (row: PartnerSaleRow) => scopeMatches(row)
    && (!search || `${row.bookingIds?.join(' ') ?? ''} ${row.reference} ${ctx.admin ? row.guestName : ''} ${row.products.join(' ')}`.toLowerCase().includes(search))
    && (view !== 'bookings' || !status || row.status === status) && (!paymentMode || row.paymentMode === paymentMode) && (!productId || row.productIds.includes(productId));
  const filteredSales = sales.filter(saleMatches);
  const allowedSaleKeys = new Set(filteredSales.map(row => row.key));
  const filteredFinance = finances.filter(row => sourceMatches(row) && inPeriod(dateLabel(row.date), start, end) && (kind === 'all' || row.kind === kind)
    && (row.kind !== 'payout' || !search || `${row.reference} ${ctx.admin ? row.guestName : ''} ${ctx.admin ? row.payout?.note ?? '' : ''}`.toLowerCase().includes(search))
    && (row.kind === 'payout' ? !productId && !paymentMode && (!status || row.status === status) : allowedSaleKeys.has(row.key))
    && (!['finance', 'monthly'].includes(view) || !status || row.status === status));
  const sortValue = (row: PartnerSaleRow | PartnerFinanceRow | PartnerMonthlyRow): string | number | null => {
    switch (sortField) {
      case 'date': return 'month' in row ? row.month : row.date;
      case 'reference': return 'bookingIds' in row ? row.bookingIds?.[0] ?? null : 'reference' in row ? row.reference : '';
      case 'source': return 'source' in row ? row.source : '';
      case 'experience': return 'experiences' in row ? row.experiences[0]?.product ?? row.products[0] ?? '' : '';
      case 'experience_date': return 'experiences' in row ? row.experiences.filter(item => item.date).map(item => `${item.date}T${item.time || '00:00'}`).sort()[0] ?? null : null;
      case 'status': return 'status' in row ? row.status : '';
      case 'name': return 'reference' in row ? ctx.admin ? row.guestName ?? '' : row.reference : '';
      case 'total': return 'value' in row ? row.value : 'total' in row ? row.total : row.customerTotal ?? 0;
      case 'commission': return Number(row.commission ?? 0);
      case 'guests': return 'guests' in row ? row.guests : 0;
      case 'bookings': return 'bookings' in row ? row.bookings : 0;
      case 'refunded': return 'refunded' in row ? Number(row.refunded ?? 0) : 0;
      case 'paid': return 'paid' in row ? row.paid : row.transferred;
      case 'outstanding': return Number(row.outstanding ?? 0);
      case 'payouts': return 'payouts' in row ? row.payouts : 'kind' in row && row.kind === 'payout' ? row.transferred : 0;
      case 'partner_owes': return 'partnerOwes' in row ? Number(row.partnerOwes ?? 0) : 0;
      case 'partner_credit': return 'partnerCredit' in row ? row.partnerCredit : 0;
      default: return '';
    }
  };
  const compare = (a: PartnerSaleRow | PartnerFinanceRow | PartnerMonthlyRow, b: PartnerSaleRow | PartnerFinanceRow | PartnerMonthlyRow) => {
    if (moneySortFields.includes(sortField) && a.currency !== b.currency) return a.currency.localeCompare(b.currency);
    const first = sortValue(a), second = sortValue(b);
    // Missing experience dates stay last in both directions.
    if (first == null || second == null) return first == null && second != null ? 1 : second == null && first != null ? -1 : a.key.localeCompare(b.key);
    const result = typeof first === 'number' && typeof second === 'number' ? first - second : String(first).localeCompare(String(second), 'en', { numeric: true, sensitivity: 'base' });
    return result * sortDirection || a.key.localeCompare(b.key);
  };
  const financeKeys = new Set(filteredFinance.filter(row => row.kind === 'booking').map(row => row.key));
  const summarySales = ['finance', 'monthly'].includes(view) ? filteredSales.filter(row => financeKeys.has(row.key)) : filteredSales;
  const currencies = currencyTotals(summarySales);
  const trendCurrencies = currencyTotals(trendSales);
  const payoutTotals: Record<string, number> = {};
  filteredFinance.filter(row => row.kind === 'payout').forEach(row => { payoutTotals[row.currency] = money((payoutTotals[row.currency] ?? 0) + row.transferred); });
  const series = new Map<string, { date: string; bookingCount: number; peopleCount: number; revenue: number; commission: number }>();
  for (const sale of trendSales) {
    const date = dateLabel(sale.date);
    const entry = series.get(date) ?? { date, bookingCount: 0, peopleCount: 0, revenue: 0, commission: 0 };
    entry.bookingCount++; entry.peopleCount += sale.guests;
    if (Object.keys(trendCurrencies).length <= 1) { entry.revenue = money(entry.revenue + (activeStatus(sale.status) ? sale.total : 0)); entry.commission = money(entry.commission + sale.commission); }
    series.set(date, entry);
  }
  const months = new Map<string, PartnerMonthlyRow>();
  const monthEntry = (date: string, currency: string) => {
    const month = dateLabel(date).slice(0, 7), key = `${month}:${currency}`;
    if (!months.has(key)) months.set(key, { key, month, currency, bookings: 0, guests: 0, value: 0, refunded: 0, commission: 0, paid: 0, outstanding: 0, payouts: 0, partnerOwes: 0, partnerCredit: 0 });
    return months.get(key)!;
  };
  for (const sale of summarySales) {
    const entry = monthEntry(sale.date, sale.currency);
    entry.bookings++; entry.guests += sale.guests;
    entry.value = money(entry.value + (activeStatus(sale.status) ? sale.total : 0));
    entry.commission = money(entry.commission + sale.commission); entry.paid = money(entry.paid + sale.paid); entry.outstanding = money(entry.outstanding + sale.outstanding);
  }
  for (const row of filteredFinance) {
    const entry = monthEntry(row.date, row.currency);
    entry.refunded = money(entry.refunded + Number(row.refunded ?? 0));
    entry.partnerOwes = money(entry.partnerOwes + Number(row.partnerOwes ?? 0));
    entry.partnerCredit = money(entry.partnerCredit + Number(row.statement?.partnerCredit ?? 0));
    if (row.kind === 'payout') entry.payouts = money(entry.payouts + row.transferred);
  }
  const monthlyRows = [...months.values()].filter(row => row.bookings || row.guests || row.value || row.refunded || row.commission || row.paid || row.outstanding || row.partnerOwes || row.partnerCredit).sort(compare);
  const allRows = view === 'monthly' ? monthlyRows : view === 'finance' ? filteredFinance.sort(compare) : filteredSales.sort(compare);
  const count = allRows.length;
  const currentPage = Math.min(page, Math.max(1, Math.ceil(count / limit)));
  const pageRows = allRows.slice((currentPage - 1) * limit, currentPage * limit);
  if (view === 'bookings' && !includePaymentCohort) {
    for (const row of pageRows as PartnerSaleRow[]) if (row.partnerBookingId) row.partnerBooking = await partnerBookingDetails(ctx.partner.id, row.partnerBookingId);
  }
  return partnerRevenueView({ ...(includePaymentCohort ? { paymentCohort: summarySales.map(row => ({ source: row.source, partnerBookingId: row.partnerBookingId, affiliateUserId: row.affiliateUserId,
      bookingIds: (row.affiliateBookings ?? []).map(booking => booking.id) })) } : {}), view, rows: partnerCustomerView(pageRows, ctx.admin), count, page: currentPage, limit,
    summary: { bookings: summarySales.length, guests: summarySales.reduce((sum, row) => sum + row.guests, 0), currencies, payoutTotals },
    affiliateAccounts: links.map(link => ({ userId: link.userId, name: names.find(user => user.id === link.userId)?.firstName ?? `Affiliate ${link.userId}` })),
    products: [...products].map(([id, name]) => ({ id, name })), currencies: availableCurrencies, trendCurrencies, dailySeries: [...series.values()].sort((a, b) => a.date.localeCompare(b.date)) }, ctx.admin);
}
