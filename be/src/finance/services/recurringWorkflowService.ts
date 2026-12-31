import { QueryTypes, Transaction, type Model, type ModelStatic } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import { jsonDigest } from '../../utils/canonicalJson.js';
import Currency from '../../models/Currency.js';
import FinanceAccount from '../models/FinanceAccount.js';
import FinanceCategory from '../models/FinanceCategory.js';
import FinanceVendor from '../models/FinanceVendor.js';
import FinanceClient from '../models/FinanceClient.js';
import FinanceFile from '../models/FinanceFile.js';
import FinanceRecurringRule from '../models/FinanceRecurringRule.js';
import { prepareFinanceTransactionChanges } from './transactionService.js';
import { prepareFinanceRecurringRuleCreation, prepareFinanceRecurringRuleChanges,
  findFinanceRecurringRuleOccurrence, createFinanceRecurringRule, updateFinanceRecurringRule,
  deleteFinanceRecurringRule, postFinanceRecurringRuleOccurrence, voidFinanceRecurringRuleOccurrence } from './recurringRuleService.js';
import { financeRecurringPreviewInput, type FinanceRecurringPreviewInput } from '../../services/mcp/financeRecurringSchemas.js';
import type { VerifiedMcpWriteContext } from '../../services/mcp/delegation.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../../services/mcp/businessReceipts.js';
import { recordFinanceAuditLog } from './auditLogService.js';

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
function businessValues(values: Record<string, unknown>) {
  const { completedAt, ...fields } = values;
  return { ...plain(fields), completed: completedAt != null, generatedTimestampsAtSave: true };
}
function nativeUpdateInput(rule: { templateJson: unknown }, changes: Extract<FinanceRecurringPreviewInput, {mode:'update'}>['changes']) {
  return { ...changes, ...(changes.templateJson ? { templateJson: { ...plain(rule.templateJson), ...changes.templateJson } } : {}) };
}

/** Shared native calculation/source snapshot. The caller chooses a PostgreSQL
 * read-only transaction for preview, or its existing locked business transaction
 * for a reviewed write. This function never saves a rule, occurrence or audit. */
export async function prepareRecurringWorkflow(input: FinanceRecurringPreviewInput, actorId: number, transaction: Transaction, lock = false, now = new Date()) {
  const parsed = financeRecurringPreviewInput.parse(input);
  let rule: FinanceRecurringRule | null = null;
  if (parsed.mode !== 'create') {
    rule = await FinanceRecurringRule.findByPk(parsed.ruleId, { transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
    if (!rule) throw new HttpError(404, 'Recurring rule not found');
  }
  let before: unknown = rule ? plain(rule) : null;
  let prepared: Record<string, unknown>;
  let selection: Record<string, unknown> | null = null;
  let lifecycleStopOnly = false;
  const effects: string[] = [];
  if (parsed.mode === 'create') {
    const values = await prepareFinanceRecurringRuleCreation(parsed.data, actorId, { transaction, now });
    prepared = businessValues(values); selection = plain(values.templateJson);
    effects.push('Creates one recurring rule. An active rule can automatically generate planned ledger entries, including past-due occurrences under the native catch-up limits. It does not pay, charge or transfer money.');
  } else if (parsed.mode === 'update') {
    const values = await prepareFinanceRecurringRuleChanges(rule!, nativeUpdateInput(rule!, parsed.changes), actorId, { transaction, now });
    prepared = businessValues(values.changes); lifecycleStopOnly = values.isLifecycleStopOnly;
    if (!lifecycleStopOnly) selection = plain(values.payload.templateJson);
    effects.push('Changes the selected native recurring configuration and calculated next run. Existing ledger occurrences are not rewritten. Active schedules can create future planned entries.');
    if (lifecycleStopOnly) effects.push('Pausing or completing alone preserves native failure history and does not require repairing stale template references.');
  } else if (parsed.mode === 'delete') {
    prepared = { deleteRuleId: parsed.ruleId };
    effects.push('Permanently deletes this recurring rule. Existing ledger occurrences and finance audits remain; their original rule ID is not automatically recreated. No transaction or provider payment is reversed.');
  } else {
    const occurrence = await findFinanceRecurringRuleOccurrence(parsed.ruleId, parsed.transactionId, { transaction, lock });
    if (!['planned','approved'].includes(occurrence.status)) throw new HttpError(409, `Only unposted recurring occurrences can be changed; current status is ${occurrence.status}`);
    const status = parsed.mode === 'post' ? 'paid' as const : 'void' as const;
    const changes = await prepareFinanceTransactionChanges(occurrence, { status }, { transaction });
    before = { rule: plain(rule), occurrence: plain(occurrence) };
    prepared = { transactionId: parsed.transactionId, changes: plain(changes) };
    selection = plain(occurrence);
    effects.push(parsed.mode === 'post'
      ? 'Marks this exact native ledger occurrence paid. No bank/provider transfer or staff payment is executed. Native staff-receipt and volunteer-fund protections still apply.'
      : 'Voids this exact unposted occurrence in the ledger. It does not delete the rule, refund money or alter another occurrence. Native protected workflows still apply.');
  }
  const references: Array<Record<string, unknown>> = [], revisions: Array<Record<string, unknown>> = [];
  async function reference(type: string, model: ModelStatic<Model>, id: number | string | null | undefined) {
    if (id == null) return;
    const record = await model.findByPk(id, { transaction, ...(lock ? { lock: transaction.LOCK.SHARE } : {}) });
    // Lifecycle stops/deletion intentionally skip reference validation. For an
    // existing occurrence, missing legacy metadata must not invent a stronger
    // posting restriction than the native transaction service.
    const data = record ? plain(record) as Record<string, unknown> : null;
    references.push({ type, id, found: Boolean(record), name: data?.name ?? data?.originalName ?? null,
      ...(data?.isActive === undefined ? {} : { isActive: data.isActive }) });
    revisions.push({ type, id, digest: data ? jsonDigest(data) : null });
  }
  if (selection) {
    await reference('Account', FinanceAccount, selection.accountId as number);
    await reference('Currency', Currency, selection.currency as string);
    await reference('Category', FinanceCategory, selection.categoryId as number | null);
    if (selection.counterpartyType === 'vendor') await reference('Vendor', FinanceVendor, selection.counterpartyId as number | null);
    if (selection.counterpartyType === 'client') await reference('Client', FinanceClient, selection.counterpartyId as number | null);
    await reference('Invoice file', FinanceFile, selection.invoiceFileId as number | null);
  }
  const semantic = plain(prepared) as Record<string, unknown>;
  const template = semantic.templateJson as Record<string, unknown> | undefined;
  if (template) template.fxRate = String(Number(template.fxRate ?? 1));
  const sourceDigest = jsonDigest({ mode: parsed.mode, before, prepared: semantic, revisions });
  return { mode: parsed.mode, before, prepared, references, lifecycleStopOnly, effects, sourceDigest,
    previewOnly: true, persistedRules: false, persistedOccurrences: false };
}

export async function previewRecurringWorkflow(input: FinanceRecurringPreviewInput, actorId: number) {
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
    await sequelize.query('SET TRANSACTION READ ONLY', { transaction });
    return prepareRecurringWorkflow(input, actorId, transaction);
  });
}

