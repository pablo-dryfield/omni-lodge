import { QueryTypes, Transaction, type Model, type ModelStatic } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import { jsonDigest } from '../../utils/canonicalJson.js';
import Currency from '../../models/Currency.js';
import Product from '../../models/Product.js';
import NightReport from '../../models/NightReport.js';
import FinanceAccount from '../models/FinanceAccount.js';
import FinanceCategory from '../models/FinanceCategory.js';
import FinanceVendor from '../models/FinanceVendor.js';
import FinanceClient from '../models/FinanceClient.js';
import FinanceFile from '../models/FinanceFile.js';
import FinanceTransaction from '../models/FinanceTransaction.js';
import { financeLedgerPreviewInput, type FinanceLedgerPreviewInput } from '../../services/mcp/financeLedgerSchemas.js';
import type { VerifiedMcpWriteContext } from '../../services/mcp/delegation.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../../services/mcp/businessReceipts.js';
import { recordFinanceAuditLog } from './auditLogService.js';
import { createFinanceTransaction, updateFinanceTransaction, createFinanceTransfer,
  prepareFinanceTransactionValues, prepareFinanceTransactionChanges, prepareFinanceTransferValues } from './transactionService.js';

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const amount = (value: number) => {
  if (!Number.isSafeInteger(value) || value < -2147483648 || value > 2147483647) throw new HttpError(400, 'Calculated base amount exceeds the ledger integer minor-unit range.');
};

/** Shared native calculation for the read-only preview and the locked write.
 * No provider is called and this function does not save ledger or audit rows. */
export async function prepareLedgerWorkflow(input: FinanceLedgerPreviewInput, actorId: number, transaction: Transaction, lock = false) {
  const parsed = financeLedgerPreviewInput.parse(input);
  const editable = 'data' in parsed ? parsed.data : parsed.changes;
  if (editable.fxRate != null) editable.fxRate = String(Number(editable.fxRate));
  let existing: FinanceTransaction | null = null;
  if (parsed.mode === 'update') {
    existing = await FinanceTransaction.findByPk(parsed.transactionId, { transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
    if (!existing) throw new HttpError(404, 'Transaction not found');
  }
  // The UI includes kind when editing; supply the current kind for partial
  // MCP counterparty edits so the native normalizer cannot silently ignore them.
  const changes = parsed.mode === 'update' ? { kind: existing!.kind, ...parsed.changes } : null;
  const prepared = parsed.mode === 'create' ? await prepareFinanceTransactionValues(parsed.data, actorId, { transaction })
    : parsed.mode === 'transfer' ? await prepareFinanceTransferValues(parsed.data, actorId, { transaction })
    : await prepareFinanceTransactionChanges(existing!, changes!, { transaction });
  const rows = parsed.mode === 'transfer' ? [prepared as Awaited<ReturnType<typeof prepareFinanceTransferValues>>].flatMap(pair => [pair.debit, pair.credit])
    : [parsed.mode === 'update' ? { ...existing!.toJSON(), ...prepared } : prepared] as Array<Record<string, unknown>>;
  const references: Array<{ type: string; id: number | string; name: unknown; currency?: unknown; isActive?: unknown }> = [];
  const revisions: Array<{ type: string; id: number | string; digest: string }> = [];
  const seen = new Set<string>();
  async function reference(type: string, model: ModelStatic<Model>, id: number | string | null | undefined) {
    if (id == null || seen.has(type+':'+id)) return;
    seen.add(type+':'+id);
    const row = await model.findByPk(id, { transaction, ...(lock ? { lock: transaction.LOCK.SHARE } : {}) });
    if (!row) throw new HttpError(400, `${type} reference not found`);
    const data = plain(row) as Record<string, unknown>;
    references.push({ type, id, name: data.name ?? data.originalName ?? null,
      ...(data.currency === undefined ? {} : { currency: data.currency }), ...(data.isActive === undefined ? {} : { isActive: data.isActive }) });
    revisions.push({ type, id, digest: jsonDigest(data) });
  }
  for (const row of rows) {
    amount(Number(row.baseAmountMinor));
    await reference('Account', FinanceAccount, Number(row.accountId));
    await reference('Currency', Currency, String(row.currency));
    await reference('Category', FinanceCategory, row.categoryId as number | null);
    if (row.counterpartyType === 'vendor') await reference('Vendor', FinanceVendor, row.counterpartyId as number | null);
    if (row.counterpartyType === 'client') await reference('Client', FinanceClient, row.counterpartyId as number | null);
    await reference('Invoice file', FinanceFile, row.invoiceFileId as number | null);
    await reference('Product', Product, row.productId as number | null);
    await reference('Night report', NightReport, row.nightReportId as number | null);
  }
  const before = existing ? plain(existing) : null;
  const result = { mode: parsed.mode, before, prepared: plain(prepared), references, previewOnly: true, persistedLedger: false };
  return { ...result, revision: jsonDigest({ mode: parsed.mode, before, prepared: result.prepared, revisions }) };
}

export async function previewLedgerWorkflow(input: FinanceLedgerPreviewInput, actorId: number) {
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
    await sequelize.query('SET TRANSACTION READ ONLY', { transaction });
    return prepareLedgerWorkflow(input, actorId, transaction);
  });
}

