import dayjs from 'dayjs';
import { Op, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import AffiliatePayoutLog from '../../models/AffiliatePayoutLog.js';
import { PartnerAffiliate, PartnerEvent } from '../../models/Partner.js';
import FinanceTransaction from '../../finance/models/FinanceTransaction.js';
import FinanceFile from '../../finance/models/FinanceFile.js';
import { assertGeneralInvoiceFile } from '../../finance/services/transactionService.js';
import HttpError from '../../errors/HttpError.js';
import type { PartnerContext } from './partnerAccess.js';
import { partnerSalesReport } from './partnerSalesReportService.js';
import { money, positiveId } from './partnerPolicy.js';
import { partnerEvent } from './partnerEvents.js';
import type { PartnerBillingSnapshot } from './partnerBillingService.js';
import { assertPartnerBillingAccess } from './partnerBillingService.js';
import { computeBufferSha256, uploadFinanceFile, deleteFinanceFileFromDrive } from '../../finance/services/driveService.js';

export type PartnerPaymentHistoryRow = {
  key: string; date: string; source: 'partner' | 'affiliate'; type: string;
  reference: string; currency: string; amount: number; appliedAmount: number | null;
  invoice: { name: string; mimeType: string; path: string } | null;
  billing?: Pick<PartnerBillingSnapshot, 'invoiceRequested' | 'gross' | 'net' | 'vat' | 'vatPercent'> | null;
};
type PaymentRecord = { key: string; invoiceFileId: number | null; event?: PartnerEvent; payout?: AffiliatePayoutLog };

const outgoing = (event: PartnerEvent): boolean => Number.isFinite(Number(event.data.amount)) && Number(event.data.amount) > 0 && (
  event.type === 'commission.transferred' ||
  ['settlement.recorded', 'settlement.returned'].includes(event.type) && event.data.direction === 'platform_to_partner'
);
const incoming = (event: PartnerEvent): boolean => Number.isFinite(Number(event.data.amount)) && Number(event.data.amount) > 0 && ['settlement.recorded', 'settlement.returned'].includes(event.type) && event.data.direction === 'partner_to_platform';

/** Use the saved allocation, never guess a partial payment's booking distribution. */
export function appliedAffiliatePayment(payout: Pick<AffiliatePayoutLog, 'bookingIds' | 'bookingAmounts' | 'amountMinor'>, selected: Set<number>): number | null {
  const ids = payout.bookingIds.map(Number);
  if (ids.length && ids.every(id => selected.has(id))) return payout.amountMinor / 100;
  const matched = ids.filter(id => selected.has(id));
  if (!matched.length || !payout.bookingAmounts || matched.some(id => !Number.isSafeInteger(payout.bookingAmounts![String(id)]))) return null;
  const amount = matched.reduce((sum, id) => sum + payout.bookingAmounts![String(id)], 0);
  return amount >= 0 && amount <= payout.amountMinor ? amount / 100 : null;
}

export function partnerPaidDate(value: unknown): string {
  if (value == null) return dayjs().tz('Europe/Warsaw').format('YYYY-MM-DD');
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || !dayjs(value).isValid() || dayjs(value).format('YYYY-MM-DD') !== value) throw new HttpError(400, 'Choose a valid payment date.');
  return value;
}

export async function validatePartnerInvoice(value: unknown, transaction?: Transaction): Promise<number | null> {
  if (value == null) return null;
  const id = positiveId(value);
  try { await assertGeneralInvoiceFile(id, transaction); } catch { throw new HttpError(400, 'Invoice file not found. Upload a Finance invoice file first.'); }
  return id;
}

async function invoiceId(record: PaymentRecord, partnerId: number, transaction?: Transaction): Promise<number | null> {
  const attached = await PartnerEvent.findOne({ where: { partnerId, type: 'payment.invoice.attached', data: { paymentKey: record.key } }, order: [['id', 'DESC']], transaction });
  return attached ? positiveId(attached.data.invoiceFileId) : record.invoiceFileId;
}

async function paymentRecord(ctx: PartnerContext, key: string, transaction?: Transaction): Promise<PaymentRecord> {
  const match = /^(affiliate|event):([1-9]\d*)$/.exec(key);
  if (!match) throw new HttpError(404, 'Payment not found.');
  const id = positiveId(match[2]);
  if (match[1] === 'affiliate') {
    const payout = await AffiliatePayoutLog.findByPk(id, { transaction });
    const link = payout ? await PartnerAffiliate.findOne({ where: { partnerId: ctx.partner.id, userId: payout.affiliateUserId }, transaction }) : null;
    if (!payout || !link || !ctx.admin && ctx.actorId !== payout.affiliateUserId) throw new HttpError(404, 'Payment not found.');
    const finance = payout.financeTransactionId ? await FinanceTransaction.findByPk(payout.financeTransactionId, { attributes: ['id', 'invoiceFileId'], transaction }) : null;
    return { key, payout, invoiceFileId: finance?.invoiceFileId ?? null };
  }
  const event = await PartnerEvent.findOne({ where: { id, partnerId: ctx.partner.id }, transaction });
  if (!event || !(outgoing(event) || incoming(event))) throw new HttpError(404, 'Payment not found.');
  return { key, event, invoiceFileId: event.data.invoiceFileId == null ? null : positiveId(event.data.invoiceFileId) };
}

