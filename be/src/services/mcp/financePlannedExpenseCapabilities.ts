import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { managerRoles, type Capability } from './contracts.js';
import { callMcpApi } from './gateway.js';
import { financePlannedExpenseData, financePlannedExpensePreviewInput } from './financePlannedExpenseSchemas.js';
const id = z.number().int().positive().max(2147483647), reason = z.string().trim().min(3).max(1000);
const source = z.looseObject({ sourceDigest: z.string().regex(/^[a-f0-9]{64}$/), before: z.json(), prepared: z.json(), references: z.array(z.json()),
  sourceKind: z.enum(['manual','recurring']), paymentDate: z.iso.date(), timestampsGeneratedAtSave: z.literal(true),
  previewOnly: z.literal(true), persistedLedger: z.literal(false), effects: z.array(z.string()) });
const common = { module: 'Finance', version: 1, roles: managerRoles, pageAnyOf: ['finance'],
  permission: 'Native Finance page/current role, company and product boundaries, transaction-view/update, plus recurring-update for recurring-derived expenses. Native supplier, staff-payout and Volunteer Fund protections remain authoritative.' };
const actions = [['finance-transactions','view'],['finance-transactions','update']] as const;
const previewPath = '/api/finance/transactions/planned-expense-preview';
const input = z.strictObject({ transactionId: id, data: financePlannedExpenseData, reason });
export const financePlannedExpenseCapabilities: Capability[] = [
  { ...common, name: 'finance.planned_expenses.preview', risk: 'read', input: financePlannedExpensePreviewInput, output: source,
    moduleActions: actions, backend: 'POST '+previewPath,
    description: 'Calculate the native quick action for an ordinary planned supplier expense or recurring-derived expense in a PostgreSQL read-only transaction. Shows the exact payment date, status, payer/provenance and references without saving rows or audits. Recurring-update is checked dynamically for recurring records; manual expenses do not require it. This records bookkeeping only and does not send money.',
    request: raw => ({ capability: 'finance.planned_expenses.preview', method: 'POST', path: previewPath, body: financePlannedExpensePreviewInput.parse(raw), write: false }) },
  ...(['manual','recurring'] as const).map((sourceKind): Capability => ({ ...common, name: `finance.planned_expenses.${sourceKind}_action`,
    risk: 'high-impact', input, output: z.json(), recovery: 'transactional-database-receipt-v1',
    moduleActions: sourceKind === 'recurring' ? [...actions,['finance-recurring','update']] : actions,
    backend: 'POST /api/finance/transactions/:id/planned-expense-action',
    description: `Apply the reviewed native quick action to an exact ${sourceKind} planned supplier expense. Mark it paid or attribute an eligible staff payer and mark awaiting reimbursement. Uses native permissions and protected workflows; it never pays/reimburses staff, charges a card or instructs a bank transfer. The explicit reviewed date, native ledger change, before/after/reason audit and encrypted recovery receipt commit together. Changing provenance, references or payer needs a fresh review. Recover uncertain results without repeating the action.`,
    intent: (_raw, preview) => ({ sourceKind, sourceDigest: (preview.guard as { sourceDigest: string }).sourceDigest }),
    preview: async (token, raw) => {
      const p = input.parse(raw), selection = { sourceKind, transactionId: p.transactionId, data: p.data };
      const result = await callMcpApi(token, { capability: `finance.planned_expenses.${sourceKind}_action`, method: 'POST', path: previewPath, body: selection, write: false });
      if (result.status >= 400) throw new HttpError(result.status, 'The native planned-expense workflow refused this proposal.');
      const parsed = source.safeParse(result.data);
      if (!parsed.success) throw new HttpError(502, 'The native planned-expense preview response changed.');
      const quoted = parsed.data;
      if (quoted.sourceKind !== sourceKind) throw new HttpError(502, 'The native planned-expense provenance response changed.');
      return { summary: p.data.action === 'pay' ? 'Record this planned supplier expense paid' : 'Record the staff payer and reimbursement liability',
        before: quoted.before, change: { prepared: quoted.prepared, references: quoted.references, paymentDate: quoted.paymentDate }, guard: { sourceDigest: quoted.sourceDigest },
        effects: [...quoted.effects,'A lost acknowledgement recovers the atomic native outcome without replaying it. No provider payment, automatic reversal or customer notification is performed.'],
        request: { capability: `finance.planned_expenses.${sourceKind}_action`, method: 'POST', path: `/api/finance/transactions/${p.transactionId}/planned-expense-action`,
          body: { ...p.data, paymentDate: quoted.paymentDate, expectedSourceDigest: quoted.sourceDigest, mcpReason: p.reason }, write: true } };
    },
  })),
];
