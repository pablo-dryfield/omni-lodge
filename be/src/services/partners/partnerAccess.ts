import type { Request } from 'express';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import { Op } from 'sequelize';
import User from '../../models/User.js';
import { PartnerCredential, PartnerMember, PartnerProfile } from '../../models/Partner.js';
import HttpError from '../../errors/HttpError.js';
import { hashToken, positiveId } from './partnerPolicy.js';
import { assertPartnerCapability } from './partnerCapabilities.js';
import { getAllowedProductTypeIds } from '../productScopeService.js';

export type PartnerContext = { partner: PartnerProfile; actorId: number | null; role: string; admin: boolean; scopes: string[] | null; preview?: { userId: number | null; name: string; role: string };
  authority?: { userTypeId: number | null; roleSlug: string | null; productTypeIds: number[] | null } };
export const partnerAdministrator = (request: AuthenticatedRequest): boolean => request.productTypeScope == null
  && ['admin', 'administrator', 'owner', 'manager'].includes(request.authContext?.roleSlug || '');
export const isPartnerPreview = (request: AuthenticatedRequest): boolean => request.query?.previewPartner === '1';
export function assertPartnerPreviewRead(request: AuthenticatedRequest): void {
  if (!isPartnerPreview(request)) return;
  if (!partnerAdministrator(request)) throw new HttpError(403, 'Only company-wide administrators can preview a partner account.');
  if (request.method !== 'GET') throw new HttpError(403, 'Partner preview is read-only. Return to administration to make changes.');
}
export async function partnerPreviewContext(request: AuthenticatedRequest, partner: PartnerProfile): Promise<PartnerContext> {
  assertPartnerPreviewRead(request);
  if (!isPartnerPreview(request)) throw new HttpError(400, 'Choose partner preview mode.');
  const members = await PartnerMember.findAll({ where: { partnerId: partner.id, active: true }, order: [['id', 'ASC']] });
  const users = members.length ? await User.findAll({ where: { id: { [Op.in]: members.map(member => member.userId) }, status: true, approved: true }, attributes: ['id', 'firstName', 'lastName'] }) : [];
  const eligible = members.filter(member => users.some(user => user.id === member.userId));
  const requested = request.query.previewUserId == null ? null : positiveId(request.query.previewUserId);
  const member = requested ? eligible.find(item => item.userId === requested) : eligible.find(item => item.role === 'owner') ?? eligible[0];
  if (requested && !member) throw new HttpError(403, 'Choose an active member of this partner company.');
  const user = users.find(item => item.id === member?.userId);
  const preview = { userId: member?.userId ?? null, name: user ? `${user.firstName} ${user.lastName}`.trim() : 'Partner owner', role: member?.role ?? 'owner' };
  return { partner, actorId: preview.userId, role: preview.role, admin: false, scopes: null, preview };
}
export async function resolvePartner(request: AuthenticatedRequest, scope = 'read'): Promise<PartnerContext> {
  const productTypeIds = await getAllowedProductTypeIds(request);
  const partner = await PartnerProfile.findByPk(positiveId(request.params.partnerId));
  if (!partner) throw new HttpError(404, 'Partner not found.');
  const preview = isPartnerPreview(request) ? await partnerPreviewContext(request, partner) : null;
  const admin = preview ? false : partnerAdministrator(request);
  if (['team', 'activity'].includes(scope) && !admin) throw new HttpError(403, 'Company-wide management access is required for partner team and activity.');
  const actorId = preview ? preview.actorId : request.authContext?.id ?? null;
  let role = 'administrator';
  let scopes: string[] | null = null;
  let usedCredential: PartnerCredential | null = null;
  if (preview) { role = preview.role; }
  else if (!admin) {
    const bearer = request.headers.authorization?.match(/^Bearer (olp_[A-Za-z0-9_-]{43})$/)?.[1];
    if (bearer) {
      const credential = await PartnerCredential.findOne({ where: { partnerId: partner.id, tokenHash: hashToken(bearer), revokedAt: null } });
      if (!credential || credential.expiresAt <= new Date()) throw new HttpError(401, 'Partner API token is invalid or expired.');
      scopes = credential.scopes;
      role = 'api';
      usedCredential = credential;
    } else {
      if (!actorId) throw new HttpError(401, 'Sign in to access the partner portal.');
      const member = await PartnerMember.findOne({ where: { partnerId: partner.id, userId: actorId, active: true } });
      if (!member) throw new HttpError(403, 'You do not have access to this partner.');
      role = member.role;
    }
  }
  if (!admin && partner.status !== 'active') throw new HttpError(403, 'This partner account is suspended.');
  if (scopes && !scopes.includes(scope)) throw new HttpError(403, `This API token does not permit ${scope}.`);
  if (!admin && !scopes && ((['team', 'settings', 'settle'].includes(scope) && role !== 'owner') || (scope === 'integrations' && role === 'agent') || (['book', 'amend', 'cancel', 'refund'].includes(scope) && role === 'developer'))) throw new HttpError(403, 'Your partner role cannot perform this action.');
  if (scope === 'admin' && !admin) throw new HttpError(403, 'Company-wide management access is required.');
  const context = { partner, actorId, role, admin, scopes, ...(preview ? { preview: preview.preview } : {}),
    ...(request.authContext ? { authority: { userTypeId: request.authContext.userTypeId, roleSlug: request.authContext.roleSlug, productTypeIds: productTypeIds === null ? null : [...productTypeIds] } } : {}) };
  if (scopes || scope === 'integrations') assertPartnerCapability(context, 'integrations');
  if (scope === 'book') assertPartnerCapability(context, 'createBookings');
  if (usedCredential) await usedCredential.update({ lastUsedAt: new Date() });
  return context;
}
export const isPartnerToken = (request: Request): boolean => /^Bearer olp_/.test(request.headers.authorization || '');
