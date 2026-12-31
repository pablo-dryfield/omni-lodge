import { Op, type Transaction } from 'sequelize';
import HttpError from '../../errors/HttpError.js';
import User from '../../models/User.js';
import UserType from '../../models/UserType.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import { getAllowedProductTypeIds } from '../productScopeService.js';
import { PartnerMember, PartnerProfile } from '../../models/Partner.js';
import { beginMcpBusinessMutation } from '../mcp/businessReceipts.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import type { PartnerContext } from './partnerAccess.js';
import { assertPartnerCapability } from './partnerCapabilities.js';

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

/** Creation has no partner row yet. Reuse the same account/role/scope fence
 * after its operation lock; this function never begins a receipt. */
export async function lockPartnerAccountAuthority(ctx: Pick<PartnerContext, 'actorId' | 'scopes' | 'preview' | 'authority'>,
  transaction: Transaction, context: VerifiedMcpWriteContext | undefined, additionalUserIds: number[] = []): Promise<User[]> {
  if (ctx.scopes || ctx.preview || !ctx.actorId || context && ctx.actorId !== context.userId) throw new HttpError(403, 'Use the connected signed-in account outside partner preview.');
  // Accounts can belong to more than one partner. Always acquire actor and
  // target-account locks in the same order, rather than actor-then-recipient.
  // Freeze account fields while permitting native audit/created-by FK checks.
  // FOR UPDATE would needlessly block their KEY SHARE locks and form a cycle.
  const users = await User.findAll({ where: { id: { [Op.in]: [...new Set([ctx.actorId, ...additionalUserIds])] } }, order: [['id', 'ASC']], transaction, lock: transaction.LOCK.NO_KEY_UPDATE });
  const actor = users.find(user => user.id === ctx.actorId);
  if (!actor?.status || !actor.approved) throw new HttpError(403, 'The connected user is no longer active.');
  if (!ctx.authority || !actor.userTypeId || actor.userTypeId !== ctx.authority.userTypeId) throw new HttpError(403, 'The connected account authority changed. Review this action again.');
  // Keep the role stable through commit. Its FK also fences new scope rows;
  // never preserve a cached company-admin flag after a demotion or restriction.
  const userType = await UserType.findByPk(actor.userTypeId, { attributes: ['id', 'slug', 'status'], transaction, lock: transaction.LOCK.UPDATE });
  if (!userType?.status || String(userType.slug).trim().toLowerCase() !== String(ctx.authority.roleSlug).trim().toLowerCase()) throw new HttpError(403, 'The connected role authority changed. Review this action again.');
  const currentScope = await getAllowedProductTypeIds({ authContext: { id: actor.id, userTypeId: actor.userTypeId, roleSlug: userType.slug } } as AuthenticatedRequest, transaction, true);
  const scopeKey = (values: number[] | null) => JSON.stringify(values === null ? null : [...values].sort((a, b) => a - b));
  if (scopeKey(currentScope) !== scopeKey(ctx.authority.productTypeIds)) throw new HttpError(403, 'The connected product scope changed. Review this action again.');
  return users;
}

export function partnerMutationReason(input: Record<string, unknown>, context?: VerifiedMcpWriteContext): string | undefined {
  if (!context) return undefined;
  if (typeof input.reason !== 'string' || input.reason.trim().length < 3 || input.reason.trim().length > 1000) throw new HttpError(400, 'Record a reason for this change.');
  return input.reason.trim();
}
