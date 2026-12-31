import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import Booking from '../../models/Booking.js';
import { getAllowedProductTypeIds, requireProductAccess } from '../productScopeService.js';
import { assertBookingManagementAccess } from '../localBookingActionPolicy.js';
import { hasModuleActionPermission } from '../../middleware/authorizationMiddleware.js';
import { externalPortalApiAllowed, isExternalPortalRole } from '../../middleware/externalPortalApiBoundary.js';
import { metaReviewerApiAllowed } from '../../middleware/metaReviewApiBoundary.js';
import { productScopedApiRoute } from '../productScopedApiPolicy.js';
import { mcpActor } from './oauth.js';
import { assertMcpApiRequest } from './safety.js';
import type { Capability, CapabilityPreview } from './contracts.js';
import type { FixedApiRequest } from './delegation.js';

async function actorRequest(userId: number, request: FixedApiRequest): Promise<AuthenticatedRequest> {
  const actor = await mcpActor(userId);
  return { authContext: { id: actor.id, userTypeId: actor.userTypeId, roleSlug: actor.roleSlug },
    method: request.method, originalUrl: request.path, params: {}, query: {}, headers: {}, body: request.body ?? {} } as unknown as AuthenticatedRequest;
}

/** Reading encrypted action history cannot bypass current native API isolation.
 * This checks authority only: no API/provider call, business preview or mutation. */
export async function assertStoredApiBoundary(userId: number, capability: Capability, request: FixedApiRequest): Promise<void> {
  assertMcpApiRequest(request.method, request.path, request.body);
  if (request.capability !== capability.name) throw new HttpError(409, 'The saved action has an invalid capability binding.');
  const req = await actorRequest(userId, request), role = req.authContext!.roleSlug;
  if (role === 'meta-reviewer' && !metaReviewerApiAllowed(req.method, req.originalUrl)
    || isExternalPortalRole(role) && !externalPortalApiAllowed(req.method, req.originalUrl)) {
    throw new HttpError(403, 'Your current account cannot access this saved action.');
  }
  const scope = await getAllowedProductTypeIds(req);
  if (scope === null) return;
  const policy = productScopedApiRoute(req.method, req.originalUrl.split('?')[0].replace(/\/+$/, ''));
  // Current scoped write families require both native passthrough policy and
  // an explicit record/field adapter. Never fall back to company-wide history.
  if (!policy?.passthrough || !capability.authorizeStored) throw new HttpError(403, 'Your current product scope cannot access this saved action.');
  if (policy.module && !await hasModuleActionPermission(req, policy.module, policy.action ?? ({ POST: 'create', PUT: 'update', PATCH: 'update', DELETE: 'delete', GET: 'view' } as Record<string, string>)[req.method])) {
    throw new HttpError(403, 'Your current module permission cannot access this saved action.');
  }
}

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const nativeId = z.union([id, z.string().regex(/^[1-9]\d*$/).transform(Number).pipe(id)]);
export async function assertStoredBookingAccess(userId: number, bookingId: number, preview: CapabilityPreview): Promise<void> {
  const req = await actorRequest(userId, preview.request);
  const booking = await Booking.findByPk(bookingId);
  if (!booking) throw new HttpError(404, 'The saved action booking is no longer available.');
  // Management role/product authority is independent of cancellation state,
  // former channel eligibility or whether a completed amendment still applies.
  await assertBookingManagementAccess(req, booking);
  const before = z.looseObject({ booking: z.looseObject({ id: nativeId, productId: nativeId.nullable() }) }).parse(preview.before).booking;
  if (before.id !== bookingId) throw new HttpError(409, 'The saved booking snapshot has an invalid record binding.');
  await assertBookingManagementAccess(req, before);
  const target = z.looseObject({ productId: id.optional() }).parse(preview.request.body);
  if (target.productId !== undefined) await requireProductAccess(req, target.productId);
}
