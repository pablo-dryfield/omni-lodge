import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import { encryptSecret, decryptSecret } from '../configEncryptionService.js';
import { canonicalJson, resultDigest } from './canonicalJson.js';
import { assertVerifiedMcpWriteContext, type VerifiedMcpWriteContext } from './delegation.js';
import { redactMcpResult } from './safety.js';
import { getConfigValue } from '../configService.js';

const begun = new WeakMap<Transaction, Set<string>>();
export const RECEIPT_CAPABILITIES: ReadonlySet<string> = new Set([
  'schedules.assign_staff','messages.send_saved_email','counters.assign_event_route','counters.release_event_route',
  'counters.prepare_event_routes','tasks.reassign_staff_followup','bank_transfer.create','counters.create_or_load',
  'enquiries.update_followup','enquiries.update_template','enquiries.remove_contents','settings.update_config',
  'catalog.addons.create','catalog.addons.update','catalog.addons.delete',
  'catalog.venues.create','catalog.venues.update','catalog.venues.delete',
  'catalog.payment_methods.create','catalog.payment_methods.update','catalog.payment_methods.delete',
  'catalog.product_types.create','catalog.product_types.update','catalog.product_types.delete',
  'catalog.currencies.create','catalog.currencies.update','catalog.currencies.delete',
  'messages.create_recipient_group','messages.update_recipient_group','messages.delete_recipient_group','messages.mark_read',
  'messages.pause_dispatch','messages.resume_dispatch','messages.cancel_dispatch',
  'partners.update_notifications','partners.update_payment_details','partners.save_sales_page',
  'partners.save_package',
  'partners.create_company','partners.update_agreement','partners.save_member',
  'partners.enable_tracking',
  'partners.save_tracking_link',
  'meta.prepare_operation','meta.prepare_workflow',
  'finance.accounts.create','finance.accounts.update','finance.accounts.delete',
  'finance.categories.create','finance.categories.update','finance.categories.delete',
  'finance.vendors.create','finance.vendors.update','finance.vendors.delete',
  'finance.clients.create','finance.clients.update','finance.clients.delete',
  'finance.transactions.create','finance.transactions.update','finance.transfers.create',
  'finance.budgets.create','finance.budgets.update','finance.budgets.delete',
  'finance.recurring_rules.create','finance.recurring_rules.update','finance.recurring_rules.delete',
  'finance.recurring_occurrences.post','finance.recurring_occurrences.void',
  'finance.settlement_rules.create','finance.settlement_rules.update','finance.settlement_rules.deactivate','finance.settlement_rules.bulk_update',
  'finance.planned_expenses.manual_action','finance.planned_expenses.recurring_action',
  'social_planner.create','social_planner.update_brief','social_planner.archive',
  'social_planner.plan','social_planner.start_production',
]);
type Cipher = ReturnType<typeof encryptSecret>;
export type BusinessReceipt = {
  operation_id: string; grant_id: string; user_id: number; company_id: string;
  capability: string; request_hash: string; version: number; outcome_encrypted: Cipher; outcome_hash: string;
};

/** Hold the operation row until the business transaction commits. A recovery
 * check cannot pass an in-flight mutation, and the same context cannot repeat it. */
export async function beginMcpBusinessMutation(context: VerifiedMcpWriteContext, transaction: Transaction): Promise<void> {
  assertVerifiedMcpWriteContext(context);
  if (!RECEIPT_CAPABILITIES.has(context.capability)) throw new HttpError(403, 'This workflow has no verified transactional receipt adapter.');
  await lockMcpApprovedAttempt(context, transaction);
  const [receipt] = await sequelize.query<{ operation_id: string }>('SELECT operation_id FROM mcp_business_receipts WHERE operation_id=:id', {
    replacements: { id: context.operationId }, type: QueryTypes.SELECT, transaction,
  });
  if (receipt) throw new HttpError(409, 'This business mutation already has a committed receipt. Recover its result instead of repeating it.');
  const operations = begun.get(transaction) ?? new Set<string>();
  if (operations.has(context.operationId)) throw new HttpError(409, 'The operation already began in this transaction.');
  operations.add(context.operationId); begun.set(transaction, operations);
}

/** Shared claim fence for registered database mutations and one-shot provider
 * adapters. Completion bookkeeping must not use this fresh-action check. */
