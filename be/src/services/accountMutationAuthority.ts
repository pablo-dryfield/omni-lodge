import { Op, type Transaction } from 'sequelize';
import HttpError from '../errors/HttpError.js';
import User from '../models/User.js';
import UserType from '../models/UserType.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { getAllowedProductTypeIds } from './productScopeService.js';
import type { VerifiedMcpWriteContext } from './mcp/delegation.js';
import { normalizeRoleSlug } from '../utils/normalizeRoleSlug.js';

export type InteractiveAccountAuthority = {
  actorId: number | null; scopes: string[] | null; preview?: unknown;
  authority?: { userTypeId: number | null; roleSlug: string | null; productTypeIds: number[] | null };
};

/** Freeze identities in sorted order before native business rows. NO KEY
 * UPDATE permits native audit FK KEY SHARE locks while preventing account
 * changes. The active role and exact product scope remain fenced to commit. */
export async function lockInteractiveAccountAuthority(ctx: InteractiveAccountAuthority, transaction: Transaction,
  context: VerifiedMcpWriteContext | undefined, additionalUserIds: number[] = []): Promise<User[]> {
  if (ctx.scopes || ctx.preview || !ctx.actorId || context && ctx.actorId !== context.userId) throw new HttpError(403, 'Use the connected signed-in account outside partner preview.');
  const users = await User.findAll({ where: { id: { [Op.in]: [...new Set([ctx.actorId, ...additionalUserIds])] } }, order: [['id', 'ASC']], transaction, lock: transaction.LOCK.NO_KEY_UPDATE });
  const actor = users.find(user => user.id === ctx.actorId);
  if (!actor?.status || !actor.approved) throw new HttpError(403, 'The connected user is no longer active.');
  if (!ctx.authority || !actor.userTypeId || actor.userTypeId !== ctx.authority.userTypeId) throw new HttpError(403, 'The connected account authority changed. Review this action again.');
  const userType = await UserType.findByPk(actor.userTypeId, { attributes: ['id', 'slug', 'status'], transaction, lock: transaction.LOCK.UPDATE });
  const currentRole = normalizeRoleSlug(userType?.slug);
  if (!userType?.status || !currentRole || currentRole !== normalizeRoleSlug(ctx.authority.roleSlug)) throw new HttpError(403, 'The connected role authority changed. Review this action again.');
  const currentScope = await getAllowedProductTypeIds({ authContext: { id: actor.id, userTypeId: actor.userTypeId, roleSlug: userType.slug } } as AuthenticatedRequest, transaction, true);
  const scopeKey = (values: number[] | null) => JSON.stringify(values === null ? null : [...values].sort((a, b) => a - b));
  if (scopeKey(currentScope) !== scopeKey(ctx.authority.productTypeIds)) throw new HttpError(403, 'The connected product scope changed. Review this action again.');
  return users;
}
