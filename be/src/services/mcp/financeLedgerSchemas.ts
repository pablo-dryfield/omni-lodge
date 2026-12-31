import { z } from 'zod';

const id = z.number().int().positive().max(2147483647);
const day = z.iso.date().refine(value => !value.startsWith('0000-'), 'Use a PostgreSQL-compatible calendar year.');
const currency = z.string().regex(/^[A-Z]{3}$/);
const minor = z.number().int().min(-2147483648).max(2147483647);
const fxRate = z.union([z.number().positive().max(999999999999).refine(value => Number(value.toFixed(6)) === value, 'Use at most six fractional digits.'),
  z.string().regex(/^\d+(?:\.\d{1,6})?$/).refine(value => Number(value) > 0 && Number(value) <= 999999999999)]);
const text = (max: number) => z.string().max(max).nullable().optional();
const status = z.enum(['planned','approved','awaiting_reimbursement','paid','reimbursed','void']);
const editable = {
  date: day, accountId: id, currency, amountMinor: minor, fxRate: fxRate.optional(), categoryId: id.nullable().optional(),
  counterpartyType: z.enum(['vendor','client','none']).optional(), counterpartyId: id.nullable().optional(),
  paymentMethod: text(60), status: status.optional(), description: text(10000),
  invoiceFileId: id.nullable().optional(), productId: id.nullable().optional(), nightReportId: id.nullable().optional(),
  serviceDate: day.nullable().optional(), tags: z.record(z.string().max(120), z.json()).nullable().optional(),
  receiptGroupKey: text(64), receiptTotalMinor: minor.nullable().optional(), receiptCurrency: currency.nullable().optional(),
  receiptAllocationNote: text(10000), receiptLineOrder: z.number().int().min(0).max(2147483647).nullable().optional(),
};
/** Native UI creation uses the dedicated paired-transfer service. Approval
 * identities, system metadata and protected service options are server-owned. */
export const financeLedgerCreateData = z.strictObject({ ...editable, kind: z.enum(['income','expense','refund']) });
export const financeLedgerChanges = z.strictObject({ ...editable, kind: z.enum(['income','expense','refund','transfer']) })
  .partial().refine(value => Object.keys(value).length > 0, 'Choose at least one editable field.');
export const financeLedgerTransferData = z.strictObject({ fromAccountId: id, toAccountId: id,
  amountMinor: minor.refine(value => value > 0, 'Transfer amount must be positive.'), currency, date: day,
  fxRate: fxRate.optional(), status: status.optional(), description: text(10000),
  tags: z.record(z.string().max(120), z.json()).nullable().optional(),
}).refine(value => value.fromAccountId !== value.toAccountId, 'Transfer accounts must be different.');
export const financeLedgerPreviewInput = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('create'), data: financeLedgerCreateData }),
  z.strictObject({ mode: z.literal('update'), transactionId: id, changes: financeLedgerChanges }),
  z.strictObject({ mode: z.literal('transfer'), data: financeLedgerTransferData }),
]);
export type FinanceLedgerPreviewInput = z.infer<typeof financeLedgerPreviewInput>;
