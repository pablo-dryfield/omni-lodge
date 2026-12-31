import type { Request } from 'express';
import { QueryTypes, Transaction } from 'sequelize';
import sequelize from '../config/database.js';
import SocialMediaContent from '../models/SocialMediaContent.js';
import AuditLog from '../models/AuditLog.js';
import HttpError from '../errors/HttpError.js';
import { jsonDigest } from '../utils/canonicalJson.js';
import { getVerifiedMcpWriteContext } from './mcp/delegation.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from './mcp/businessReceipts.js';
import { redactMcpResult } from './mcp/safety.js';
import { socialPlannerPreviewInput } from './mcp/socialPlannerWriteSchemas.js';
import { assertUnpublishedSocialMediaStage } from './socialMediaStagePreparation.js';

export type SocialContentMutation = 'create' | 'update_brief' | 'archive' | 'plan' | 'start_production';
/** Hash only native content columns, not joined contributor/profile/asset data. */
export const socialContentRecordDigest = (content: SocialMediaContent) => jsonDigest(JSON.parse(JSON.stringify(Object.fromEntries(
  Object.keys(SocialMediaContent.rawAttributes).map(key => [key, content.get(key)]),
))));

/** Native UI and reviewed MCP writers acquire the content row before reading the
 * editable state. Native normalization remains in their shared controller core.
 * Only verified MCP contexts create protocol drafts, audit and outcome receipts. */
export async function withSocialContentMutation<T extends { id: number }>(
  req: Request, mode: SocialContentMutation, id: number | null,
  apply: (transaction: Transaction | undefined, content: SocialMediaContent | null, clock: Date) => Promise<{ item: T; before: unknown }>,
): Promise<T> {
  const context = getVerifiedMcpWriteContext(req, 'social_planner.' + mode), body = (req.body ?? {}) as Record<string, unknown>;
  if (context) {
    const { expectedRecordDigest: _revision, mcpReason: _reason, mcpDraftId: _draft, ...selected } = body;
    const parsed = socialPlannerPreviewInput.safeParse(mode === 'create' ? { mode, data: selected }
      : mode === 'update_brief' ? { mode, id, changes: selected } : { mode, id, ...selected });
    if (!parsed.success) throw new HttpError(400, 'Only the reviewed content fields are accepted.');
    if (JSON.stringify(redactMcpResult(selected)) !== JSON.stringify(selected)) throw new HttpError(400, 'Use content fields without protected credentials.');
  }
  try { return await sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async transaction => {
    if (context) await beginMcpBusinessMutation(context, transaction);
    const content = mode === 'create' ? null : await SocialMediaContent.findByPk(id!, { transaction, lock: transaction.LOCK.UPDATE });
    if (mode !== 'create' && !content) throw new HttpError(404, 'Social Media content was not found.');
    if (context && (mode === 'plan' || mode === 'start_production')) assertUnpublishedSocialMediaStage(content!);
    if (context && mode !== 'create') {
      if (typeof body.expectedRecordDigest !== 'string' || !/^[a-f0-9]{64}$/.test(body.expectedRecordDigest)) throw new HttpError(400, 'A reviewed content revision is required.');
      if (socialContentRecordDigest(content!) !== body.expectedRecordDigest) throw new HttpError(409, 'This content changed. Review a new preview.');
    }
    const reason = typeof body.mcpReason === 'string' ? body.mcpReason.trim() : '';
    if (context && (reason.length < 3 || reason.length > 2000)) throw new HttpError(400, 'A reviewed reason is required.');
    const draftId = typeof body.mcpDraftId === 'string' ? body.mcpDraftId.toLowerCase() : '';
    const draft = context ? { company: context.companyId, user: context.userId, draft: draftId } : null;
    if (context && mode === 'create') {
      if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(draftId)) throw new HttpError(400, 'A stable content creation draft UUID is required.');
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `mcp-social-content:${context.companyId}:${context.userId}:${draftId}` }, transaction });
      const [existing] = await sequelize.query('SELECT operation_id FROM mcp_social_content_drafts WHERE company_id=:company AND user_id=:user AND draft_id=:draft', { replacements: draft!, type: QueryTypes.SELECT, transaction });
      if (existing) throw new HttpError(409, 'This content draft was already created. Recover its original operation.');
    }
    const { item, before } = await apply(transaction, content, new Date());
    if (context) {
      if (mode === 'create') await sequelize.query(`INSERT INTO mcp_social_content_drafts(company_id,user_id,draft_id,operation_id,record_id)
        VALUES(:company,:user,:draft,:operation,:record)`, { replacements: { ...draft, operation: context.operationId, record: item.id }, transaction });
      await AuditLog.create({ actorId: context.userId, action: 'social-media-content.' + mode, entity: 'social-media-content', entityId: String(item.id),
        metaJson: redactMcpResult({ before, after: item, reason, operationId: context.operationId }) as Record<string, unknown> }, { transaction });
      await recordMcpBusinessReceipt(context, { status: mode === 'create' ? 201 : 200, data: { item } }, transaction);
    }
    return item;
  }); } catch (error) {
    if ((error as { original?: { code?: string } }).original?.code === '40001') throw new HttpError(409, 'This content changed during save. Reload and review it again.');
    throw error;
  }
}
