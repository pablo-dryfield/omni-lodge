import type { Response } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { mcpOwnAccessRoute } from '../services/mcp/ownAccessPolicy.js';

export const isExternalPortalRole = (role: string | null | undefined): boolean =>
  ['affiliate', 'partner'].includes(String(role ?? '').trim().toLowerCase());

/** External portal sessions cannot inherit staff APIs from a menu permission.
 * Company/user ownership is still checked inside every permitted portal route. */
export function externalPortalApiAllowed(method: string, originalUrl: string): boolean {
  if(mcpOwnAccessRoute(method,originalUrl))return true;
  const path = originalUrl.split('?')[0].replace(/\/+$/, '');
  if (/^\/api\/(?:partners|affiliates)(?:\/|$)/.test(path)) return true;
  if (path === '/api/session/account' && ['GET', 'PUT'].includes(method)) return true;
  if (method === 'GET' && ['/api/session', '/api/session/profile-photo', '/api/accessControl/me', '/api/required-actions/me'].includes(path)) return true;
  return method === 'POST' && /^\/api\/required-actions\/actions\/[1-9]\d*\/(?:complete|prompted|profile-fields)$/.test(path);
}

export function enforceExternalPortalApiBoundary(req: AuthenticatedRequest, res: Response): boolean {
  if (!isExternalPortalRole(req.authContext?.roleSlug)) return true;
  res.setHeader('Cache-Control', 'private, no-store');
  if (externalPortalApiAllowed(req.method, req.originalUrl ?? '')) return true;
  res.status(403).json([{ message: 'This account has access to its affiliate or partner portal only.' }]);
  return false;
}
