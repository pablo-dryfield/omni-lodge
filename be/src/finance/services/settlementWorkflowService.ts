import { QueryTypes, Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import CompensationSettlementRule from '../../models/CompensationSettlementRule.js';
import CompensationComponent from '../../models/CompensationComponent.js';
import User from '../../models/User.js';
import VolunteerFund from '../models/VolunteerFund.js';
import { getConfigValue, refreshConfigCacheKeys } from '../../services/configService.js';
import { jsonDigest } from '../../utils/canonicalJson.js';
import { financeRoutingPreviewInput, type FinanceRoutingPreviewInput } from '../../services/mcp/financeRoutingSchemas.js';
import type { VerifiedMcpWriteContext } from '../../services/mcp/delegation.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../../services/mcp/businessReceipts.js';
import { recordFinanceAuditLog } from './auditLogService.js';
import { prepareSettlementRuleCreation, prepareSettlementRuleChanges, createSettlementRule, updateSettlementRule,
  deactivateSettlementRule, lockSettlementRuleWrites, type SettlementRuleInput } from './compensationSettlementRuleService.js';

const plain = (value: unknown) => JSON.parse(JSON.stringify(value));
const configKeys = ['FINANCE_BASE_CURRENCY'] as const;
type VirtualRule = SettlementRuleInput & { id: number };

/** One native proposal over an exact configuration snapshot. The virtual rows
 * reproduce the native bulk loop's sequential overlap checks without saving. */
export async function prepareSettlementWorkflow(raw: FinanceRoutingPreviewInput, transaction: Transaction, lock = false) {
  const input = financeRoutingPreviewInput.parse(raw);
  const rules = await CompensationSettlementRule.findAll({ order: [['id','ASC']], transaction,
    ...(lock ? { lock: transaction.LOCK.UPDATE } : {}) });
  const virtual = new Map<number, VirtualRule>(rules.map(rule => [rule.id, plain(rule)]));
  const before: unknown[] = [], prepared: Array<SettlementRuleInput & { id?: number }> = [];
  if (input.mode === 'create') prepared.push(await prepareSettlementRuleCreation(input.data, transaction, false, [...virtual.values()]));
  else for (const id of input.mode === 'bulk_update' ? input.ruleIds : [input.ruleId]) {
    const rule = rules.find(row => row.id === id);
    if (!rule) throw new HttpError(404, 'Settlement rule not found.');
    before.push(plain(rule));
    const changes = input.mode === 'deactivate' ? { isActive: false } : input.changes;
    const values = await prepareSettlementRuleChanges(rule, changes, transaction, false, [...virtual.values()]);
    prepared.push({ id, ...values }); virtual.set(id, { id, ...values });
  }
  const references: Array<Record<string, unknown>> = [], seen = new Set<string>();
  for (const rule of prepared) {
    if (rule.userId && !seen.has('user:'+rule.userId)) {
      seen.add('user:'+rule.userId);
      const row = await User.findByPk(rule.userId, { attributes: ['id','firstName','lastName'], transaction,
        ...(lock ? { lock: transaction.LOCK.SHARE } : {}) });
      references.push({ type: 'User', id: rule.userId, value: plain(row) });
    }
    if (rule.componentId && !seen.has('component:'+rule.componentId)) {
      seen.add('component:'+rule.componentId);
      const row = await CompensationComponent.findByPk(rule.componentId, { attributes: ['id','name','category'], transaction,
        ...(lock ? { lock: transaction.LOCK.SHARE } : {}) });
      references.push({ type: 'Compensation component', id: rule.componentId, value: plain(row) });
    }
    if (rule.fundId && !seen.has('fund:'+rule.fundId)) {
      seen.add('fund:'+rule.fundId);
      const row = await VolunteerFund.findByPk(rule.fundId, { attributes: ['id','name','currency','isActive'], transaction,
        ...(lock ? { lock: transaction.LOCK.SHARE } : {}) });
      references.push({ type: 'Volunteer fund', id: rule.fundId, value: plain(row) });
    }
  }
  const currency = String(getConfigValue('FINANCE_BASE_CURRENCY') ?? 'PLN').trim().toUpperCase();
  const sourceDigest = jsonDigest({ mode: input.mode, rules: plain(rules), prepared, references, currency });
  return { mode: input.mode, before: input.mode === 'create' ? null : before, prepared, references, currency, sourceDigest,
    effects: [input.mode === 'deactivate'
      ? 'Deactivates this future routing rule and retains its row and history. Native restrictions prevent changing routing that has already begun.'
      : 'Changes compensation routing configuration only. No earnings are recalculated, paid, transferred or moved into a fund by this action.',
    'New rules must begin on a future calendar-month boundary. Begun and ended routing history remains protected by the native rules.',
    'Bulk edits follow the selected order and commit together; a refused row rolls back the entire batch.'],
    previewOnly: true, persistedRules: false, persistedPayments: false };
}

export async function previewSettlementWorkflow(input: FinanceRoutingPreviewInput) {
  await refreshConfigCacheKeys(configKeys);
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
    await sequelize.query('SET TRANSACTION READ ONLY', { transaction });
    return prepareSettlementWorkflow(input, transaction);
  });
}

