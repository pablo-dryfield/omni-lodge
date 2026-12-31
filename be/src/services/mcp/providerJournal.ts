import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import { encryptSecret, decryptSecret } from '../configEncryptionService.js';
import { canonicalJson, resultDigest } from './canonicalJson.js';
import { assertVerifiedMcpWriteContext, type VerifiedMcpWriteContext } from './delegation.js';
import { lockMcpApprovedAttempt } from './businessReceipts.js';
import { redactMcpResult } from './safety.js';

export const PROVIDER_JOURNAL_CAPABILITIES: ReadonlySet<string> = new Set(['meta.execute_operation']);
type Cipher = ReturnType<typeof encryptSecret>;
export type ProviderOutcomeState = 'succeeded' | 'failed' | 'unknown';
export type ProviderAttempt = {
  operation_id: string; grant_id: string; user_id: number; company_id: string; capability: string; request_hash: string;
  family: string; native_id: string; native_digest: string; version: number;
  outcome_state: ProviderOutcomeState | null; outcome_encrypted: Cipher | null; outcome_hash: string | null;
};
const boundCompletions = new WeakMap<Transaction, Set<string>>();
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
export function metaProviderOutcomeState(data: unknown): ProviderOutcomeState {
  const status = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>).status : undefined;
  if (status === 'completed') return 'succeeded';
  if (status === 'failed') return 'failed';
  if (status === 'uncertain') return 'unknown';
  throw new HttpError(409, 'No terminal native Meta outcome was returned. Inspect the saved journal without retrying.');
}
function assertNativeOutcome(state: ProviderOutcomeState, outcome: { status: number; data: unknown }, nativeId: string, digest: string, userId: number) {
  const data = outcome.data as Record<string, unknown> | null;
  if (outcome.status !== 200 || !data || typeof data !== 'object' || Array.isArray(data) || data.id !== nativeId || data.digest !== digest
    || data.actorId !== userId || metaProviderOutcomeState(data) !== state) throw new HttpError(409, 'The provider result does not match the saved native operation, actor and effect.');
}
function supported(context: VerifiedMcpWriteContext) {
  assertVerifiedMcpWriteContext(context);
  if (!PROVIDER_JOURNAL_CAPABILITIES.has(context.capability)) throw new HttpError(403, 'This provider workflow has no verified journal adapter.');
}
function frame(context: VerifiedMcpWriteContext) {
  return { id: context.operationId, grant: context.grantId, user: context.userId, company: context.companyId, capability: context.capability, hash: context.requestHash };
}
function assertBinding(row: ProviderAttempt, expected: { operation_id: string; grant_id: string; user_id: number; company_id: string; capability: string; request_hash: string | null }) {
  if (row.operation_id !== expected.operation_id || row.grant_id !== expected.grant_id || row.user_id !== expected.user_id || row.company_id !== expected.company_id
    || row.capability !== expected.capability || row.request_hash !== expected.request_hash || row.version !== 1 || row.family !== 'meta'
    || !uuid.test(row.native_id) || !/^[a-f0-9]{64}$/.test(row.native_digest) || !PROVIDER_JOURNAL_CAPABILITIES.has(row.capability)) {
    throw new HttpError(409, 'The provider journal does not match this approved action. Leave it uncertain.');
  }
}

/** Called under the same transaction that changes the native operation to
 * running, before any provider request. A native ID can be bound only once. */
export async function bindMcpProviderAttempt(context: VerifiedMcpWriteContext, nativeId: string, nativeDigest: string, transaction: Transaction): Promise<void> {
  supported(context);
  if (!uuid.test(nativeId) || !/^[a-f0-9]{64}$/.test(nativeDigest)) throw new HttpError(400, 'Use an exact saved native operation and digest.');
  await lockMcpApprovedAttempt(context, transaction);
  await sequelize.query(`INSERT INTO mcp_provider_attempts(operation_id,grant_id,user_id,company_id,capability,request_hash,family,native_id,native_digest,version)
    VALUES(:id,:grant,:user,:company,:capability,:hash,'meta',:nativeId,:nativeDigest,1)`, { replacements: { ...frame(context), nativeId, nativeDigest }, transaction });
  await sequelize.query(`INSERT INTO mcp_audit_events(grant_id,operation_id,actor_id,event,details)
    VALUES(:grant,:id,:user,'provider.attempt-bound',CAST(:details AS jsonb))`, { replacements: { ...frame(context),
    details: JSON.stringify({ version: 1, family: 'meta', nativeId, nativeDigest, requestHash: context.requestHash, automaticRetry: false }) }, transaction });
}

/** Lock operation -> journal before native completion. This only records the
 * result of an already claimed attempt; revocation/suspension cannot erase that
 * result or cause the provider action to be tried again. */
