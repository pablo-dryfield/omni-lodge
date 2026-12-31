import { createHash } from 'node:crypto';
import type { Transaction } from 'sequelize';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import { PartnerWebhook, type PartnerProfile } from '../../models/Partner.js';
import type { PartnerContext } from './partnerAccess.js';
import { loadPartnerConfig } from './partnerConfig.js';
import { parseSalesPageConfig, salesAppearanceDefaults, salesLinkUrl } from './partnerSalesPresentation.js';
import { partnerEvent } from './partnerEvents.js';
import { lockedPartnerMutation } from './partnerMutationGuard.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import { recordMcpBusinessReceipt } from '../mcp/businessReceipts.js';
import { resultDigest } from '../mcp/canonicalJson.js';

export function mcpSalesLinkIdentity(raw: unknown) {
  const id = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>).draftId : undefined;
  if (typeof id !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(id)) throw new HttpError(400, 'New saved links require a stable UUID draft identifier.');
  return { id: id.toLowerCase(), code: createHash('sha256').update('OmniLodge partner sales link/v1:' + id.toLowerCase()).digest('base64url') };
}
export async function partnerSettingsSource(partner: PartnerProfile, transaction?: Transaction) {
  const hooks = await PartnerWebhook.findAll({ where: { partnerId: partner.id }, order: [['id', 'ASC']], transaction, ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}) });
  const active = hooks.find(hook => hook.active);
  let origin: string | null = null;
  if (active) { try { origin = new URL(active.url).origin; } catch { throw new HttpError(409, 'Review the configured partner webhook before changing this page.'); } }
  // Only the origin and an opaque revision leave the service. Credentials are
  // never returned; a URL/signing-key rotation still invalidates approval.
  return { webhook: { active: Boolean(active), origin }, sourceDigest: resultDigest({ version: partner.version, publicCode: partner.publicCode, salesPageConfig: partner.salesPageConfig,
    productIds: partner.agreement.productIds, webhooks: hooks.map(hook => ({ id: hook.id, url: hook.url, active: hook.active, secret: hook.secret })) }) };
}
export async function salesPageResponse(partner: PartnerProfile) {
  const config = await loadPartnerConfig(false), stored = partner.salesPageConfig;
  return { version: partner.version, defaults: stored?.defaults ?? {}, systemDefaults: salesAppearanceDefaults,
    approvedProductIds: partner.agreement.productIds, ...await partnerSettingsSource(partner),
    links: (stored?.links ?? []).map(link => ({ ...link, url: salesLinkUrl(config.baseUrl, partner.publicCode, link.code) })),
    url: salesLinkUrl(config.baseUrl, partner.publicCode) };
}
export async function savePartnerSalesPage(ctx: PartnerContext, body: Record<string, unknown>, context?: VerifiedMcpWriteContext) {
  if (!ctx.actorId || ctx.scopes) throw new HttpError(403, 'Sign in to customize booking pages.');
  if (typeof body.reason !== 'string' || !body.reason.trim() || body.reason.length > 1000) throw new HttpError(400, 'Record a reason for this page change.');
  const reason = body.reason.trim();
  return sequelize.transaction(async transaction => {
    const current = await lockedPartnerMutation(ctx, transaction, context, 'integrations'), row = current.partner;
    const source = await partnerSettingsSource(row, transaction);
    if (row.version !== body.version || context && body.expectedSourceDigest !== source.sourceDigest) throw new HttpError(409, 'This partner or its event webhook changed. Review a new preview; your draft has been kept.');
    const rawLinks = Array.isArray(body.links) ? body.links : [];
    const salesPageConfig = parseSalesPageConfig(body, row.salesPageConfig, row.agreement.productIds,
      context ? index => mcpSalesLinkIdentity(rawLinks[index]) : undefined);
    await partnerEvent(row.id, 'sales_page.updated', { before: row.salesPageConfig, after: salesPageConfig, reason, version: row.version + 1 }, ctx.actorId, null, transaction);
    await row.update({ salesPageConfig, version: row.version + 1 }, { transaction });
    const result = await salesPageResponse(row);
    if (context) await recordMcpBusinessReceipt(context, { status: 200, data: result }, transaction);
    return result;
  });
}
