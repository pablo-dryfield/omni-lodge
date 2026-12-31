import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { jsonDigest } from '../../utils/canonicalJson.js';
import { managerRoles, positiveId, readData, type Capability } from './contracts.js';

const id = positiveId.max(2147483647), reason = z.string().trim().min(3).max(1000);
const optionalText = (max: number) => z.string().max(max).nullable().optional();
const counterparty = z.strictObject({ name: z.string().trim().min(1).max(200), taxId: optionalText(64),
  email: optionalText(160), phone: optionalText(40), defaultCategoryId: id.nullable().optional(), notes: optionalText(10000), isActive: z.boolean().optional() });
type DirectoryDefinition = { resource: string; label: string; data: z.ZodObject<z.ZodRawShape>; effects: readonly string[];
  defaults?: Record<string, unknown>; activeFlag?: boolean };
const definitions = [
  { resource: 'accounts', label: 'Finance account', data: z.strictObject({ name: z.string().trim().min(1).max(120),
    type: z.enum(['cash','bank','stripe','revolut','other']), currency: z.string().regex(/^[A-Z]{3}$/),
    accountHolderName: optionalText(160), accountNumber: optionalText(80), swiftCode: optionalText(32), bankName: optionalText(160),
    bankTransferInstructions: optionalText(10000), openingBalanceMinor: z.number().int().min(-2147483648).max(2147483647).optional(), isActive: z.boolean().optional() }),
    effects: ['Account currency and opening balance affect financial reporting; amounts are integer minor units, not major currency units.',
      'Bank instructions can affect future transfers. This configuration does not execute a transfer or change the balance held by a bank/payment provider.'] },
  { resource: 'categories', label: 'Finance category', data: z.strictObject({ name: z.string().trim().min(1).max(160),
    kind: z.enum(['income','expense']), parentId: id.nullable().optional(), isActive: z.boolean().optional() }),
    effects: ['Category kind, name and hierarchy affect transaction classification and reports. Existing transactions are not automatically reclassified.'] },
  { resource: 'vendors', label: 'Finance vendor', data: counterparty,
    effects: ['Changes vendor contact details and its optional default expense category. Native expense-category validation runs again when saving.',
      'This does not create, approve or pay an expense and does not send a message.'] },
  { resource: 'clients', label: 'Finance client', data: counterparty,
    effects: ['Changes client contact details and its optional default category. This does not create an invoice, charge a customer or send a message.'] },
] as const;
const common = { module: 'Finance', version: 1, pageAnyOf: ['finance'], roles: managerRoles,
  permission: 'Current Finance page and the existing native finance administrator/owner/manager/assistant-manager role boundary; company/account restrictions are rechecked on use.' };