export async function partnerPaymentInvoice(ctx: PartnerContext, key: string): Promise<FinanceFile> {
  assertPartnerBillingAccess(ctx);
  const record = await paymentRecord(ctx, key);
  const id = await invoiceId(record, ctx.partner.id);
  const file = id ? await FinanceFile.findOne({ where: { id, purpose: 'general' } }) : null;
  if (!file) throw new HttpError(404, 'No invoice is attached to this payment.');
  return file;
}

export async function uploadPartnerPaymentInvoice(ctx: PartnerContext, key: string, file?: Express.Multer.File) {
  assertPartnerBillingAccess(ctx);
  const record = await paymentRecord(ctx, key);
  if (!ctx.admin && (!record.event || !incoming(record.event))) throw new HttpError(403, 'You can upload invoices only for payments from your company to OmniLodge.');
  if (!file?.buffer?.length || !/\.(pdf|png|jpe?g|webp|docx?|xlsx?)$/i.test(file.originalname)) throw new HttpError(400, 'Upload a PDF, image or Office invoice document.');
  if (!ctx.actorId) throw new HttpError(403, 'An authenticated company owner is required.');
  const uploaded = await uploadFinanceFile({ file, uploadedBy: ctx.actorId });
  try {
    await sequelize.transaction(async transaction => {
      const invoice = await FinanceFile.create({ originalName: file.originalname, mimeType: file.mimetype, sizeBytes: file.size, driveFileId: uploaded.driveFileId, driveWebViewLink: uploaded.driveWebViewLink,
        sha256: computeBufferSha256(file.buffer), purpose: 'general', uploadedBy: ctx.actorId, uploadedAt: new Date() }, { transaction });
      const previousInvoiceFileId = await invoiceId(record, ctx.partner.id, transaction);
      await PartnerEvent.create({ partnerId: ctx.partner.id, type: 'payment.invoice.attached', data: { paymentKey: key, invoiceFileId: invoice.id, previousInvoiceFileId }, actorId: ctx.actorId, bookingId: record.event?.bookingId ?? null }, { transaction });
    });
  } catch (error) { await deleteFinanceFileFromDrive(uploaded.driveFileId).catch(() => undefined); throw error; }
  return { saved: true };
}

export async function attachPartnerPaymentInvoice(ctx: PartnerContext, key: string, fileId: unknown) {
  if (!ctx.admin) throw new HttpError(403, 'Only internal management can attach a payment invoice.');
  const id = positiveId(fileId);
  return sequelize.transaction(async transaction => {
    const record = await paymentRecord(ctx, key, transaction);
    await validatePartnerInvoice(id, transaction);
    const previousInvoiceFileId = await invoiceId(record, ctx.partner.id, transaction);
    await partnerEvent(ctx.partner.id, 'payment.invoice.attached', { paymentKey: key, invoiceFileId: id, previousInvoiceFileId }, ctx.actorId, record.event?.bookingId ?? null, transaction);
    return { saved: true };
  });
}

