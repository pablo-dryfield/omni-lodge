import { z } from 'zod';
import { financeLedgerCreateData } from './financeLedgerSchemas.js';

const id = z.number().int().positive().max(2147483647);
const ledger = financeLedgerCreateData.shape;
/** Editable native template fields only. Approval identities, execution
 * cursors and system metadata remain server-owned. */
const template = z.strictObject({ kind: z.enum(['income','expense']), accountId: id,
  currency: ledger.currency, amountMinor: ledger.amountMinor.refine(value=>value>0,'Recurring amounts must be positive.'),
  fxRate: ledger.fxRate.unwrap().nullable().optional(), categoryId: id,
  counterpartyType: z.enum(['vendor','client']).optional(), counterpartyId: id,
  paymentMethod: ledger.paymentMethod, status: z.literal('planned').optional(),
  description: z.string().max(5000).nullable().optional(), tags: ledger.tags,
});
export const financeRecurringCreateData = z.strictObject({ kind: z.enum(['income','expense']), templateJson: template,
  frequency: z.enum(['daily','weekly','monthly','quarterly','yearly']), interval: z.number().int().min(1).max(365).optional(),
  byMonthDay: z.number().int().min(1).max(31).nullable().optional(), startDate: ledger.date,
  endDate: ledger.date.nullable().optional(), timezone: z.string().trim().min(1).max(64),
  status: z.enum(['active','paused','completed']).optional(),
});
export const financeRecurringChanges = financeRecurringCreateData.omit({templateJson:true}).partial()
  .extend({templateJson:template.partial().refine(value=>Object.keys(value).length>0,'Choose at least one editable template field.').optional()})
  .refine(value=>Object.keys(value).length>0,'Choose at least one editable field.');
export const financeRecurringPreviewInput = z.discriminatedUnion('mode',[
  z.strictObject({mode:z.literal('create'),data:financeRecurringCreateData}),
  z.strictObject({mode:z.literal('update'),ruleId:id,changes:financeRecurringChanges}),
  z.strictObject({mode:z.literal('delete'),ruleId:id}),
  z.strictObject({mode:z.literal('post'),ruleId:id,transactionId:id}),
  z.strictObject({mode:z.literal('void'),ruleId:id,transactionId:id}),
]);
export type FinanceRecurringPreviewInput = z.infer<typeof financeRecurringPreviewInput>;
