import { Op } from 'sequelize';
import User from '../../models/User.js';
import { PartnerMember } from '../../models/Partner.js';
import type { PartnerContext } from './partnerAccess.js';

/** Use the signed-in (or previewed) member's photo. Internal administration
 * represents the company's first active owner. Never expose a storage path. */
export async function partnerProfilePhoto(context: PartnerContext): Promise<{ path: string; version: string } | null> {
  if (context.scopes || (!context.admin && !context.actorId)) return null;
  const members = await PartnerMember.findAll({
    where: { partnerId: context.partner.id, active: true, ...(context.admin ? { role: 'owner' } : { userId: context.actorId! }) },
    order: [['id', 'ASC']],
  });
  if (!members.length) return null;
  const users = await User.findAll({
    where: { id: { [Op.in]: members.map(member => member.userId) }, status: true, approved: true },
    attributes: ['id', 'profilePhotoPath', 'updatedAt'],
  });
  const member = members.find(candidate => users.some(user => user.id === candidate.userId));
  const user = users.find(candidate => candidate.id === member?.userId);
  const path = user?.profilePhotoPath?.trim();
  if (!user || !path) return null;
  return { path, version: `${user.id}-${new Date(user.updatedAt).getTime()}` };
}
