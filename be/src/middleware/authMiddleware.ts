import {validLoginSession} from '../services/systemManagement/loginSessions.js';
import {createHash} from 'node:crypto';
import { loadWorkspaceAccount } from '../services/databaseWorkspace/appMetadata.js';
import { Response, NextFunction } from 'express';
import jwt, { JwtPayload } from 'jsonwebtoken';
import dotenv from 'dotenv';
import User from '../models/User.js';
import UserType from '../models/UserType.js';
import ShiftRole from '../models/ShiftRole.js';
import { AuthenticatedRequest } from '../types/AuthenticatedRequest';
import {
  getRequestContextValue,
  setRequestContextValue,
} from '../services/requestContextService.js';
import { performanceMonitorService } from '../services/performanceMonitorService.js';
import { queryDiagnosticsService } from '../services/queryDiagnosticsService.js';
import { isStaffPayoutReceiptAccessPayload } from '../services/staffPayoutReceiptAccessTokenService.js';
import { enforceProductScopedApiBoundary } from './productScopedApiBoundary.js';
import { enforceExternalPortalApiBoundary } from './externalPortalApiBoundary.js';
import { enforceMetaReviewerApiBoundary } from './metaReviewApiBoundary.js';

dotenv.config();

const normalizeRoleSlug = (value?: string | null): string | null => {
  if (!value) {
    return null;
  }
  const trimmed = value.trim().toLowerCase();
  const withHyphens = trimmed.replace(/[\s_]+/g, '-');
  const collapsed = withHyphens.replace(/-/g, '');

  if (collapsed === 'administrator') {
    return 'admin';
  }
  if (collapsed === 'assistantmanager' || collapsed === 'assistmanager') {
    return 'assistant-manager';
  }
  if (collapsed === 'mgr' || collapsed === 'manager') {
    return 'manager';
  }
  return withHyphens;
};

const authenticateJWT = async (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
  profile: 'full' | 'workspace' = 'full',
): Promise<void> => {
  const authHeader = req.headers.authorization;
  const bearerToken =
    typeof authHeader === 'string' &&
    authHeader.toLowerCase().startsWith('bearer ')
      ? authHeader.slice(7).trim()
      : null;
  const token = bearerToken || req.cookies['token'];

  if (!token) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }

  try {
    // Receipt-only capabilities are intentionally unusable as normal account
    // sessions, even if the same signing secret is configured or the account
    // is reactivated before the short-lived capability expires.
    if (isStaffPayoutReceiptAccessPayload(jwt.decode(token))) {
      res.status(403).json({ error: 'Forbidden, invalid or expired token' });
      return;
    }
    const decoded = jwt.verify(
      token,
      process.env.JWT_SECRET || '',
    ) as JwtPayload;

    if (
      !decoded ||
      typeof decoded === 'string' ||
      typeof decoded.id !== 'number'
    ) {
      res.status(403).json({ error: 'Forbidden, invalid or expired token' });
      return;
    }

    if (decoded.jti && !(await validLoginSession(decoded.jti, decoded.id))) {
      res.status(403).json({error:'Session expired. Please sign in again.'}); return;
    }
    if(typeof decoded.jti==='string')req.metaReviewSessionId=createHash('sha256').update(decoded.jti).digest('hex');
    const user =
      profile === 'workspace'
        ? ((await loadWorkspaceAccount(decoded.id)) as unknown as
            | User
            | undefined)
        : await User.findByPk(decoded.id, {
            include: [
              {
                model: UserType,
                as: 'role',
                attributes: ['id', 'slug', 'name'],
              },
              {
                model: ShiftRole,
                as: 'shiftRoles',
                through: { attributes: [] },
                attributes: ['id', 'slug'],
              },
              {
                association: 'staffProfile',
                attributes: ['staffType', 'active'],
                required: false,
              },
            ],
          });

    if (!user) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    if (!user.status || !user.approved || !user.userTypeId) {
      res
        .status(403)
        .json({ error: 'Account is inactive or waiting for approval' });
      return;
    }

    const role = (user as unknown as { role?: UserType | null }).role ?? null;
    if (profile === 'workspace' && role?.status !== true) {
      res.status(403).json({ error: 'Account role is inactive' });
      return;
    }
    const staffProfile =
      (
        user as unknown as {
          staffProfile?: {
            staffType?:
              | 'volunteer'
              | 'long_term'
              | 'assistant_manager'
              | 'manager'
              | 'guide';
            active?: boolean;
          } | null;
        }
      ).staffProfile ?? null;
    const shiftRoles =
      (
        user as unknown as {
          shiftRoles?: Array<Pick<ShiftRole, 'id' | 'slug'>>;
        }
      ).shiftRoles ?? [];
    const explicitRole =
      (user as unknown as { roleKey?: string | null }).roleKey ?? null;
    const roleSlug = normalizeRoleSlug(role?.slug ?? explicitRole ?? null);
    const shiftRoleSlugs = Array.from(
      new Set(
        shiftRoles
          .map((roleRecord) => normalizeRoleSlug(roleRecord.slug))
          .filter((value): value is string => Boolean(value)),
      ),
    );
    const shiftRoleIds = Array.from(
      new Set(
        shiftRoles
          .map((roleRecord) => roleRecord.id)
          .filter(
            (value): value is number => Number.isInteger(value) && value > 0,
          ),
      ),
    );
    const profilePhotoPath =
      typeof user.profilePhotoPath === 'string' && user.profilePhotoPath.trim()
        ? user.profilePhotoPath.trim()
        : null;

    req.user = decoded;
    req.authContext = {
      id: user.id,
      userTypeId: user.userTypeId ?? null,
      roleSlug,
      userTypeSlug: role?.slug ?? null,
      roleName: role?.name ?? null,
      staffType: staffProfile?.active ? staffProfile.staffType : null,
      firstName: user.firstName ?? null,
      lastName: user.lastName ?? null,
      profilePhotoPath,
      profilePhotoVersion: profilePhotoPath
        ? `${user.id}-${user.updatedAt?.getTime() ?? 0}`
        : null,
      shiftRoleIds,
      shiftRoleSlugs,
    };
    req.permissionCache = new Map();
    const requestId = getRequestContextValue('requestId');
    if (requestId) {
      performanceMonitorService.attachAuthenticatedUser(requestId, {
        userId: user.id,
        userTypeId: user.userTypeId ?? null,
        firstName: user.firstName ?? null,
        lastName: user.lastName ?? null,
        roleName: role?.name ?? null,
      });
      queryDiagnosticsService.attachAuthenticatedUser(requestId, {
        userId: user.id,
        userTypeId: user.userTypeId ?? null,
        firstName: user.firstName ?? null,
        lastName: user.lastName ?? null,
        roleName: role?.name ?? null,
      });
    }
    setRequestContextValue('userId', user.id);
    setRequestContextValue('userTypeId', user.userTypeId ?? null);
    setRequestContextValue('firstName', user.firstName ?? null);
    setRequestContextValue('lastName', user.lastName ?? null);
    setRequestContextValue('roleName', role?.name ?? null);
    setRequestContextValue('roleSlug', roleSlug);

    if (!enforceMetaReviewerApiBoundary(req, res)) return;
    if (!enforceExternalPortalApiBoundary(req, res)) return;
    await enforceProductScopedApiBoundary(req, res, next);
  } catch (error) {
    res.status(403).json({ error: 'Forbidden, invalid or expired token' });
  }
};

export default authenticateJWT;
