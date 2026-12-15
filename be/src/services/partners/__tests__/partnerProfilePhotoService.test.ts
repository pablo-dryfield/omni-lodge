jest.mock('../../../models/User.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({ PartnerMember: { findAll: jest.fn() } }));
import User from '../../../models/User';
import { PartnerMember } from '../../../models/Partner';
import { partnerProfilePhoto } from '../partnerProfilePhotoService';
import type { PartnerContext } from '../partnerAccess';

const context = (overrides: Partial<PartnerContext> = {}) => ({ partner: { id: 9 }, actorId: 7, admin: false, role: 'owner', scopes: null, ...overrides } as PartnerContext);
beforeEach(() => {
  jest.resetAllMocks();
  (PartnerMember.findAll as jest.Mock).mockResolvedValue([{ userId: 7 }]);
  (User.findAll as jest.Mock).mockResolvedValue([{ id: 7, profilePhotoPath: 'drive:private-id', updatedAt: new Date('2026-12-15T12:00:00Z') }]);
});
it('restricts a member or preview identity to their own active membership', async () => {
  expect(await partnerProfilePhoto(context())).toEqual({ path: 'drive:private-id', version: '7-1797336000000' });
  expect(PartnerMember.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { partnerId: 9, active: true, userId: 7 } }));
  expect(User.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ status: true, approved: true }), attributes: ['id', 'profilePhotoPath', 'updatedAt'] }));
});
it('uses the first eligible active owner for an internal administrator', async () => {
  (PartnerMember.findAll as jest.Mock).mockResolvedValue([{ userId: 6 }, { userId: 7 }]);
  expect(await partnerProfilePhoto(context({ admin: true, actorId: 1 }))).toMatchObject({ version: '7-1797336000000' });
  expect(PartnerMember.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { partnerId: 9, active: true, role: 'owner' }, order: [['id', 'ASC']] }));
});
it('does not expose personal photos to partner API credentials', async () => {
  expect(await partnerProfilePhoto(context({ actorId: null, role: 'api', scopes: ['read'] }))).toBeNull();
  expect(PartnerMember.findAll).not.toHaveBeenCalled();
});
it('does not fall back to another member when the current user has no photo', async () => {
  (User.findAll as jest.Mock).mockResolvedValue([{ id: 7, profilePhotoPath: '  ' }]);
  expect(await partnerProfilePhoto(context())).toBeNull();
});
it('returns no photo after membership removal without querying other users', async () => {
  (PartnerMember.findAll as jest.Mock).mockResolvedValue([]);
  expect(await partnerProfilePhoto(context())).toBeNull();
  expect(User.findAll).not.toHaveBeenCalled();
});
