import { Op } from 'sequelize';
import sequelize from '../../config/database.js';
import User from '../../models/User.js';
import { PartnerEmailNotification, PartnerEvent, PartnerMember, PartnerNotificationPreference, PartnerProfile } from '../../models/Partner.js';
import HttpError from '../../errors/HttpError.js';
import type { PartnerContext } from './partnerAccess.js';
import { positiveId } from './partnerPolicy.js';
import { partnerNotificationKinds } from './partnerNotificationEmail.js';

export async function notificationRecipient(ctx: PartnerContext, requested?: unknown) {
  if (ctx.scopes) throw new HttpError(403, 'Email preferences require a signed-in partner user.');
  if (!ctx.admin && requested != null && positiveId(requested) !== ctx.actorId) throw new HttpError(403, 'You can configure only your own email notifications.');
  const members = await PartnerMember.findAll({ where: { partnerId: ctx.partner.id, active: true }, order: [['id', 'ASC']] });
  const users = members.length ? await User.findAll({ where: { id: { [Op.in]: members.map(m => m.userId) }, status: true, approved: true }, attributes: ['id', 'firstName', 'lastName', 'email'] }) : [];
  const targetId = ctx.admin ? requested == null ? members.find(m => m.role === 'owner' && users.some(u => u.id === m.userId))?.userId ?? users[0]?.id : positiveId(requested) : ctx.actorId;
  const user = users.find(u => u.id === targetId);
  if (!user) throw new HttpError(403, 'Choose an active user from this partner company.');
  return { user, members: ctx.admin ? users.map(u => ({ id: u.id, name: `${u.firstName} ${u.lastName}`.trim(), email: u.email })) : [] };
}

export async function partnerNotificationSettings(ctx: PartnerContext, requested?: unknown) {
  const { user, members } = await notificationRecipient(ctx, requested);
  const row = await PartnerNotificationPreference.findOne({ where: { partnerId: ctx.partner.id, userId: user.id } });
  const recent = row ? await PartnerEmailNotification.findAll({ where: { preferenceId: row.id }, order: [['id', 'DESC']], limit: 10, attributes: ['id', 'kind', 'status', 'sentAt', 'createdAt', 'failureReason'] }) : [];
  return { userId: user.id, recipient: { name: `${user.firstName} ${user.lastName}`.trim(), email: user.email }, members,
    preferences: { version: row?.version ?? 0, secondaryEmail: row?.secondaryEmail ?? '', trackingBookings: row?.trackingBookings ?? false, integrationBookings: row?.integrationBookings ?? false, paymentsReceived: row?.paymentsReceived ?? false }, recent };
}

export async function savePartnerNotificationSettings(ctx: PartnerContext, body: Record<string, unknown>) {
  const { user } = await notificationRecipient(ctx, body.userId);
  if (!Number.isSafeInteger(body.version) || Number(body.version) < 0 || partnerNotificationKinds.some(kind => typeof body[kind] !== 'boolean')) throw new HttpError(400, 'Reload the notification settings before saving.');
  if (typeof body.secondaryEmail !== 'string' || body.secondaryEmail.trim().length > 254 || (body.secondaryEmail.trim() && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(body.secondaryEmail.trim()))) throw new HttpError(400, 'Enter one valid secondary email address, or leave it blank to use the account email.');
  await sequelize.transaction(async transaction => {
    await PartnerProfile.findByPk(ctx.partner.id, { transaction, lock: transaction.LOCK.UPDATE });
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
      data: { userId: user.id, version: values.version, secondaryEmail: values.secondaryEmail, trackingBookings: values.trackingBookings, integrationBookings: values.integrationBookings, paymentsReceived: values.paymentsReceived } }, { transaction });
  });
  return partnerNotificationSettings(ctx, user.id);
}
