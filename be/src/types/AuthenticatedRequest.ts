import { Request } from 'express';
import { JwtPayload } from 'jsonwebtoken';
import type { StaffType } from '../models/StaffProfile.js';

export interface AuthorizationContext {
  id: number;
  userTypeId: number | null;
  roleSlug: string | null;
  userTypeSlug?: string | null;
  roleName?: string | null;
  /** Active staff profile type; null when the user has no active staff profile. */
  staffType?: StaffType | null;
  firstName?: string | null;
  lastName?: string | null;
  /** Internal storage locator. Never include this value in an API response. */
  profilePhotoPath?: string | null;
  profilePhotoVersion?: string | null;
  shiftRoleIds?: number[];
  shiftRoleSlugs?: string[];
}

export interface StaffPayoutReceiptAccessContext {
  userId: number;
  receiptId: number;
  actionId: number;
  tokenId: string;
  expiresAt: number;
}

export interface AuthenticatedRequest extends Request {
  /** Internal hashed login-session namespace. Never a token or public session field. */
  metaReviewSessionId?: string;
  /** Resolved once per authenticated request; null means company-wide access. */
  productTypeScope?: number[] | null;
  user?: string | JwtPayload;
  authContext?: AuthorizationContext;
  staffPayoutAccessScope?: 'all' | 'self';
  receiptAccess?: StaffPayoutReceiptAccessContext;
  permissionCache?: Map<string, Set<string>>;
  file?: Express.Multer.File;
  files?: Express.Multer.File[] | Record<string, Express.Multer.File[]>;
}
