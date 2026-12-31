import { Transaction, type Model, type ModelStatic } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import FinanceTransaction from '../models/FinanceTransaction.js';
import FinanceAccount from '../models/FinanceAccount.js';
import FinanceVendor from '../models/FinanceVendor.js';
import FinanceCategory from '../models/FinanceCategory.js';
import Currency from '../../models/Currency.js';
import User from '../../models/User.js';
import StaffProfile from '../../models/StaffProfile.js';
import { getConfigValue, refreshConfigCacheKeys } from '../../services/configService.js';
import { jsonDigest } from '../../utils/canonicalJson.js';
import { financePlannedExpensePreviewInput, type FinancePlannedExpensePreviewInput } from '../../services/mcp/financePlannedExpenseSchemas.js';
import type { VerifiedMcpWriteContext } from '../../services/mcp/delegation.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../../services/mcp/businessReceipts.js';
import { prepareFinanceTransactionChanges } from './transactionService.js';
import { preparePlannedExpenseAction, applyPlannedExpenseAction, rethrowPlannedExpenseUpdateError } from './plannedExpenseService.js';
import { recordFinanceAuditLog } from './auditLogService.js';

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const configKeys = ['SCHED_TZ'] as const;

export async function preparePlannedExpenseWorkflow(raw: FinancePlannedExpensePreviewInput, actorId: number,
  allowRecurringUpdate: boolean, transaction: Transaction, lock = false, now = new Date()) {
  const input = financePlannedExpensePreviewInput.parse(raw);
  const row = await FinanceTransaction.findByPk(input.transactionId, { transaction, ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (!row) throw new HttpError(404, 'Transaction not found');
  const proposal = await preparePlannedExpenseAction(row, input.data, actorId, { allowRecurringUpdate, transaction, now });
  if ((proposal.recurringRuleId ? 'recurring' : 'manual') !== input.sourceKind) throw new HttpError(409, 'The expense provenance changed. Choose the matching workflow and review again.');
  let values;
  try { values = await prepareFinanceTransactionChanges(row, proposal.changes, { transaction }); }
  catch (error) { rethrowPlannedExpenseUpdateError(error); }
  const prepared = plain(values) as Record<string, unknown>;
  const meta = prepared.meta as Record<string, unknown>;
  delete meta.plannedExpenseActionAt;
  const references: Array<Record<string, unknown>> = [];
  async function reference(type: string, model: ModelStatic<Model>, id: number | string | null, attributes?: string[]) {
    if (id == null) return;
    const record = await model.findByPk(id, { transaction, ...(attributes ? { attributes } : {}), ...(lock ? { lock: transaction.LOCK.SHARE } : {}) });
    references.push({ type, id, value: plain(record) });
    return record;
  }
  await reference('Account', FinanceAccount, row.accountId);
  await reference('Currency', Currency, row.currency);
  await reference('Category', FinanceCategory, row.categoryId);
  await reference('Vendor', FinanceVendor, row.counterpartyId);
  if (proposal.paidByUserId) {
    const profile = await reference('Staff payer', StaffProfile, proposal.paidByUserId, ['userId','active','financeVendorId']);
    await reference('Payer account', User, proposal.paidByUserId, ['id','firstName','lastName','status','approved']);
    const vendorId = profile?.get('financeVendorId');
    if (typeof vendorId === 'number') await reference('Staff vendor', FinanceVendor, vendorId);
  }
  const before = plain(row), timeZone = String(getConfigValue('SCHED_TZ') ?? 'Europe/Warsaw');
  const sourceDigest = jsonDigest({ sourceKind: input.sourceKind, before, prepared, references, timeZone });
  return { before, prepared, references, sourceDigest, sourceKind: input.sourceKind, paymentDate: proposal.paymentDate,
    timestampsGeneratedAtSave: true, previewOnly: true, persistedLedger: false,
    effects: [proposal.action === 'staff_paid'
      ? 'Records the eligible staff payer and marks the supplier expense awaiting reimbursement. It does not reimburse staff or send a payment.'
      : 'Marks this ordinary planned supplier expense paid in the ledger. It does not instruct a bank, card provider or cash transfer.',
      'Preserves native provenance, recurring permissions, staff-payment receipt protections and Volunteer Fund restrictions.',
      'The selected payment date is bound to the reviewed action; system action timestamps are generated at save.'] };
}

export async function previewPlannedExpenseWorkflow(input: FinancePlannedExpensePreviewInput, actorId: number, allowRecurringUpdate: boolean) {
  await refreshConfigCacheKeys(configKeys);
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
    await sequelize.query('SET TRANSACTION READ ONLY', { transaction });
    return preparePlannedExpenseWorkflow(input, actorId, allowRecurringUpdate, transaction);
  });
}

export async function executePlannedExpenseWorkflow(context: VerifiedMcpWriteContext, raw: FinancePlannedExpensePreviewInput,
  allowRecurringUpdate: boolean, options: { sourceDigest: unknown; reason: unknown }) {
  const input = financePlannedExpensePreviewInput.parse(raw);
  if (context.capability !== `finance.planned_expenses.${input.sourceKind}_action`) throw new HttpError(403, 'The reviewed planned-expense workflow does not match.');
  if (typeof options.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(options.sourceDigest)) throw new HttpError(400, 'A reviewed planned-expense source revision is required.');
  if (typeof options.reason !== 'string' || options.reason.trim().length < 3 || options.reason.length > 1000) throw new HttpError(400, 'A finance audit reason is required.');
  await refreshConfigCacheKeys(configKeys);
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async transaction => {
    await beginMcpBusinessMutation(context, transaction);
    const now = new Date(), preview = await preparePlannedExpenseWorkflow(input, context.userId, allowRecurringUpdate, transaction, true, now);
    if (preview.sourceDigest !== options.sourceDigest) throw new HttpError(409, 'The expense, payer or financial references changed. Review a new preview.');
    const result = await applyPlannedExpenseAction(input.transactionId, { ...input.data, paymentDate: preview.paymentDate }, context.userId,
      { allowRecurringUpdate, transaction, now });
    const after = plain(result);
    await recordFinanceAuditLog({ entity: 'finance_transaction', entityId: result.id, action: 'mcp_reviewed_planned_expense', performedBy: context.userId,
      metadata: { before: preview.before, after, reason: options.reason, operationId: context.operationId }, transaction });
    const outcome = { status: 200, data: { data: after } };
    await recordMcpBusinessReceipt(context, outcome, transaction);
    return outcome;
  });
}