export async function executeRecurringWorkflow(context: VerifiedMcpWriteContext, input: FinanceRecurringPreviewInput,
  options: { sourceDigest: unknown; draftId?: unknown; reason: unknown }) {
  if (typeof options.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(options.sourceDigest)) throw new HttpError(400, 'A reviewed recurring source revision is required.');
  if (typeof options.reason !== 'string' || options.reason.trim().length < 3 || options.reason.length > 1000) throw new HttpError(400, 'A finance audit reason is required.');
  const expected = input.mode === 'post' || input.mode === 'void' ? `finance.recurring_occurrences.${input.mode}` : `finance.recurring_rules.${input.mode}`;
  if (context.capability !== expected) throw new HttpError(403, 'The reviewed recurring action does not match this workflow.');
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async transaction => {
    await beginMcpBusinessMutation(context, transaction);
    let draft: Record<string, unknown> | null = null;
    if (input.mode === 'create') {
      const draftId = typeof options.draftId === 'string' ? options.draftId.toLowerCase() : '';
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(draftId)) throw new HttpError(400, 'A stable recurring creation draft UUID is required.');
      draft = { company: context.companyId, user: context.userId, resource: 'recurring_rules', draft: draftId };
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `mcp-finance-directory:${draft.company}:${draft.user}:recurring_rules:${draftId}` }, transaction });
      const [existing] = await sequelize.query('SELECT operation_id FROM mcp_finance_directory_drafts WHERE company_id=:company AND user_id=:user AND resource=:resource AND draft_id=:draft', { replacements: draft, type: QueryTypes.SELECT, transaction });
      if (existing) throw new HttpError(409, 'This recurring draft was already created. Recover its original operation instead of creating it again.');
    }
    const now = new Date(), preview = await prepareRecurringWorkflow(input, context.userId, transaction, true, now);
    if (preview.sourceDigest !== options.sourceDigest) throw new HttpError(409, 'The recurring rule, occurrence or a financial reference changed. Review a new preview.');
    let result: unknown, ruleId: number;
    if (input.mode === 'create') { const row = await createFinanceRecurringRule(input.data, context.userId, { transaction, now }); result = row; ruleId = row.id; }
    else {
      ruleId = input.ruleId;
      if (input.mode === 'update') result = await updateFinanceRecurringRule(ruleId, nativeUpdateInput(preview.before as {templateJson:unknown}, input.changes), context.userId, { transaction, now });
      else if (input.mode === 'delete') { await deleteFinanceRecurringRule(ruleId, context.userId, { transaction }); result = null; }
      else if (input.mode === 'post') result = await postFinanceRecurringRuleOccurrence(ruleId, input.transactionId, context.userId, { transaction });
      else result = await voidFinanceRecurringRuleOccurrence(ruleId, input.transactionId, context.userId, { transaction });
    }
    const after = plain(result);
    await recordFinanceAuditLog({ entity: 'finance_recurring_rule', entityId: ruleId, action: 'mcp_reviewed_'+input.mode,
      performedBy: context.userId, metadata: { before: preview.before, after, reason: options.reason, operationId: context.operationId }, transaction });
    if (draft) await sequelize.query(`INSERT INTO mcp_finance_directory_drafts(company_id,user_id,resource,draft_id,operation_id,record_id)
      VALUES(:company,:user,:resource,:draft,:operation,:record)`, { replacements: { ...draft, operation: context.operationId, record: ruleId }, transaction });
    const status = input.mode === 'create' ? 201 : input.mode === 'delete' ? 204 : 200;
    await recordMcpBusinessReceipt(context, { status, data: after }, transaction);
    return { status, data: after };
  });
}
