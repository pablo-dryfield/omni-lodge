import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { callMcpApi } from './gateway.js';
import { jsonDigest } from '../../utils/canonicalJson.js';
import { managerRoles, type Capability } from './contracts.js';
import { financeLedgerCreateData, financeLedgerChanges, financeLedgerTransferData, type FinanceLedgerPreviewInput } from './financeLedgerSchemas.js';

const id = z.number().int().positive().max(2147483647), reason = z.string().trim().min(3).max(1000), draftId = z.string().uuid();
const source = z.looseObject({ revision: z.string().regex(/^[a-f0-9]{64}$/), before: z.json(), prepared: z.json(), references: z.array(z.json()), previewOnly: z.literal(true), persistedLedger: z.literal(false) });
const common = { module: 'Finance', version: 1, pageAnyOf: ['finance'], roles: managerRoles,
  permission: 'Native Finance page/current role, company and account boundaries plus finance-transactions create permission, or view and update for edits. Protected staff payout and volunteer-fund workflows remain protected.' };
const previewPath = '/api/finance/transactions/preview';
async function calculate(token: string, capability: string, body: FinanceLedgerPreviewInput) {
  const result = await callMcpApi(token, { capability, method: 'POST', path: previewPath, body, write: false });
  if (result.status >= 400) throw new HttpError(result.status, 'The native ledger calculation refused this proposal.');
  const parsed = source.safeParse(result.data);
  if (!parsed.success) throw new HttpError(502, 'The native ledger preview response changed.');
  return parsed.data;
}
const definitions = [
  { mode: 'create', name: 'finance.transactions.create', input: z.strictObject({ data: financeLedgerCreateData }),
    writeInput: z.strictObject({ draftId, data: financeLedgerCreateData, reason }), method: 'POST', path: '/api/finance/transactions', backend: 'POST /api/finance/transactions',
    actions: [['finance-transactions','create']], summary: 'Create one finance ledger transaction',
    effect: 'Adds one native income, expense or refund ledger record. Recording paid/refunded status is bookkeeping only; no bank transfer, Stripe charge/refund or staff payout is performed.' },
  { mode: 'update', name: 'finance.transactions.update', input: z.strictObject({ transactionId: id, changes: financeLedgerChanges }),
    writeInput: z.strictObject({ transactionId: id, changes: financeLedgerChanges, reason }), method: 'PUT', path: '/api/finance/transactions', backend: 'PUT /api/finance/transactions/:id',
    actions: [['finance-transactions','view'],['finance-transactions','update']], summary: 'Update one finance ledger transaction',
    effect: 'Changes only the reviewed editable ledger fields and the native recalculated base amount. An existing transfer edit affects that single leg, exactly as the native edit form; it does not edit its paired entry.' },
  { mode: 'transfer', name: 'finance.transfers.create', input: z.strictObject({ data: financeLedgerTransferData }),
    writeInput: z.strictObject({ draftId, data: financeLedgerTransferData, reason }), method: 'POST', path: '/api/finance/transfers', backend: 'POST /api/finance/transfers',
    actions: [['finance-transactions','create']], summary: 'Create a paired finance transfer',
    effect: 'Creates the two native ledger legs together with one generated transfer group. This records a transfer between finance accounts; it does not instruct a bank, Stripe, Revolut or another provider to move money.' },
] as const;
export const financeLedgerCapabilities: Capability[] = definitions.flatMap(definition => {
  const modeInput = (raw: unknown): FinanceLedgerPreviewInput => ({ mode: definition.mode, ...definition.input.parse(raw) }) as FinanceLedgerPreviewInput;
  const preview: Capability = { ...common, name: definition.name+'_preview', risk: 'read', input: definition.input, output: z.json(),
    moduleActions: definition.actions, backend: 'POST '+previewPath,
    description: 'Calculate this exact native ledger proposal, normalized integer minor amounts, FX/base amount, defaults and references without saving rows or audits. Requires the same native mutation permissions. Does not move, approve or pay money. Native protected workflows and missing references can refuse the calculation.',
    request: raw => ({ capability: definition.name+'_preview', method: 'POST', path: previewPath, body: modeInput(raw), write: false }) };
  const write: Capability = { ...common, name: definition.name, risk: 'high-impact', recovery: 'transactional-database-receipt-v1',
    input: definition.writeInput, output: z.json(), moduleActions: definition.actions, backend: definition.backend,
    description: definition.effect+' Requires review/approval of the exact native calculation and its financial references. Ledger rows, native actor/time audit and encrypted recovery receipt commit together. Recover a lost response rather than creating another transaction; creation uses a stable draft UUID. Server-owned approval identity/system metadata and fund/receipt bypass flags are never accepted.',
    intent: (raw, proposal) => { const p = definition.writeInput.parse(raw); return { mode: definition.mode,
      ...('transactionId' in p ? { transactionId: p.transactionId } : {}), prepared: proposal.change, source: proposal.guard }; },
    preview: async (token, raw) => {
      const parsed = definition.writeInput.parse(raw), { reason: auditReason, ...selection } = parsed;
      const input = modeInput('data' in selection ? { data: selection.data } : selection);
      const calculated = await calculate(token, definition.name, input);
      if (definition.mode === 'update' && calculated.before && jsonDigest(calculated.before) === jsonDigest({ ...(calculated.before as object), ...(calculated.prepared as object) })) throw new HttpError(409, 'This transaction already matches the reviewed changes.');
      const body = { ...('data' in input ? input.data : input.changes), expectedPreviewDigest: calculated.revision, mcpReason: auditReason,
        ...('draftId' in selection ? { mcpDraftId: selection.draftId.toLowerCase() } : {}) };
      return { summary: definition.summary, before: calculated.before, change: { prepared: calculated.prepared, references: calculated.references }, guard: { revision: calculated.revision },
        effects: [definition.effect, 'Amounts are integer minor units. FX, base amounts, reference records and current native fund/staff-receipt protections are rechecked under the business transaction lock.',
          'A changed transaction or reference requires a new preview. The immutable audit and receipt support recovery; no automatic reversal, provider action or financial payment is promised.'],
        request: { capability: definition.name, method: definition.method, path: definition.path+('transactionId' in input ? '/'+input.transactionId : ''), body, write: true } };
    } };
  return [preview, write];
});