export async function executeSettlementWorkflow(context: VerifiedMcpWriteContext, raw: FinanceRoutingPreviewInput,
  options: { sourceDigest: unknown; draftId?: unknown; reason: unknown }) {
  const input = financeRoutingPreviewInput.parse(raw);
  if (context.capability !== 'finance.settlement_rules.'+input.mode) throw new HttpError(403, 'The reviewed routing action does not match this workflow.');
  if (typeof options.sourceDigest !== 'string' || !/^[a-f0-9]{64}$/.test(options.sourceDigest)) throw new HttpError(400, 'A reviewed routing source revision is required.');
  if (typeof options.reason !== 'string' || options.reason.trim().length < 3 || options.reason.length > 1000) throw new HttpError(400, 'A finance audit reason is required.');
  await refreshConfigCacheKeys(configKeys);
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async transaction => {
    // Take the native writer lock before the transaction's first snapshot read.
    await lockSettlementRuleWrites(transaction);
    await beginMcpBusinessMutation(context, transaction);
    let draft: Record<string, unknown> | null = null;
    if (input.mode === 'create') {
      const draftId = typeof options.draftId === 'string' ? options.draftId.toLowerCase() : '';
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(draftId)) throw new HttpError(400, 'A stable routing creation draft UUID is required.');
      draft = { company: context.companyId, user: context.userId, resource: 'settlement_rules', draft: draftId };
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `mcp-finance-directory:${context.companyId}:${context.userId}:settlement_rules:${draftId}` }, transaction });
      const [existing] = await sequelize.query('SELECT operation_id FROM mcp_finance_directory_drafts WHERE company_id=:company AND user_id=:user AND resource=:resource AND draft_id=:draft', { replacements: draft, type: QueryTypes.SELECT, transaction });
      if (existing) throw new HttpError(409, 'This routing draft was already created. Recover its original operation instead of creating it again.');
    }
    const preview = await prepareSettlementWorkflow(input, transaction, true);
    if (preview.sourceDigest !== options.sourceDigest) throw new HttpError(409, 'Routing configuration, references or currency changed. Review a new preview.');
    const changed: CompensationSettlementRule[] = [];
    if (input.mode === 'create') changed.push(await createSettlementRule(input.data, context.userId, transaction));
    else if (input.mode === 'deactivate') changed.push(await deactivateSettlementRule(input.ruleId, context.userId, transaction));
    else for (const id of input.mode === 'bulk_update' ? input.ruleIds : [input.ruleId]) changed.push(await updateSettlementRule(id, input.changes, context.userId, transaction));
    const includes = [{ model: User, as: 'targetUser', attributes: ['id','firstName','lastName'] },
      { model: CompensationComponent, as: 'component', attributes: ['id','name','slug','category'] },
      { model: VolunteerFund, as: 'fund', attributes: ['id','name','slug','currency','isActive'] }];
    const hydrated = [];
    for (const row of changed) hydrated.push(await CompensationSettlementRule.findByPk(row.id, { include: includes, transaction }));
    const after = plain(hydrated);
    await recordFinanceAuditLog({ entity: 'compensation_settlement_rule', entityId: changed[0].id,
      action: 'mcp_reviewed_'+input.mode, performedBy: context.userId,
      metadata: { before: preview.before, after, reason: options.reason, operationId: context.operationId }, transaction });
    if (draft) await sequelize.query(`INSERT INTO mcp_finance_directory_drafts(company_id,user_id,resource,draft_id,operation_id,record_id)
      VALUES(:company,:user,:resource,:draft,:operation,:record)`, { replacements: { ...draft, operation: context.operationId, record: changed[0].id }, transaction });
    const outcome = { status: input.mode === 'create' ? 201 : 200, data: input.mode === 'bulk_update' ? after : after[0] };
    await recordMcpBusinessReceipt(context, outcome, transaction);
    return outcome;
  });
}
