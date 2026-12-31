import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import AuditLog from '../../models/AuditLog.js';
import HttpError from '../../errors/HttpError.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import { resultDigest } from '../mcp/canonicalJson.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../mcp/businessReceipts.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import { channelOf, normalizeCriteria, requireUuid, textField } from './policy.js';
import { conversation, rows } from './store.js';
import type { AudienceCriteria } from './types.js';

type Group = { id: string; name: string; channel: 'email' | 'whatsapp'; criteria: AudienceCriteria; created_at: string; updated_at: string };
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

export async function recipientGroupDetails(id: string, transaction?: Transaction) {
  const [group] = await rows<Group>('SELECT id,name,channel,criteria,created_at,updated_at FROM message_center_groups WHERE id=:id' + (transaction ? ' FOR UPDATE' : ''), { id: requireUuid(id) }, transaction);
  if (!group) throw new HttpError(404, 'Group not found.');
  // A group stores selection criteria. Campaigns keep their own immutable
  // criteria snapshot; removing the group only nulls this optional reference.
  const campaignReferences = await rows<{ id: string; name: string }>('SELECT id,name FROM message_center_campaigns WHERE group_id=:id ORDER BY id' + (transaction ? ' FOR UPDATE' : ''), { id }, transaction);
  const source = plain({ group, campaigns: campaignReferences.length, campaignReferences });
  // Equal counts do not prove equal targets: bind the actual reference IDs.
  // Locking those rows plus the group fences both detachments and new FK links
  // until the change, native audit and receipt have committed.
  return { ...source, sourceDigest: resultDigest({ group: source.group, campaignIds: campaignReferences.map(c => c.id) }) };
}

function assertSource(raw: Record<string, unknown>, actual: string, context?: VerifiedMcpWriteContext) {
  if (context && (typeof raw.expectedSourceDigest !== 'string' || raw.expectedSourceDigest !== actual)) {
    throw new HttpError(409, 'The saved group or conversation changed. Review a fresh preview.');
  }
}

export async function saveRecipientGroup(req: AuthenticatedRequest, existingId?: string, context?: VerifiedMcpWriteContext) {
  const raw = req.body as Record<string, unknown>;
  const name = textField(raw.name, 120, 'Group name', true), criteria = normalizeCriteria(raw.criteria ?? {});
  const id = existingId ? requireUuid(existingId) : context ? requireUuid(raw.id) : randomUUID();
  const channel = existingId ? undefined : channelOf(raw.channel);
  return sequelize.transaction(async transaction => {
    if (context) await beginMcpBusinessMutation(context, transaction);
    const before = existingId ? await recipientGroupDetails(id, transaction) : null;
    if (before) assertSource(raw, before.sourceDigest, context);
    if (existingId) {
      await rows('UPDATE message_center_groups SET name=:name,criteria=CAST(:criteria AS jsonb),updated_at=now() WHERE id=:id RETURNING id', { id, name, criteria: JSON.stringify(criteria) }, transaction);
    } else {
      await rows('INSERT INTO message_center_groups(id,name,channel,criteria,created_by) VALUES(:id,:name,:channel,CAST(:criteria AS jsonb),:actor) RETURNING id', { id, name, channel, criteria: JSON.stringify(criteria), actor: req.authContext!.id }, transaction);
    }
    const after = await recipientGroupDetails(id, transaction);
    await AuditLog.create({ actorId: req.authContext!.id, action: existingId ? 'group.updated' : 'group.created', entity: 'message_center', entityId: id,
      metaJson: { before: before?.group ?? null, after: after.group, ...(context ? { reason: textField(raw.reason, 2000, 'Reason', true) } : {}) } }, { transaction });
    const result = { id };
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
    return result;
  });
}

export async function deleteRecipientGroup(req: AuthenticatedRequest, id: string, context?: VerifiedMcpWriteContext) {
  id = requireUuid(id);
  return sequelize.transaction(async transaction => {
    if (context) await beginMcpBusinessMutation(context, transaction);
    // Keep the native UI's idempotent deletion of an absent group, while MCP
    // must bind to a reviewed existing group and its dependency count.
    const [found] = await rows('SELECT id FROM message_center_groups WHERE id=:id FOR UPDATE', { id }, transaction);
    const before = found ? await recipientGroupDetails(id, transaction) : null;
    if (context && !before) throw new HttpError(409, 'This recipient group no longer exists.');
    if (before) assertSource(req.body, before.sourceDigest, context);
    await rows('DELETE FROM message_center_groups WHERE id=:id RETURNING id', { id }, transaction);
    await AuditLog.create({ actorId: req.authContext!.id, action: 'group.deleted', entity: 'message_center', entityId: id,
      metaJson: { before: before?.group ?? null, after: null, detachedCampaigns: before?.campaigns ?? 0,
        ...(context ? { reason: textField(req.body.reason, 2000, 'Reason', true) } : {}) } }, { transaction });
    const result = { deleted: true };
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
    return result;
  });
}

export async function conversationReadState(id: string, userId: number, transaction?: Transaction) {
  const c = await conversation(requireUuid(id), transaction);
  const [read] = await rows<{ read_at: string }>('SELECT read_at FROM message_center_reads WHERE conversation_id=:id AND user_id=:actor', { id, actor: userId }, transaction);
  const [messages] = await rows<{ inbound_count: string }>("SELECT count(*)::text inbound_count FROM message_center_messages WHERE conversation_id=:id AND direction='inbound'", { id }, transaction);
  // Provider timestamps can be equal, and JS dates truncate PostgreSQL's
  // sub-millisecond precision. A second incoming message must still invalidate
  // the preview and become a distinct read intent.
  const source = plain({ id: c.id, channel: c.channel, account: c.account_key, lastMessageAt: c.last_message_at, lastInboundAt: c.last_inbound_at, inboundMessageCount: messages.inbound_count, readAt: read?.read_at ?? null });
  return { ...source, sourceDigest: resultDigest(source) };
}

export async function markConversationRead(req: AuthenticatedRequest, id: string, context?: VerifiedMcpWriteContext) {
  id = requireUuid(id);
  return sequelize.transaction(async transaction => {
    if (context) await beginMcpBusinessMutation(context, transaction);
    const before = await conversationReadState(id, req.authContext!.id, transaction);
    assertSource(req.body, before.sourceDigest, context);
    await rows('INSERT INTO message_center_reads(conversation_id,user_id,read_at) VALUES(:id,:actor,now()) ON CONFLICT(conversation_id,user_id) DO UPDATE SET read_at=now() RETURNING conversation_id', { id, actor: req.authContext!.id }, transaction);
    if (context) {
      const after = await conversationReadState(id, req.authContext!.id, transaction);
      await AuditLog.create({ actorId: req.authContext!.id, action: 'conversation.read', entity: 'message_center', entityId: id, metaJson: { before, after } }, { transaction });
      await recordMcpBusinessReceipt(context, { status: 200, data: { read: true } }, transaction);
    }
    return { read: true };
  });
}