export async function lockMcpProviderCompletion(context: VerifiedMcpWriteContext, transaction: Transaction): Promise<ProviderAttempt> {
  supported(context);
  const [operation] = await sequelize.query<{ id: string }>(`SELECT id FROM mcp_operations WHERE id=:id AND grant_id=:grant AND user_id=:user
    AND company_id=:company AND capability=:capability AND request_hash=:hash AND approved_by=:user AND approved_at IS NOT NULL
    AND status IN('running','unknown') FOR UPDATE`, { replacements: frame(context), type: QueryTypes.SELECT, transaction });
  if (!operation) throw new HttpError(409, 'This provider attempt no longer has its original approved operation binding.');
  const [row] = await sequelize.query<ProviderAttempt>('SELECT * FROM mcp_provider_attempts WHERE operation_id=:id FOR UPDATE', { replacements: frame(context), type: QueryTypes.SELECT, transaction });
  if (!row) throw new HttpError(409, 'No committed provider attempt exists for this action.');
  assertBinding(row, { operation_id: context.operationId, grant_id: context.grantId, user_id: context.userId, company_id: context.companyId, capability: context.capability, request_hash: context.requestHash });
  const begun = boundCompletions.get(transaction) ?? new Set<string>(); begun.add(context.operationId); boundCompletions.set(transaction, begun);
  return row;
}

/** Seal only the native adapter's sanitized result, atomically with its native
 * completion. This is not a new provider request, retry or rollback claim. */
export async function recordMcpProviderOutcome(context: VerifiedMcpWriteContext, nativeId: string, nativeDigest: string,
  state: ProviderOutcomeState, outcome: { status: number; data: unknown }, transaction: Transaction): Promise<void> {
  supported(context);
  if (!boundCompletions.get(transaction)?.has(context.operationId) || !['succeeded','failed','unknown'].includes(state)
    || !Number.isInteger(outcome.status) || outcome.status < 100 || outcome.status > 599) throw new HttpError(403, 'Complete the original bound provider attempt in the same transaction.');
  assertNativeOutcome(state, outcome, nativeId, nativeDigest, context.userId);
  const safe = redactMcpResult(JSON.parse(JSON.stringify(outcome))), hash = resultDigest({ state, outcome: safe });
  const encrypted = encryptSecret(canonicalJson(safe, { maxBytes: 20971520, maxItems: 100000 }));
  const rows = await sequelize.query<{ operation_id: string }>(`UPDATE mcp_provider_attempts SET outcome_state=:state,outcome_encrypted=CAST(:outcome AS jsonb),
    outcome_hash=:outcomeHash,completed_at=now() WHERE operation_id=:id AND native_id=:nativeId AND native_digest=:nativeDigest AND outcome_state IS NULL RETURNING operation_id`, {
    replacements: { ...frame(context), nativeId, nativeDigest, state, outcome: JSON.stringify(encrypted), outcomeHash: hash }, type: QueryTypes.SELECT, transaction });
  if (rows.length !== 1) throw new HttpError(409, 'This native provider outcome is already sealed or its binding changed.');
  await sequelize.query(`INSERT INTO mcp_audit_events(grant_id,operation_id,actor_id,event,details)
    VALUES(:grant,:id,:user,'provider.outcome-recorded',CAST(:details AS jsonb))`, { replacements: { ...frame(context),
    details: JSON.stringify({ version: 1, family: 'meta', nativeId, nativeDigest, state, outcomeHash: hash, repeatedProviderAction: false }) }, transaction });
}

/** Caller holds its MCP operation lock. Missing/incomplete evidence stays
 * uncertain. No native mutation or provider call is made during recovery. */
export async function readMcpProviderOutcome(expected: { operation_id: string; grant_id: string; user_id: number; company_id: string; capability: string; request_hash: string | null }, transaction: Transaction) {
  if (!PROVIDER_JOURNAL_CAPABILITIES.has(expected.capability)) throw new HttpError(409, 'This capability needs its own verified provider recovery adapter.');
  const [row] = await sequelize.query<ProviderAttempt>('SELECT * FROM mcp_provider_attempts WHERE operation_id=:id FOR SHARE', { replacements: { id: expected.operation_id }, type: QueryTypes.SELECT, transaction });
  if (!row) return { state: 'no-attempt-evidence' as const };
  assertBinding(row, expected);
  if (!row.outcome_state || !row.outcome_encrypted || !row.outcome_hash) return { state: 'provider-outcome-uncertain' as const, nativeId: row.native_id };
  const outcome = JSON.parse(decryptSecret(row.outcome_encrypted)) as { status: number; data: unknown };
  if (resultDigest({ state: row.outcome_state, outcome }) !== row.outcome_hash || !Number.isInteger(outcome.status) || outcome.status < 100 || outcome.status > 599) throw new HttpError(409, 'The sealed provider outcome could not be verified. Leave this action uncertain.');
  assertNativeOutcome(row.outcome_state, outcome, row.native_id, row.native_digest, row.user_id);
  return { state: 'sealed-provider-outcome' as const, nativeId: row.native_id, nativeDigest: row.native_digest, outcomeState: row.outcome_state, outcome, outcomeHash: row.outcome_hash, version: row.version };
}
