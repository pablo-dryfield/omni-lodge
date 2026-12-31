import HttpError from '../../errors/HttpError.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import { getAllowedProductTypeIds } from '../productScopeService.js';
import { resolvePartner } from '../partners/partnerAccess.js';
import { notificationRecipient } from '../partners/partnerNotificationPreferences.js';
import { assertPartnerBillingAccess } from '../partners/partnerBillingService.js';
import { mcpActor } from './oauth.js';
import { isExternalPortalRole, externalPortalApiAllowed } from '../../middleware/externalPortalApiBoundary.js';
import { metaReviewerApiAllowed } from '../../middleware/metaReviewApiBoundary.js';
import { productScopedApiRoute } from '../productScopedApiPolicy.js';
import { hasModuleActionPermission } from '../../middleware/authorizationMiddleware.js';
import { assertPartnerCapability } from '../partners/partnerCapabilities.js';
import { partnerAdministrationActor } from '../partners/partnerAdministrationService.js';
import { trackingOwner } from '../partners/partnerTrackingLinkService.js';

export async function assertPartnerTrackingStored(userId: number, partnerId: number, ownerId?: number): Promise<void> {
  const actor = await mcpActor(userId);
  const req = { authContext: { id: actor.id, userTypeId: actor.userTypeId, roleSlug: actor.roleSlug }, method: 'POST',
    originalUrl: `/api/partners/${partnerId}/tracking-links`, params: { partnerId: String(partnerId) }, query: {}, headers: {}, body: {} } as unknown as AuthenticatedRequest;
  // Match current native read authority, independently of whether that old
  // mutation would still be eligible (for example an inactive target member).
  await trackingOwner(await resolvePartner(req), ownerId);
}

/** Administration history follows current company-wide native authority, not
 * the continued executability of an already-completed create/update action. */
export async function assertPartnerAdministrationStored(userId: number): Promise<void> {
  const actor = await mcpActor(userId);
  await partnerAdministrationActor({ authContext: { id: actor.id, userTypeId: actor.userTypeId, roleSlug: actor.roleSlug }, method: 'POST', originalUrl: '/api/partners',
    params: {}, query: {}, headers: {}, body: {} } as unknown as AuthenticatedRequest);
}

/** No token, new authority, provider call or business eligibility check. Both
 * browser review and MCP history use the same current native portal policy. */
export async function assertPartnerStoredAccess(userId: number, partnerId: number,
  kind: 'notifications' | 'payment-details' | 'sales-page' | 'packages', recipientId?: number, requiresIntegrationMetadata = false): Promise<void> {
  const actor = await mcpActor(userId), suffix = kind === 'payment-details' ? 'company-details' : kind === 'packages' ? 'offerings' : kind;
  const path = `/api/partners/${partnerId}/${suffix}`;
  const req = { authContext: { id: actor.id, userTypeId: actor.userTypeId, roleSlug: actor.roleSlug },
    method: kind === 'packages' ? 'POST' : 'PUT', originalUrl: path, params: { partnerId: String(partnerId) }, query: {}, headers: {}, body: {} } as unknown as AuthenticatedRequest;
  if (actor.roleSlug === 'meta-reviewer' && !metaReviewerApiAllowed(req.method, path)
    || isExternalPortalRole(actor.roleSlug) && !externalPortalApiAllowed(req.method, path)) throw new HttpError(403, 'Your current account cannot access this saved action.');
  const productScope = await getAllowedProductTypeIds(req);
  if (productScope !== null) {
    const policy = productScopedApiRoute(req.method, path);
    if (!policy?.passthrough || policy.resource !== 'partners') throw new HttpError(403, 'This saved action requires current partner access.');
    if (policy.module && !await hasModuleActionPermission(req, policy.module, policy.action ?? 'update')) throw new HttpError(403, 'Your current module permission does not allow this saved action.');
  }
  const ctx = await resolvePartner(req, kind === 'sales-page' ? 'integrations' : ['payment-details', 'packages'].includes(kind) ? 'settings' : 'read');
  if (kind === 'payment-details') assertPartnerBillingAccess(ctx);
  if (kind === 'notifications') await notificationRecipient(ctx, recipientId);
  if (kind === 'packages') {
    assertPartnerCapability(ctx, 'packages');
    if (requiresIntegrationMetadata) assertPartnerCapability(ctx, 'integrations');
  }
}
