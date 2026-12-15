import User from '../models/User.js';
import UserType from '../models/UserType.js';
import HttpError from '../errors/HttpError.js';
import type { AffiliateLinkActor } from './affiliateLinkService.js';

const PREVIEW_ROLES = new Set(['admin', 'administrator', 'owner', 'manager']);

export const affiliatePreviewActor = async (
  actor: AffiliateLinkActor,
  value: unknown,
): Promise<AffiliateLinkActor> => {
  if (value == null) return actor;

  if (!PREVIEW_ROLES.has(actor.roleSlug?.trim().toLowerCase() ?? '')) {
    throw new HttpError(403, 'Only administrators and managers can preview affiliate pages.');
  }

  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new HttpError(400, 'Select an affiliate to preview.');
  }

  const user = await User.findByPk(id, {
    include: [{ model: UserType, as: 'role', attributes: ['slug'] }],
  });
  const slug = (user as unknown as { role?: { slug?: string } } | null)?.role?.slug;
  if (!user || slug !== 'affiliate') {
    throw new HttpError(404, 'Affiliate account not found.');
  }

  return { id, roleSlug: 'affiliate' };
};