export function buildFinanceDirectoryCapabilities(definitions: readonly DirectoryDefinition[]): Capability[] { return definitions.flatMap(definition => {
  const prefix = `finance.${definition.resource}`, path = `/api/finance/${definition.resource}`;
  const dataSchema: z.ZodObject<z.ZodRawShape> = definition.data;
  const createInput = z.strictObject({ draftId: z.string().uuid(), data: dataSchema, reason });
  const updateInput = z.strictObject({ id, changes: dataSchema.partial().refine(value => Object.keys(value).length > 0, 'Choose at least one editable field.'), reason });
  const deleteInput = z.strictObject({ id, reason });
  const creationData = (data: z.infer<typeof createInput>['data']) => ({ ...(definition.defaults ?? { isActive: true,
    ...(definition.resource === 'accounts' ? { openingBalanceMinor: 0 } : {}) }), ...data });
  const current = async (token: string, capability: string, recordId: number) => {
    const row = await readData(token, capability, `${path}/${recordId}`);
    const parsed = z.looseObject({ id }).safeParse(row);
    if (!parsed.success || parsed.data.id !== recordId) throw new HttpError(502, 'The native finance record response changed.');
    return row as Record<string, unknown>;
  };
  const create: Capability = { ...common, name: prefix+'.create', risk: 'high-impact', recovery: 'transactional-database-receipt-v1',
    description: 'Create one reviewed finance setup record using a stable UUID draft ID. Uses the same native finance validation, audit and role boundary. Configuration does not transfer, charge, settle or refund money. Native record, audit and recovery receipt commit together; recover a lost response rather than creating another record.',
    input: createInput, output: z.json(), backend: `POST ${path}`,
    intent: raw => { const p = createInput.parse(raw); return { data: creationData(p.data) }; },
    preview: async (_token, raw) => {
      const p = createInput.parse(raw), draftId = p.draftId.toLowerCase(), data = creationData(p.data), body = { ...data, mcpDraftId: draftId, mcpReason: p.reason };
      return { summary: `Create ${definition.label}: ${p.data.name ?? p.data.period}`, before: null, change: { ...data, reason: p.reason }, guard: { draftId, data },
        effects: [...definition.effects, 'Creates one native configuration record and actor/time finance audit. Existing native validation and database references can refuse this request.',
          'Use the same draft ID for this proposed creation; do not generate a new ID to retry an uncertain result. The atomic business receipt supports recovery without another insertion.'],
        request: { capability: prefix+'.create', method: 'POST', path, body, write: true } };
    } };
  const update: Capability = { ...common, name: prefix+'.update', risk: 'high-impact', recovery: 'transactional-database-receipt-v1',
    description: 'Update only the selected editable finance setup fields after reviewing the exact current record. Locks and compares its full native revision before saving. Existing native validation, actor/time audit and transaction boundaries apply. This configuration does not execute a financial payment or provider request.',
    input: updateInput, output: z.json(), backend: `PUT ${path}/:id`,
    intent: (raw, preview) => { const p = updateInput.parse(raw); return { id: p.id, changes: p.changes, revision: jsonDigest(preview.before) }; },
    preview: async (token, raw) => {
      const p = updateInput.parse(raw), before = await current(token, prefix+'.update', p.id);
      if (Object.entries(p.changes).every(([key, value]) => JSON.stringify(before[key]) === JSON.stringify(value))) throw new HttpError(409, 'This finance record already matches these values.');
      const body = { ...p.changes, expectedRecordDigest: jsonDigest(before), mcpReason: p.reason };
      return { summary: `Update ${definition.label} #${p.id}`, before, change: { ...p.changes, reason: p.reason }, guard: before,
        effects: [...definition.effects, 'Only the reviewed fields change. A changed or missing record refuses the request and needs a fresh preview.',
          'The record, native finance before/after audit and recovery receipt commit atomically. No automatic provider action is performed.'],
        request: { capability: prefix+'.update', method: 'PUT', path: `${path}/${p.id}`, body, write: true } };
    } };
  const remove: Capability = { ...common, name: prefix+'.delete', risk: 'destructive', recovery: 'transactional-database-receipt-v1',
    description: 'Permanently delete the exact reviewed finance setup record only if the existing database dependencies permit it. Reviews and locks its revision, and records the native audit and business receipt atomically.'+(definition.activeFlag === false ? '' : ' Deactivation may be preferable when history references the record.')+' Does not recreate IDs, erase payments or promise restoration.',
    input: deleteInput, output: z.json(), backend: `DELETE ${path}/:id`,
    intent: (raw, preview) => ({ id: deleteInput.parse(raw).id, revision: jsonDigest(preview.before) }),
    preview: async (token, raw) => {
      const p = deleteInput.parse(raw), before = await current(token, prefix+'.delete', p.id), body = { expectedRecordDigest: jsonDigest(before), mcpReason: p.reason };
      return { summary: `Delete ${definition.label} #${p.id}`, before, change: { deleteId: p.id, reason: p.reason }, guard: before,
        effects: ['Permanently deletes this setup record. Existing references can block deletion.'+(definition.activeFlag === false ? '' : ' Setting isActive=false preserves its history instead.'),
          'No transaction, payment or provider resource is reversed or refunded. There is no automatic recreation of this record or its identifiers.',
          'The deletion, retained finance audit and recovery receipt commit together; lost acknowledgement recovery does not repeat the deletion.'],
        request: { capability: prefix+'.delete', method: 'DELETE', path: `${path}/${p.id}`, body, write: true } };
    } };
  return [create, update, remove];
}); }
export const financeDirectoryCapabilities = buildFinanceDirectoryCapabilities(definitions);
