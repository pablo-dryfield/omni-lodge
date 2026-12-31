import { z } from 'zod';
const id = z.number().int().positive().max(2147483647);
const paymentDate = z.iso.date().optional();
export const financePlannedExpenseData = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('pay'), paymentDate }),
  z.strictObject({ action: z.literal('staff_paid'), paidByUserId: id, paymentDate }),
]);
export const financePlannedExpensePreviewInput = z.strictObject({
  sourceKind: z.enum(['manual','recurring']), transactionId: id, data: financePlannedExpenseData,
});
export type FinancePlannedExpensePreviewInput = z.infer<typeof financePlannedExpensePreviewInput>;
