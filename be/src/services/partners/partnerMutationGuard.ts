import type { Transaction } from 'sequelize';
import HttpError from '../../errors/HttpError.js';
import { PartnerMember, PartnerProfile } from '../../models/Partner.js';
import { beginMcpBusinessMutation } from '../mcp/businessReceipts.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import type { PartnerContext } from './partnerAccess.js';
import { assertPartnerCapability } from './partnerCapabilities.js';
import { lockInteractiveAccountAuthority as lockPartnerAccountAuthority } from '../accountMutationAuthority.js';
export { lockInteractiveAccountAuthority as lockPartnerAccountAuthority } from '../accountMutationAuthority.js';

/** Native UI authorization still runs in resolvePartner. Interactive mutations
 * share an account-before-partner lock order; delegated mutations additionally
 * recheck mutable membership/feature state at commit. */
export async function lockedPartnerMutation(ctx: PartnerContext, transaction: Transaction,
  context: VerifiedMcpWriteContext | undefined, scope: 'read' | 'settings' | 'integrations' | 'admin' | 'team', additionalUserIds: number[] = []) {
  if (context) await beginMcpBusinessMutation(context, transaction);
  // Native affiliate upgrades, tracking activation and payouts lock users before
  // partners. Interactive settings must use that order too, including UI calls.
  if (context || ctx.authority && ctx.actorId && !ctx.scopes && !ctx.preview)
    await lockPartnerAccountAuthority(ctx, transaction, context, additionalUserIds);
  const partner = await PartnerProfile.findByPk(ctx.partner.id, { transaction, lock: transaction.LOCK.UPDATE });
  if (!partner) throw new HttpError(404, 'Partner not found.');
  if (['admin', 'team'].includes(scope) && !ctx.admin) throw new HttpError(403, 'Company-wide management access is required.');
  if (!context) return { ...ctx, partner };
  let role = ctx.role;
  if (!ctx.admin) {
    const member = await PartnerMember.findOne({ where: { partnerId: partner.id, userId: ctx.actorId, active: true }, transaction, lock: transaction.LOCK.UPDATE });
    if (!member || partner.status !== 'active') throw new HttpError(403, 'This partner membership is no longer active.');
    role = member.role;
    if (scope === 'settings' && role !== 'owner' || scope === 'integrations' && role === 'agent') throw new HttpError(403, 'Your current partner role cannot perform this action.');
  }
  const current = { ...ctx, partner, role };
  if (scope === 'integrations') assertPartnerCapability(current, 'integrations');
  return current;
}

export function partnerMutationReason(input: Record<string, unknown>, context?: VerifiedMcpWriteContext): string | undefined {
  if (!context) return undefined;
  if (typeof input.reason !== 'string' || input.reason.trim().length < 3 || input.reason.trim().length > 1000) throw new HttpError(400, 'Record a reason for this change.');
  return input.reason.trim();
}
