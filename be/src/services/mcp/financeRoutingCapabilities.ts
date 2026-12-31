import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import type { Capability } from './contracts.js';
import { callMcpApi } from './gateway.js';
import { financeRoutingData, financeRoutingChanges, financeRoutingIds, financeRoutingPreviewInput } from './financeRoutingSchemas.js';

const id = z.number().int().positive().max(2147483647), reason = z.string().trim().min(3).max(1000);
const source = z.looseObject({ sourceDigest: z.string().regex(/^[a-f0-9]{64}$/), before: z.json(), prepared: z.array(z.json()),
  references: z.array(z.json()), effects: z.array(z.string()), previewOnly: z.literal(true), persistedRules: z.literal(false), persistedPayments: z.literal(false) });
const common = { module: 'Finance', version: 1, pageAnyOf: ['finance'], roles: ['admin','owner'],
  permission: 'Existing Finance page and administrator/owner-only settlement configuration authority. Current company/product restrictions, native reference and pay-period history protections are rechecked.' };
const base = '/api/finance/settlement-rules';
const definitions = [
  { mode: 'create', input: z.strictObject({ draftId: z.string().uuid(), data: financeRoutingData, reason }),
    method: 'POST', backend: 'POST '+base, summary: 'Create a future compensation routing rule' },
  { mode: 'update', input: z.strictObject({ ruleId: id, changes: financeRoutingChanges, reason }),
    method: 'PUT', backend: 'PUT '+base+'/:id', summary: 'Update a compensation routing rule' },
  { mode: 'deactivate', input: z.strictObject({ ruleId: id, reason }),
    method: 'DELETE', backend: 'DELETE '+base+'/:id', summary: 'Deactivate a future compensation routing rule' },
  { mode: 'bulk_update', input: z.strictObject({ ruleIds: financeRoutingIds, changes: financeRoutingChanges, reason }),
    method: 'PUT', backend: 'PUT '+base+'/bulk', summary: 'Update selected compensation routing rules together' },
] as const;
export const financeRoutingCapabilities: Capability[] = [
  { ...common, name: 'finance.settlement_rules.preview', risk: 'read', input: financeRoutingPreviewInput, output: source,
    backend: 'POST '+base+'/preview',
    description: 'Calculate exact native future compensation-routing creation, edit, deactivation or sequential bulk changes inside a PostgreSQL read-only transaction. Shows normalized fields, reference labels and effects. Saves no rule, audit, earnings or payment. Existing monthly boundaries, immutable begun history, overlap, staff/component/fund and base-currency checks remain authoritative.',
    request: raw => ({ capability: 'finance.settlement_rules.preview', method: 'POST', path: base+'/preview', body: financeRoutingPreviewInput.parse(raw), write: false }) },
  ...definitions.map((definition): Capability => ({ ...common, name: 'finance.settlement_rules.'+definition.mode,
    risk: definition.mode === 'deactivate' ? 'destructive' : 'high-impact', input: definition.input, output: z.json(),
    backend: definition.backend, recovery: 'transactional-database-receipt-v1',
    description: definition.summary+' after review of its exact native calculation. Uses native administrator/owner authority and history protections; deactivation retains the record rather than deleting it. The selected changes, native before/after/reason audit, stable creation identity and encrypted receipt commit atomically. Bulk edits follow selected order and all roll back if one fails. No existing payout is rewritten or paid, and no money is moved to a fund or provider. Recover an uncertain result without repeating it.',
    intent: (_raw, preview) => ({ mode: definition.mode, sourceDigest: (preview.guard as { sourceDigest: string }).sourceDigest }),
    preview: async (token, raw) => {
      const p = definition.input.parse(raw);
      const selection = financeRoutingPreviewInput.parse('data' in p ? { mode: 'create', data: p.data }
        : 'ruleIds' in p ? { mode: 'bulk_update', ruleIds: p.ruleIds, changes: p.changes }
        : 'changes' in p ? { mode: 'update', ruleId: p.ruleId, changes: p.changes } : { mode: 'deactivate', ruleId: p.ruleId });
      const result = await callMcpApi(token, { capability: 'finance.settlement_rules.'+definition.mode, method: 'POST', path: base+'/preview', body: selection, write: false });
      if (result.status >= 400) throw new HttpError(result.status, 'The native routing rules refused this proposal.');
      const parsed = source.safeParse(result.data);
      if (!parsed.success) throw new HttpError(502, 'The native routing preview response changed.');
      const quoted = parsed.data;
      const editable = 'data' in selection ? selection.data : 'ruleIds' in selection ? { ruleIds: selection.ruleIds, changes: selection.changes }
        : 'changes' in selection ? selection.changes : {};
      const body = { ...editable,
        expectedSourceDigest: quoted.sourceDigest, mcpReason: p.reason, ...('draftId' in p ? { mcpDraftId: p.draftId.toLowerCase() } : {}) };
      return { summary: definition.summary, before: quoted.before, change: { prepared: quoted.prepared, references: quoted.references },
        guard: { sourceDigest: quoted.sourceDigest }, effects: [...quoted.effects,
          'Changed configuration or references require a new review. The audit and recovery receipt commit with all selected rules. No provider payment or automatic reversal is performed.'],
        request: { capability: 'finance.settlement_rules.'+definition.mode, method: definition.method,
          path: base+('ruleIds' in selection ? '/bulk' : 'ruleId' in selection ? '/'+selection.ruleId : ''), body, write: true } };
    },
  })),
];
