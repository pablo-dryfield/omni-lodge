import type { Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import { PartnerOffering } from '../../models/Partner.js';
import type { PartnerContext } from './partnerAccess.js';
import { assertPartnerCapability, partnerCapabilities } from './partnerCapabilities.js';
import { assertProducts, opaqueToken, positiveId } from './partnerPolicy.js';
import { partnerEvent } from './partnerEvents.js';
import { lockedPartnerMutation, partnerMutationReason } from './partnerMutationGuard.js';
import { partnerSettingsSource } from './partnerSalesPageSettings.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import { recordMcpBusinessReceipt } from '../mcp/businessReceipts.js';
import { resultDigest } from '../mcp/canonicalJson.js';

type Target = { type: 'new'; draftId: string } | { type: 'existing'; packageId: number };
type PackageValues = { name: string; items: Array<{ productId: number; quantity: number; experienceTime?: string }>; active: boolean };
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const object = (value: unknown) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new HttpError(400, 'Package details must be an object.');
  return value as Record<string, unknown>;
};
function targetOf(value: unknown): Target {
  const x = object(value);
  if (x.type === 'existing' && Object.keys(x).every(key => ['type', 'packageId'].includes(key))) return { type: 'existing', packageId: positiveId(x.packageId) };
  if (x.type === 'new' && Object.keys(x).every(key => ['type', 'draftId'].includes(key)) && typeof x.draftId === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(x.draftId)) return { type: 'new', draftId: x.draftId.toLowerCase() };
  throw new HttpError(400, 'Choose an existing package or a stable new UUID draft identifier.');
}
function parseValues(raw: unknown): PackageValues {
  const x = object(raw);
  if (typeof x.name !== 'string' || !x.name.trim() || x.name.length > 160 || !Array.isArray(x.items) || !x.items.length || x.items.length > 20) throw new HttpError(400, 'Provide a valid package name and approved experience list.');
  const items = x.items.map(value => { const item = object(value); return { productId: positiveId(item.productId), quantity: positiveId(item.quantity), ...(item.experienceTime ? { experienceTime: String(item.experienceTime).slice(0, 5) } : {}) }; });
  return { name: x.name.trim(), items, active: x.active !== false };
}
const newCode = (target: Extract<Target, { type: 'new' }>) => 'pkg_' + target.draftId.replace(/-/g, '');

async function source(ctx: PartnerContext, target: Target, transaction?: Transaction) {
  assertPartnerCapability(ctx, 'packages');
  const base = await partnerSettingsSource(ctx.partner, transaction);
  const row = target.type === 'existing'
    ? await PartnerOffering.findOne({ where: { partnerId: ctx.partner.id, id: target.packageId }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) })
    : await PartnerOffering.findOne({ where: { partnerId: ctx.partner.id, code: newCode(target) }, transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  if (target.type === 'existing' && !row) throw new HttpError(404, 'Package not found in this partner company.');
  if (row && row.kind !== 'package') throw new HttpError(409, 'This code belongs to a retired referral voucher. Choose a different package.');
  if (target.type === 'new' && row) throw new HttpError(409, 'This package draft already exists. Recover the original action or select the existing package.');
  const offering = row ? plain(row.get({ plain: true })) : null;
  const operationCode = row?.code ?? newCode(target as Extract<Target, { type: 'new' }>);
  const state = { partnerId: Number(ctx.partner.id), partnerName: ctx.partner.name, partnerStatus: ctx.partner.status, partnerRevision: base.sourceDigest, operationCode, offering };
  // Package owners do not gain integration metadata when that feature is off.
  const visible = partnerCapabilities(ctx).integrations;
  return { ...state, webhook: { active: base.webhook.active, origin: visible ? base.webhook.origin : null, detailsHidden: base.webhook.active && !visible },
    sourceDigest: resultDigest(state) };
}

export async function previewPartnerPackage(ctx: PartnerContext, raw: unknown) {
  const input = object(raw), target = targetOf(input.target), data = parseValues(input.data);
  assertProducts(ctx.partner.agreement, data.items);
  const before = await source(ctx, target);
  const unchanged = Boolean(before.offering && resultDigest({ name: before.offering.name, items: before.offering.items, active: before.offering.active }) === resultDigest(data));
  return { ...before, proposed: data, unchanged };
}

export async function savePartnerOffering(ctx: PartnerContext, raw: Record<string, unknown>, context?: VerifiedMcpWriteContext) {
  if (raw.kind !== 'package') throw new HttpError(400, 'Only packages can be created or updated.');
  const values = parseValues(raw), target = context ? targetOf(raw.mcpTarget) : undefined;
  const code = raw.code === undefined ? `pkg_${opaqueToken()}` : raw.code;
  if (typeof code !== 'string' || !/^[A-Za-z0-9_-]{3,64}$/.test(code)) throw new HttpError(400, 'Provide a valid package code.');
  const reason = partnerMutationReason(raw, context);
  return sequelize.transaction(async transaction => {
    const current = await lockedPartnerMutation(ctx, transaction, context, 'settings');
    assertPartnerCapability(current, 'packages'); assertProducts(current.partner.agreement, values.items);
    if (context && target) {
      const state = await source(current, target, transaction);
      if (state.operationCode !== code || raw.expectedSourceDigest !== state.sourceDigest) throw new HttpError(409, 'The package, agreement or event webhook changed. Review a new preview.');
    }
    const existing = await PartnerOffering.findOne({ where: { partnerId: current.partner.id, code }, transaction, lock: transaction.LOCK.UPDATE });
    if (existing && existing.kind !== 'package') throw new HttpError(409, 'This code belongs to a retired referral voucher. Choose a different package code.');
    const before = existing ? plain(existing.get({ plain: true })) : null;
    const offering = existing ? await existing.update(values, { transaction })
      : await PartnerOffering.create({ partnerId: current.partner.id, code, kind: 'package', ...values }, { transaction });
    const after = plain(offering.get({ plain: true }));
    await partnerEvent(current.partner.id, 'offering.updated', { id: offering.id, code, kind: 'package', active: offering.active, before, after, ...(reason ? { reason } : {}) }, ctx.actorId, null, transaction);
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: after }, transaction);
    return after;
  });
}