export async function partnerPaymentHistory(ctx: PartnerContext, query: Record<string, unknown>) {
  const direction = query.direction ?? 'outgoing';
  if (!['outgoing', 'incoming'].includes(String(direction))) throw new HttpError(400, 'Choose a valid payment direction.');
  if (direction === 'incoming') assertPartnerBillingAccess(ctx);
  const month = String(query.month ?? '');
  if ((month || direction === 'outgoing') && (!/^\d{4}-\d{2}$/.test(month) || !dayjs(`${month}-01`).isValid() || dayjs(`${month}-01`).format('YYYY-MM') !== month)) throw new HttpError(400, 'Choose a valid statement month.');
  const page = query.page == null ? 1 : Number(query.page);
  if (!Number.isSafeInteger(page) || page < 1) throw new HttpError(400, 'Choose a valid payment history page.');
  const currency = String(query.currency ?? '').trim().toUpperCase();
  const monthStart = `${month}-01`, monthEnd = dayjs(monthStart).endOf('month').format('YYYY-MM-DD');
  const start = typeof query.startDate === 'string' && query.startDate > monthStart ? query.startDate : monthStart;
  const end = typeof query.endDate === 'string' && query.endDate && query.endDate < monthEnd ? query.endDate : monthEnd;
  const report = await partnerSalesReport(ctx, { ...query, ...(direction === 'incoming' ? { source: 'partner' } : {}), view: 'bookings', startDate: month ? start : query.startDate, endDate: month ? end : query.endDate, page: 1, limit: 100 }, true);
  const cohort = report.paymentCohort ?? [];
  const partnerIds = cohort.flatMap(row => row.partnerBookingId ? [row.partnerBookingId] : []);
  const selected = new Map<number, Set<number>>();
  for (const row of cohort) if (row.affiliateUserId) selected.set(row.affiliateUserId, new Set([...(selected.get(row.affiliateUserId) ?? []), ...row.bookingIds]));
  const events = partnerIds.length ? await PartnerEvent.findAll({ where: { partnerId: ctx.partner.id, bookingId: { [Op.in]: partnerIds }, type: { [Op.in]: ['commission.transferred', 'settlement.recorded', 'settlement.returned'] } }, order: [['id', 'ASC']] }) : [];
  const payouts = selected.size ? await AffiliatePayoutLog.findAll({ where: { affiliateUserId: { [Op.in]: [...selected.keys()] } } }) : [];
  const records = new Map<string, PaymentRecord>();
  const result: PartnerPaymentHistoryRow[] = [];
  const seenTransfers = new Set<string>();
  for (const event of events) {
    if (!(direction === 'incoming' ? incoming(event) : outgoing(event)) || (currency && currency !== 'PLN')) continue;
    const transfer = event.type === 'commission.transferred' ? String(event.data.transferId ?? '') : '';
    if (transfer && seenTransfers.has(transfer)) continue;
    if (transfer) seenTransfers.add(transfer);
    const key = `event:${event.id}`, amount = money(Number(event.data.amount));
    records.set(key, { key, event, invoiceFileId: event.data.invoiceFileId == null ? null : positiveId(event.data.invoiceFileId) });
    result.push({ key, source: 'partner', date: typeof event.data.paidDate === 'string' ? event.data.paidDate : event.createdAt.toISOString(),
      type: direction === 'incoming' ? (event.type === 'settlement.returned' ? 'Commission Returned to OmniLodge' : 'Payment to OmniLodge') : event.type === 'commission.transferred' ? 'Stripe Commission Transfer' : event.type === 'settlement.returned' ? 'Partner Credit Payment' : 'Commission Payment',
      reference: transfer || String(event.data.reference ?? `Payment #${event.id}`), currency: 'PLN', amount, appliedAmount: amount, invoice: null });
  }
  for (const payout of direction === 'incoming' ? [] : payouts) {
    const ids = selected.get(payout.affiliateUserId)!;
    if (payout.amountMinor <= 0 || !payout.bookingIds.some(id => ids.has(Number(id))) || currency && payout.currencyCode !== currency) continue;
    const key = `affiliate:${payout.id}`;
    const finance = payout.financeTransactionId ? await FinanceTransaction.findByPk(payout.financeTransactionId, { attributes: ['id', 'invoiceFileId'] }) : null;
    records.set(key, { key, payout, invoiceFileId: finance?.invoiceFileId ?? null });
    result.push({ key, source: 'affiliate', date: payout.paidDate, type: 'Tracking Link Commission Payment', reference: `Payout #${payout.id}`, currency: payout.currencyCode,
      amount: payout.amountMinor / 100, appliedAmount: appliedAffiliatePayment(payout, ids), invoice: null });
  }
  result.sort((a, b) => b.date.localeCompare(a.date) || b.key.localeCompare(a.key));
  const limit = 25, currentPage = Math.min(page, Math.max(1, Math.ceil(result.length / limit)));
  const rows = result.slice((currentPage - 1) * limit, currentPage * limit);
  for (const row of rows) {
    const record = records.get(row.key)!;
    const saved = record.payout?.financeTransactionId
      ? (await FinanceTransaction.findByPk(record.payout.financeTransactionId, { attributes: ['meta'] }))?.meta?.partnerBilling
      : (await PartnerEvent.findOne({ where: { partnerId: ctx.partner.id, type: 'payment.billing.snapshotted', data: { paymentKey: row.key } }, order: [['id', 'DESC']] }))?.data.snapshot;
    if (saved && typeof saved === 'object') {
      const snapshot = saved as PartnerBillingSnapshot;
      if (typeof snapshot.invoiceRequested === 'boolean' && [snapshot.gross, snapshot.net, snapshot.vat, snapshot.vatPercent].every(Number.isFinite) && snapshot.gross === row.amount) {
        row.billing = { invoiceRequested: snapshot.invoiceRequested, gross: snapshot.gross, net: snapshot.net, vat: snapshot.vat, vatPercent: snapshot.vatPercent };
      }
    }
    const id = await invoiceId(records.get(row.key)!, ctx.partner.id);
    const file = id ? await FinanceFile.findOne({ where: { id, purpose: 'general' }, attributes: ['id', 'originalName', 'mimeType'] }) : null;
    if (file && (ctx.admin || ctx.role === 'owner') && !ctx.scopes) row.invoice = { name: file.originalName, mimeType: file.mimeType, path: `/partners/${ctx.partner.id}/payments/${encodeURIComponent(row.key)}/invoice` };
  }
  return { month, rows, count: result.length, page: currentPage, limit };
}