/** Native rows, their ordinary audit, reviewed before/after audit, stable
 * creation identity and encrypted recovery receipt share one transaction. */
export async function executeLedgerWorkflow(context: VerifiedMcpWriteContext, input: FinanceLedgerPreviewInput,
  options: { revision: unknown; draftId?: unknown; reason: unknown }) {
  if (typeof options.revision !== 'string' || !/^[a-f0-9]{64}$/.test(options.revision)) throw new HttpError(400, 'A reviewed ledger calculation revision is required.');
  if (typeof options.reason !== 'string' || options.reason.trim().length < 3 || options.reason.length > 1000) throw new HttpError(400, 'A finance audit reason is required.');
  const expected = input.mode === 'transfer' ? 'finance.transfers.create' : `finance.transactions.${input.mode}`;
  if (context.capability !== expected) throw new HttpError(403, 'The reviewed ledger action does not match this workflow.');
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async transaction => {
    await beginMcpBusinessMutation(context, transaction);
    let draft: Record<string, unknown> | null = null;
    if (input.mode !== 'update') {
      const draftId = typeof options.draftId === 'string' ? options.draftId.toLowerCase() : '';
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(draftId)) throw new HttpError(400, 'A stable ledger creation draft UUID is required.');
      draft = { company: context.companyId, user: context.userId, resource: input.mode === 'transfer' ? 'transfers' : 'transactions', draft: draftId };
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `mcp-finance-directory:${draft.company}:${draft.user}:${draft.resource}:${draftId}` }, transaction });
      const [existing] = await sequelize.query('SELECT operation_id FROM mcp_finance_directory_drafts WHERE company_id=:company AND user_id=:user AND resource=:resource AND draft_id=:draft', { replacements: draft, type: QueryTypes.SELECT, transaction });
      if (existing) throw new HttpError(409, 'This ledger draft was already created. Recover its original operation instead of creating it again.');
    }
    const preview = await prepareLedgerWorkflow(input, context.userId, transaction, true);
    if (preview.revision !== options.revision) throw new HttpError(409, 'The ledger transaction or a financial reference changed. Review a new preview.');
    let result: unknown;
    let records: FinanceTransaction[];
    if (input.mode === 'create') { const row = await createFinanceTransaction(input.data, context.userId, { transaction }); result = row; records = [row]; }
    else if (input.mode === 'update') { const row = await updateFinanceTransaction(input.transactionId, { kind: (preview.before as { kind: FinanceTransaction['kind'] }).kind, ...input.changes }, context.userId, { transaction }); result = row; records = [row]; }
    else { const pair = await createFinanceTransfer(input.data, context.userId, { transaction }); result = pair; records = [pair.debit, pair.credit]; }
    const after = plain(result);
    for (const row of records) await recordFinanceAuditLog({ entity: 'finance_transaction', entityId: row.id, action: 'mcp_reviewed_'+input.mode,
      performedBy: context.userId, metadata: { before: preview.before, after, reason: options.reason, operationId: context.operationId }, transaction });
    if (draft) await sequelize.query(`INSERT INTO mcp_finance_directory_drafts(company_id,user_id,resource,draft_id,operation_id,record_id)
      VALUES(:company,:user,:resource,:draft,:operation,:record)`, { replacements: { ...draft, operation: context.operationId, record: records[0].id }, transaction });
    const status = input.mode === 'update' ? 200 : 201;
    await recordMcpBusinessReceipt(context, { status, data: after }, transaction);
    return { status, data: after };
  });
}
