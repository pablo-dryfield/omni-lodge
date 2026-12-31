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

/** No token, new authority, provider call or business eligibility check. Both
 * browser review and MCP history use the same current native portal policy. */
export async function assertPartnerStoredAccess(userId: number, partnerId: number,
  kind: 'notifications' | 'payment-details' | 'sales-page', recipientId?: number): Promise<void> {
  const actor = await mcpActor(userId), suffix = kind === 'payment-details' ? 'company-details' : kind;
  const path = `/api/partners/${partnerId}/${suffix}`;
  const req = { authContext: { id: actor.id, userTypeId: actor.userTypeId, roleSlug: actor.roleSlug },
    method: 'PUT', originalUrl: path, params: { partnerId: String(partnerId) }, query: {}, headers: {}, body: {} } as unknown as AuthenticatedRequest;
  if (actor.roleSlug === 'meta-reviewer' && !metaReviewerApiAllowed(req.method, path)
    || isExternalPortalRole(actor.roleSlug) && !externalPortalApiAllowed(req.method, path)) throw new HttpError(403, 'Your current account cannot access this saved action.');
  const productScope = await getAllowedProductTypeIds(req);
  if (productScope !== null) {
    const policy = productScopedApiRoute(req.method, path);
    if (!policy?.passthrough || policy.resource !== 'partners') throw new HttpError(403, 'This saved action requires current partner access.');
    if (policy.module && !await hasModuleActionPermission(req, policy.module, policy.action ?? 'update')) throw new HttpError(403, 'Your current module permission does not allow this saved action.');
  }
  const ctx = await resolvePartner(req, kind === 'sales-page' ? 'integrations' : kind === 'payment-details' ? 'settings' : 'read');
  if (kind === 'payment-details') assertPartnerBillingAccess(ctx);
  if (kind === 'notifications') await notificationRecipient(ctx, recipientId);
}
