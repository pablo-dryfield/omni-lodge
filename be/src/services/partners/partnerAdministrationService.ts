import { createHash } from 'node:crypto';
import { Op, type Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import Channel from '../../models/Channel.js';
import Product from '../../models/Product.js';
import User from '../../models/User.js';
import { PartnerMember, PartnerProfile } from '../../models/Partner.js';
import { getAllowedProductTypeIds } from '../productScopeService.js';
import { resultDigest } from '../mcp/canonicalJson.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../mcp/businessReceipts.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import { isPartnerPreview, isPartnerToken, partnerAdministrator, type PartnerContext } from './partnerAccess.js';
import { lockPartnerAccountAuthority, lockedPartnerMutation, partnerMutationReason } from './partnerMutationGuard.js';
import { opaqueToken, parseAgreement, positiveId, type PartnerAgreement } from './partnerPolicy.js';
import { partnerSettingsSource } from './partnerSalesPageSettings.js';
import { partnerEvent } from './partnerEvents.js';

type Actor = Omit<PartnerContext, 'partner'>;
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export async function partnerAdministrationActor(req: AuthenticatedRequest): Promise<Actor> {
  const productTypeIds = await getAllowedProductTypeIds(req);
  if (!partnerAdministrator(req) || isPartnerPreview(req) || isPartnerToken(req) || !req.authContext)
    throw new HttpError(403, 'Company-wide management access is required for partner administration.');
  return { actorId: req.authContext.id, role: 'administrator', admin: true, scopes: null,
    authority: { userTypeId: req.authContext.userTypeId, roleSlug: req.authContext.roleSlug, productTypeIds } };
}
const admin = (ctx: Actor) => { if (!ctx.admin || !ctx.actorId || ctx.scopes || ctx.preview) throw new HttpError(403, 'Company-wide management access is required.'); };
const profile = (p: PartnerProfile) => ({ id: Number(p.id), channelId: Number(p.channelId), name: p.name, status: p.status, version: p.version, agreement: parseAgreement(plain(p.agreement)) });
const lock = (transaction?: Transaction) => transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
async function products(agreement: PartnerAgreement, transaction?: Transaction) {
  const rows = agreement.productIds.length ? await Product.findAll({ where: { id: { [Op.in]: agreement.productIds }, status: true },
    attributes: ['id', 'name', 'productTypeId', 'status'], order: [['id', 'ASC']], ...lock(transaction) }) : [];
  if (rows.length !== agreement.productIds.length) throw new HttpError(400, 'Select active products.');
  return rows.map(p => ({ id: Number(p.id), name: p.name, productTypeId: Number(p.productTypeId), active: p.status }));
}
function identity(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)) throw new HttpError(400, 'Choose a stable UUID partner draft identifier.');
  return createHash('sha256').update('OmniLodge partner public page/v1:' + value.toLowerCase()).digest('base64url');
}
async function creationState(ctx: Actor, raw: Record<string, unknown>, transaction?: Transaction) {
  admin(ctx);
  const channelId = positiveId(raw.channelId), agreement = parseAgreement(raw.agreement), publicCode = identity(raw.draftId);
  const channel = await Channel.findByPk(channelId, { attributes: ['id', 'name', 'paymentMethodId'], ...lock(transaction) });
  if (!channel) throw new HttpError(404, 'Channel not found.');
  if (await PartnerProfile.findOne({ where: { channelId }, ...lock(transaction) })) throw new HttpError(409, 'This Channel is already enabled as a partner. Select it in the company picker.');
  const state = { channel: { id: Number(channel.id), name: channel.name, paymentMethodId: Number(channel.paymentMethodId) }, products: await products(agreement, transaction) };
  return { ...state, proposed: { agreement, name: channel.name, status: 'active', version: 1 }, publicCode, sourceDigest: resultDigest(state) };
}
export async function previewPartnerCreation(ctx: Actor, raw: Record<string, unknown>) { return creationState(ctx, raw); }
export async function createPartnerProfile(ctx: Actor, raw: Record<string, unknown>, context?: VerifiedMcpWriteContext) {
  admin(ctx); const channelId = positiveId(raw.channelId), agreement = parseAgreement(raw.agreement), reason = partnerMutationReason(raw, context);
  return sequelize.transaction(async transaction => {
    if (context) await beginMcpBusinessMutation(context, transaction);
    if (context) await lockPartnerAccountAuthority(ctx, transaction, context);
    const channel = await Channel.findByPk(channelId, { attributes: ['id', 'name', 'paymentMethodId'], ...lock(transaction) });
    if (!channel) throw new HttpError(404, 'Channel not found.');
    if (await PartnerProfile.findOne({ where: { channelId }, ...lock(transaction) })) throw new HttpError(409, 'This Channel is already enabled as a partner. Select it in the company picker.');
    const approvedProducts = await products(agreement, transaction);
    if (context && raw.expectedSourceDigest !== resultDigest({ channel: { id: Number(channel.id), name: channel.name, paymentMethodId: Number(channel.paymentMethodId) }, products: approvedProducts }))
      throw new HttpError(409, 'The channel or approved products changed. Review a new partner preview.');
    const row = await PartnerProfile.create({ channelId, publicCode: context ? identity(raw.draftId) : opaqueToken(), name: channel.name, agreement, createdBy: ctx.actorId!, version: 1 }, { transaction });
    await partnerEvent(row.id, 'partner.created', { channelId: row.channelId, agreement, ...(reason ? { reason } : {}) }, ctx.actorId, null, transaction);
    const result = { id: Number(row.id) };
    if (context) await recordMcpBusinessReceipt(context, { status: 201, data: result }, transaction);
    return result;
  });
}
async function administrationState(ctx: PartnerContext, transaction?: Transaction) {
  admin(ctx); const source = await partnerSettingsSource(ctx.partner, transaction);
  return { partner: profile(ctx.partner), webhook: source.webhook, revision: source.sourceDigest };
}
export async function previewPartnerAgreement(ctx: PartnerContext, raw: Record<string, unknown>, transaction?: Transaction) {
  const before = await administrationState(ctx, transaction);
  const agreement = parseAgreement({ ...before.partner.agreement, ...(raw.changes as Record<string, unknown> ?? {}) });
  const status = raw.status ?? before.partner.status;
  if (status !== 'active' && status !== 'suspended') throw new HttpError(400, 'Invalid partner status.');
  const approvedProducts = await products(agreement, transaction);
  return { before, products: approvedProducts, proposed: { agreement, status: status as string },
    sourceDigest: resultDigest({ ...before, products: approvedProducts }),
    unchanged: resultDigest({ agreement: before.partner.agreement, status: before.partner.status }) === resultDigest({ agreement, status }) };
}
export async function savePartnerAgreement(ctx: PartnerContext, raw: Record<string, unknown>, context?: VerifiedMcpWriteContext) {
  admin(ctx); const agreement = parseAgreement(raw.agreement);
  if (typeof raw.reason !== 'string' || !raw.reason.trim() || context && raw.reason.length > 1000) throw new HttpError(400, 'Record the reason for changing the agreement.');
  const reason = raw.reason.trim();
  return sequelize.transaction(async transaction => {
    const current = await lockedPartnerMutation(ctx, transaction, context, 'admin');
    if (current.partner.version !== Number(raw.version)) throw new HttpError(409, 'Another manager changed this agreement. Reload it before saving.');
    const status = raw.status ?? current.partner.status;
    if (status !== 'active' && status !== 'suspended') throw new HttpError(400, 'Invalid partner status.');
    const approvedProducts = await products(agreement, transaction);
    if (context) {
      const state = await administrationState(current, transaction);
      if (raw.expectedSourceDigest !== resultDigest({ ...state, products: approvedProducts })) throw new HttpError(409, 'The agreement, products or event webhook changed. Review a new preview.');
    }
    await partnerEvent(current.partner.id, 'agreement.updated', { before: current.partner.agreement, after: agreement, previousStatus: current.partner.status,
      version: current.partner.version + 1, status, reason }, ctx.actorId, null, transaction);
    await current.partner.update({ agreement, status, version: current.partner.version + 1 }, { transaction });
    const result = { saved: true };
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
    return result;
  });
}
async function memberState(ctx: PartnerContext, userId: number, transaction?: Transaction) {
  const before = await administrationState(ctx, transaction);
  const user = await User.findByPk(userId, { attributes: ['id', 'username', 'firstName', 'lastName', 'email', 'status', 'approved', 'userTypeId'], ...lock(transaction) });
  if (!user?.status) throw new HttpError(400, 'Select an active login user. A staff profile is not required.');
  const member = await PartnerMember.findOne({ where: { partnerId: ctx.partner.id, userId }, ...lock(transaction) });
  return { ...before, user: { id: Number(user.id), username: user.username, name: `${user.firstName} ${user.lastName}`.trim(), email: user.email, active: user.status, approved: user.approved, userTypeId: user.userTypeId },
    member: member ? { id: Number(member.id), userId: Number(member.userId), role: member.role, active: member.active } : null };
}
function memberValues(raw: Record<string, unknown>) {
  if ((raw.role !== 'owner' && raw.role !== 'agent' && raw.role !== 'developer') || typeof raw.active !== 'boolean') throw new HttpError(400, 'Choose a valid team role and activation state.');
  return { role: raw.role as 'owner' | 'agent' | 'developer', active: raw.active };
}
export async function partnerMemberTarget(raw: Record<string, unknown>) {
  const id = raw.userId ? positiveId(raw.userId) : (await User.findOne({ where: { email: String(raw.email ?? '').trim().toLowerCase() }, attributes: ['id'] }))?.id;
  if (!id) throw new HttpError(400, 'No active user found. Create a Partner login in Settings → Users first.');
  return Number(id);
}
export async function previewPartnerMember(ctx: PartnerContext, raw: Record<string, unknown>) {
  admin(ctx); const values = memberValues(raw), userId = await partnerMemberTarget(raw), before = await memberState(ctx, userId);
  return { before, proposed: { userId, ...values }, sourceDigest: resultDigest(before), unchanged: Boolean(before.member && before.member.role === values.role && before.member.active === values.active) };
}
export async function savePartnerMember(ctx: PartnerContext, raw: Record<string, unknown>, context?: VerifiedMcpWriteContext) {
  admin(ctx); const values = memberValues(raw), userId = await partnerMemberTarget(raw), reason = partnerMutationReason(raw, context);
  return sequelize.transaction(async transaction => {
    const current = await lockedPartnerMutation(ctx, transaction, context, 'team', [userId]);
    const before = await memberState(current, userId, transaction);
    if (context && raw.expectedSourceDigest !== resultDigest(before)) throw new HttpError(409, 'The user, membership, company or event webhook changed. Review a new preview.');
    const [member] = await PartnerMember.findOrCreate({ where: { partnerId: current.partner.id, userId }, defaults: values, transaction });
    await member.update(values, { transaction });
    await partnerEvent(current.partner.id, 'member.updated', { userId, ...values, before: before.member, after: { id: Number(member.id), userId, ...values }, ...(reason ? { reason } : {}) }, ctx.actorId, null, transaction);
    const result = { saved: true };
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
    return result;
  });
}