export async function lockMcpApprovedAttempt(context: VerifiedMcpWriteContext, transaction: Transaction): Promise<void> {
  assertVerifiedMcpWriteContext(context);
  // Delegation authentication just refreshed these keys. Do not acquire another
  // pool connection for a configuration refresh while this transaction owns one.
  if (getConfigValue('MCP_INTEGRATION_ENABLED') !== true || getConfigValue('MCP_WRITES_ENABLED') !== true
    || getConfigValue('MCP_COMPANY_ID') !== context.companyId
    || String(getConfigValue('MCP_PUBLIC_ORIGIN')).replace(/\/$/, '') + '/api/mcp' !== context.resource) {
    throw new HttpError(403, 'The business connection is suspended or changed.');
  }
  const [operation] = await sequelize.query<{ id: string }>(`SELECT id FROM mcp_operations WHERE id=:id AND grant_id=:grant
    AND user_id=:user AND company_id=:company AND capability=:capability AND request_hash=:hash
    AND status='running' AND approved_by=:user AND approved_at IS NOT NULL AND expires_at>now()
    AND EXISTS(SELECT 1 FROM mcp_grants g WHERE g.id=:grant AND g.user_id=:user AND g.company_id=:company
      AND g.resource=:resource AND g.revoked_at IS NULL AND g.expires_at>now() AND g.scopes @> '["app:write"]'::jsonb) FOR UPDATE`, {
    replacements: { id: context.operationId, grant: context.grantId, user: context.userId,
      company: context.companyId, resource: context.resource, capability: context.capability, hash: context.requestHash },
    type: QueryTypes.SELECT, transaction,
  });
  if (!operation) throw new HttpError(409, 'The approved operation is no longer available for a business mutation.');
}

export async function recordMcpBusinessReceipt(
  context: VerifiedMcpWriteContext, outcome: { status: number; data: unknown }, transaction: Transaction,
): Promise<void> {
  assertVerifiedMcpWriteContext(context);
  if (!begun.get(transaction)?.has(context.operationId)) throw new HttpError(403, 'Begin the verified operation in the same business transaction.');
  if (!Number.isInteger(outcome.status) || outcome.status < 200 || outcome.status >= 300) throw new HttpError(500, 'Only committed successful business outcomes can be recorded.');
  const safe = redactMcpResult(JSON.parse(JSON.stringify(outcome)));
  const encrypted = encryptSecret(canonicalJson(safe, { maxBytes: 20971520, maxItems: 100000 }));
  const hash = resultDigest(safe);
  await sequelize.query(`INSERT INTO mcp_business_receipts(operation_id,grant_id,user_id,company_id,capability,request_hash,version,outcome_encrypted,outcome_hash)
    VALUES(:id,:grant,:user,:company,:capability,:request,1,CAST(:outcome AS jsonb),:hash)`, {
    replacements: { id: context.operationId, grant: context.grantId, user: context.userId, company: context.companyId,
      capability: context.capability, request: context.requestHash, outcome: JSON.stringify(encrypted), hash }, transaction,
  });
  await sequelize.query(`INSERT INTO mcp_audit_events(grant_id,operation_id,actor_id,event,details)
    VALUES(:grant,:id,:user,'business.receipt-recorded',CAST(:details AS jsonb))`, {
    replacements: { grant: context.grantId, id: context.operationId, user: context.userId,
      details: JSON.stringify({ version: 1, capability: context.capability, requestHash: context.requestHash, outcomeHash: hash }) }, transaction,
  });
}

export function decodeBusinessReceipt(receipt: BusinessReceipt): { status: number; data: unknown } {
  if (receipt.version !== 1 || !RECEIPT_CAPABILITIES.has(receipt.capability)) throw new HttpError(409, 'This receipt requires a supported recovery adapter.');
  const outcome = JSON.parse(decryptSecret(receipt.outcome_encrypted)) as { status: number; data: unknown };
  if (resultDigest(outcome) !== receipt.outcome_hash || !Number.isInteger(outcome.status) || outcome.status < 200 || outcome.status >= 300) {
    throw new HttpError(409, 'The business receipt could not be verified. Leave the action uncertain and inspect diagnostics.');
  }
  return outcome;
}
