jest.mock('../../config/database.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/User.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/UserType.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../middleware/authorizationMiddleware.js', () => ({ hasModuleActionPermission: jest.fn() }));
jest.mock('../productScopeService.js', () => ({ getAllowedProductTypeIds: jest.fn() }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
import User from '../../models/User';
import UserType from '../../models/UserType';
import { requestForActor } from '../messageCenter/access';
import { canConfigureStaffInvites } from '../messageCenter/staffInvitations';

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(User.findByPk).mockResolvedValue({ id: 1, userTypeId: 2, status: true, approved: true } as never);
  jest.mocked(UserType.findByPk).mockResolvedValue({ slug: 'owner', status: true } as never);
});
it('hydrates the real background sender context required by the staff invitation admin guard', async () => {
  const context = await requestForActor(1);
  expect(context.authContext).toEqual({ id: 1, userTypeId: 2, roleSlug: 'owner' });
  expect(canConfigureStaffInvites(context)).toBe(true);
});
it('retains the actual non-admin role rather than elevating a background sender', async () => {
  jest.mocked(UserType.findByPk).mockResolvedValue({ slug: 'assistant-manager', status: true } as never);
  expect(canConfigureStaffInvites(await requestForActor(1))).toBe(false);
});
it('rejects inactive or missing roles and inactive accounts', async () => {
  jest.mocked(UserType.findByPk).mockResolvedValue({ slug: 'owner', status: false } as never);
  await expect(requestForActor(1)).rejects.toMatchObject({ status: 403 });
  jest.mocked(UserType.findByPk).mockResolvedValue(null);
  await expect(requestForActor(1)).rejects.toMatchObject({ status: 403 });
  jest.mocked(User.findByPk).mockResolvedValue({ id: 1, userTypeId: 2, status: false, approved: true } as never);
  await expect(requestForActor(1)).rejects.toMatchObject({ status: 403 });
});
