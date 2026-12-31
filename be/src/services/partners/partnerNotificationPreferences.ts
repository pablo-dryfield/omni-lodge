import { Op, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import User from '../../models/User.js';
import { PartnerEmailNotification, PartnerEvent, PartnerMember, PartnerNotificationPreference } from '../../models/Partner.js';
import HttpError from '../../errors/HttpError.js';
import type { PartnerContext } from './partnerAccess.js';
import { positiveId } from './partnerPolicy.js';
import { partnerNotificationKinds } from './partnerNotificationEmail.js';
import { resultDigest } from '../mcp/canonicalJson.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import { recordMcpBusinessReceipt } from '../mcp/businessReceipts.js';
import { lockedPartnerMutation, partnerMutationReason } from './partnerMutationGuard.js';

export async function notificationRecipient(ctx: PartnerContext, requested?: unknown, transaction?: Transaction) {
  if (ctx.scopes) throw new HttpError(403, 'Email preferences require a signed-in partner user.');
  if (!ctx.admin && requested != null && positiveId(requested) !== ctx.actorId) throw new HttpError(403, 'You can configure only your own email notifications.');
  const members = await PartnerMember.findAll({ where: { partnerId: ctx.partner.id, active: true }, order: [['id', 'ASC']], transaction });
  const users = members.length ? await User.findAll({ where: { id: { [Op.in]: members.map(m => m.userId) }, status: true, approved: true }, attributes: ['id', 'firstName', 'lastName', 'email'], order: [['id', 'ASC']], transaction }) : [];
  const targetId = ctx.admin ? requested == null ? members.find(m => m.role === 'owner' && users.some(u => u.id === m.userId))?.userId ?? users[0]?.id : positiveId(requested) : ctx.actorId;
  let user = users.find(u => u.id === targetId);
  if (!user) throw new HttpError(403, 'Choose an active user from this partner company.');
  if (transaction) {
    const member = await PartnerMember.findOne({ where: { partnerId: ctx.partner.id, userId: user.id, active: true }, transaction, lock: transaction.LOCK.UPDATE });
    const currentUser = member ? await User.findOne({ where: { id: user.id, status: true, approved: true }, attributes: ['id', 'firstName', 'lastName', 'email'], transaction, lock: transaction.LOCK.UPDATE }) : null;
    if (!currentUser) throw new HttpError(403, 'This notification recipient is no longer an active company member.');
    user = currentUser;
  }
  return { user, members: ctx.admin ? users.map(u => ({ id: u.id, name: `${u.firstName} ${u.lastName}`.trim(), email: u.email })) : [] };
}

export async function partnerNotificationSettings(ctx: PartnerContext, requested?: unknown, transaction?: Transaction) {
  const { user, members } = await notificationRecipient(ctx, requested, transaction);
  const row = await PartnerNotificationPreference.findOne({ where: { partnerId: ctx.partner.id, userId: user.id }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  const recent = row ? await PartnerEmailNotification.findAll({ where: { preferenceId: row.id }, order: [['id', 'DESC']], limit: 10, attributes: ['id', 'kind', 'status', 'sentAt', 'createdAt', 'failureReason'], transaction }) : [];
  // The worker locks the preference before claiming a pending email. Bind and
  // lock those same pending IDs; disabling cannot skip an unreviewed new queue.
  const pending = row ? await PartnerEmailNotification.findAll({ where: { preferenceId: row.id, status: 'pending' }, order: [['id', 'ASC']], attributes: ['id', 'kind'], transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) }) : [];
  const pendingCounts = Object.fromEntries(partnerNotificationKinds.map(kind => [kind, pending.filter(item => item.kind === kind).length]));
  const preferences = { version: row?.version ?? 0, secondaryEmail: row?.secondaryEmail ?? '', trackingBookings: row?.trackingBookings ?? false, integrationBookings: row?.integrationBookings ?? false, paymentsReceived: row?.paymentsReceived ?? false };
  return { userId: user.id, recipient: { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email }, members,
    preferences, recent, pendingCounts, sourceDigest: resultDigest({ userId: user.id, accountEmail: user.email, preferences, pending: pending.map(item => ({ id: item.id, kind: item.kind })) }) };
}

export async function savePartnerNotificationSettings(ctx: PartnerContext, body: Record<string, unknown>, context?: VerifiedMcpWriteContext) {
  const { user } = await notificationRecipient(ctx, body.userId);
  if (!Number.isSafeInteger(body.version) || Number(body.version) < 0 || partnerNotificationKinds.some(kind => typeof body[kind] !== 'boolean')) throw new HttpError(400, 'Reload the notification settings before saving.');
  if (typeof body.secondaryEmail !== 'string' || body.secondaryEmail.trim().length > 254 || (body.secondaryEmail.trim() && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(body.secondaryEmail.trim()))) throw new HttpError(400, 'Enter one valid secondary email address, or leave it blank to use the account email.');
  const reason = partnerMutationReason(body, context);
  return sequelize.transaction(async transaction => {
    const current = await lockedPartnerMutation(ctx, transaction, context, 'read', [user.id]);
    const before = await partnerNotificationSettings(current, user.id, transaction);
    if (context && (body.expectedSourceDigest !== before.sourceDigest || body.version !== before.preferences.version)) throw new HttpError(409, 'Notification preferences, account email or pending deliveries changed. Review a new preview.');
    const row = await PartnerNotificationPreference.findOne({ where: { partnerId: ctx.partner.id, userId: user.id }, transaction, lock: transaction.LOCK.UPDATE });
    if ((row?.version ?? 0) !== body.version) throw new HttpError(409, 'Notification settings changed in another session. Reload them before saving.');
    const enabledSince = { ...row?.enabledSince }, scanState = { ...row?.scanState };
    const now = new Date().toISOString();
    for (const kind of partnerNotificationKinds) {
      if (body[kind] && !row?.[kind]) { enabledSince[kind] = now; delete scanState[kind]; if (kind === 'paymentsReceived') delete scanState.affiliatePayouts; }
      if (!body[kind]) delete enabledSince[kind];
    }
    const values = { secondaryEmail: (body.secondaryEmail as string).trim() || null, trackingBookings: body.trackingBookings as boolean, integrationBookings: body.integrationBookings as boolean, paymentsReceived: body.paymentsReceived as boolean, enabledSince, scanState, version: Number(body.version) + 1 };
    const saved = row ? await row.update(values, { transaction }) : await PartnerNotificationPreference.create({ partnerId: ctx.partner.id, userId: user.id, ...values }, { transaction });
    const disabled = partnerNotificationKinds.filter(kind => !body[kind]);
    if (disabled.length) await PartnerEmailNotification.update({ status: 'skipped', failureReason: 'Notification preference disabled.' }, { where: { preferenceId: saved.id, status: 'pending', kind: { [Op.in]: disabled } }, transaction });
    await PartnerEvent.create({ partnerId: ctx.partner.id, actorId: ctx.actorId, type: 'notifications.updated', bookingId: null,
      data: { userId: user.id, version: values.version, secondaryEmail: values.secondaryEmail, trackingBookings: values.trackingBookings, integrationBookings: values.integrationBookings, paymentsReceived: values.paymentsReceived,
        before: before.preferences, after: { version: values.version, secondaryEmail: values.secondaryEmail, trackingBookings: values.trackingBookings, integrationBookings: values.integrationBookings, paymentsReceived: values.paymentsReceived }, ...(reason ? { reason } : {}) } }, { transaction });
    const result = await partnerNotificationSettings(current, user.id, transaction);
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
    return result;
  });
}
