jest.mock('../../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({ PartnerProfile: { findByPk: jest.fn() }, PartnerMember: { findAll: jest.fn(), findOne: jest.fn() }, PartnerNotificationPreference: { findOne: jest.fn(), create: jest.fn() }, PartnerEmailNotification: { findAll: jest.fn(), update: jest.fn() }, PartnerEvent: { create: jest.fn() } }));
jest.mock('../../../models/User.js', () => ({ __esModule: true, default: { findAll: jest.fn(), findOne: jest.fn() } }));
import sequelize from '../../../config/database';
import { PartnerProfile, PartnerMember, PartnerNotificationPreference, PartnerEmailNotification } from '../../../models/Partner';
import User from '../../../models/User';
import { partnerNotificationSettings, savePartnerNotificationSettings } from '../partnerNotificationPreferences';
import type { PartnerContext } from '../partnerAccess';
const context = { partner: { id: 9 }, actorId: 3, role: 'owner', admin: false, scopes: null } as unknown as PartnerContext;
beforeEach(() => {
  jest.clearAllMocks(); (sequelize.transaction as jest.Mock).mockImplementation(fn => fn({ LOCK: { UPDATE: 'UPDATE' } }));
  (PartnerProfile.findByPk as jest.Mock).mockResolvedValue(context.partner);
  (PartnerMember.findAll as jest.Mock).mockResolvedValue([{ userId: 3, role: 'owner' }]);
  (PartnerMember.findOne as jest.Mock).mockResolvedValue({ userId: 3, role: 'owner' });
  (User.findAll as jest.Mock).mockResolvedValue([{ id: 3, firstName: 'Alex', lastName: 'Example', email: 'account@example.test' }]);
  (User.findOne as jest.Mock).mockResolvedValue({ id: 3, firstName: 'Alex', lastName: 'Example', email: 'account@example.test' });
  (PartnerNotificationPreference.findOne as jest.Mock).mockResolvedValue(null);
  (PartnerNotificationPreference.create as jest.Mock).mockResolvedValue({ id: 1 });
  (PartnerEmailNotification.findAll as jest.Mock).mockResolvedValue([]);
});
it('defaults to opt-out and an empty secondary address', async () => {
  expect((await partnerNotificationSettings(context)).preferences).toEqual({ version: 0, secondaryEmail: '', trackingBookings: false, integrationBookings: false, paymentsReceived: false });
});
it('does not let a partner configure another member or use an API token', async () => {
  await expect(partnerNotificationSettings(context, 4)).rejects.toThrow('only your own');
  await expect(partnerNotificationSettings({ ...context, scopes: ['read'] })).rejects.toThrow('signed-in');
});
it('sets the cutoff at opt-in and accepts a secondary mailbox without generating deliveries', async () => {
  const result = await savePartnerNotificationSettings(context, { userId: 3, version: 0, secondaryEmail: ' alternate@example.test ', trackingBookings: true, integrationBookings: false, paymentsReceived: true });
  expect(PartnerNotificationPreference.create).toHaveBeenCalledWith(expect.objectContaining({ secondaryEmail: 'alternate@example.test', enabledSince: { trackingBookings: expect.any(String), paymentsReceived: expect.any(String) } }), expect.anything());
  expect(result.pendingCounts).toEqual({ trackingBookings: 0, integrationBookings: 0, paymentsReceived: 0 });
  expect(result.recent).toEqual([]);
});
it('rejects a stale edit and multiple-address or header-injection input', async () => {
  const body = { userId: 3, version: 0, secondaryEmail: '', trackingBookings: false, integrationBookings: false, paymentsReceived: false };
  (PartnerNotificationPreference.findOne as jest.Mock).mockResolvedValue({ version: 2 });
  await expect(savePartnerNotificationSettings(context, body)).rejects.toThrow('another session');
  await expect(savePartnerNotificationSettings(context, { ...body, secondaryEmail: 'a@example.test,b@example.test' })).rejects.toThrow('one valid');
  expect(PartnerNotificationPreference.create).not.toHaveBeenCalled();
});
