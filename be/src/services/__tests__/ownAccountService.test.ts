jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../__mocks__/sequelizeModelStub.ts', () => ({ __esModule: true, default: { findByPk: jest.fn(), count: jest.fn() } }));
jest.mock('../profilePhotoStorageService.js', () => ({ storeProfilePhoto: jest.fn(), deleteProfilePhoto: jest.fn() }));
jest.mock('../staffPayoutReceiptValidation.js', () => ({ validateStaffPayoutReceiptPhoto: jest.fn() }));
jest.mock('bcryptjs', () => ({ __esModule: true, default: { hash: jest.fn() } }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { warn: jest.fn() } }));
import bcrypt from 'bcryptjs';
import sequelize from '../../config/database';
import User from '../../__mocks__/sequelizeModelStub';
import { storeProfilePhoto, deleteProfilePhoto } from '../profilePhotoStorageService';
import { getOwnAccount, saveOwnAccount } from '../ownAccountService';

const version = '2026-12-15T12:00:00.000Z';
const transaction = { LOCK: { UPDATE: 'UPDATE' } };
let user: Record<string, any>;
beforeEach(() => {
  jest.resetAllMocks();
  user = { id: 7, username: 'partner', firstName: 'Partner', lastName: 'User', email: 'partner@example.test',
    status: true, approved: true, profilePhotoPath: 'drive:private-photo', updatedAt: new Date(version),
    password: 'private-hash', userTypeId: 99, staffType: 'volunteer',
    get: jest.fn((key: string) => user[key]), update: jest.fn(async (values: Record<string, unknown>) => {
      Object.assign(user, values); user.updatedAt = new Date('2026-12-15T12:01:00Z'); return user;
    }) };
  (User.findByPk as jest.Mock).mockImplementation(async (id: number) => id === 7 ? user : null);
  (User.count as jest.Mock).mockResolvedValue(0);
  (sequelize.transaction as jest.Mock).mockImplementation(async run => run(transaction));
  (bcrypt.hash as jest.Mock).mockResolvedValue('new-private-hash');
});

it('returns only the authenticated account basic/contact projection and photo metadata', async () => {
  const result = await getOwnAccount(7);
  expect(result).toMatchObject({ id: 7, firstName: 'Partner', version, hasStoredProfilePhoto: true });
  for (const key of ['password', 'userTypeId', 'staffType', 'profilePhotoPath', 'profilePhotoUrl', 'approved', 'status']) expect(result).not.toHaveProperty(key);
  expect(User.findByPk).toHaveBeenCalledWith(7, expect.anything());
});
it.each(['id', 'userTypeId', 'role', 'status', 'approved', 'staffType', 'affiliateCommissionRate', 'profilePhotoPath', 'emergencyContactPhone', 'arrivalDate'])('rejects unauthorized field %s before touching an account', async field => {
  await expect(saveOwnAccount(7, { version, [field]: 'changed' })).rejects.toMatchObject({ status: 400 });
  expect(User.findByPk).not.toHaveBeenCalled();
  expect(storeProfilePhoto).not.toHaveBeenCalled();
});
it('hashes a password and changes only the authenticated account fields', async () => {
  const result = await saveOwnAccount(7, { version, firstName: 'Updated', password: 'new-password' });
  expect(bcrypt.hash).toHaveBeenCalledWith('new-password', 10);
  expect(user.update).toHaveBeenCalledWith({ firstName: 'Updated', password: 'new-private-hash', updatedBy: 7 }, { transaction });
  expect(result).not.toHaveProperty('password');
  expect(result.firstName).toBe('Updated');
  expect((User.findByPk as jest.Mock).mock.calls.every(([id]) => id === 7)).toBe(true);
});
it('blocks stale writes before uploading a photo', async () => {
  await expect(saveOwnAccount(7, { version: '2026-12-14T12:00:00Z', firstName: 'Old' })).rejects.toMatchObject({ status: 409 });
  expect(user.update).not.toHaveBeenCalled();
  expect(storeProfilePhoto).not.toHaveBeenCalled();
});
it('rechecks version under lock and only discards an unreferenced new upload', async () => {
  (storeProfilePhoto as jest.Mock).mockResolvedValue({ relativePath: 'drive:new-photo', driveWebViewLink: null });
  (User.findByPk as jest.Mock).mockResolvedValueOnce(user).mockResolvedValueOnce({ ...user, updatedAt: new Date('2026-12-15T12:02:00Z') });
  await expect(saveOwnAccount(7, { version }, { originalname: 'photo.jpg', mimetype: 'image/jpeg', buffer: Buffer.from('photo') } as Express.Multer.File)).rejects.toMatchObject({ status: 409 });
  expect(deleteProfilePhoto).toHaveBeenCalledWith('drive:new-photo');
  expect(deleteProfilePhoto).not.toHaveBeenCalledWith('drive:private-photo');
});
it('keeps an old photo if another account still references it', async () => {
  (User.count as jest.Mock).mockResolvedValue(1);
  await saveOwnAccount(7, { version, removeProfilePhoto: true });
  expect(user.update).toHaveBeenCalledWith(expect.objectContaining({ profilePhotoPath: null, profilePhotoUrl: null }), { transaction });
  expect(deleteProfilePhoto).not.toHaveBeenCalled();
});
it.each([{ password: 'short' }, { phone: '48502484066' }, { dateOfBirth: '2026-02-31' }, { email: 'invalid' }])('rejects invalid own-profile data', async changes => {
  await expect(saveOwnAccount(7, { version, ...changes })).rejects.toMatchObject({ status: 400 });
  expect(user.update).not.toHaveBeenCalled();
});
