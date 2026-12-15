jest.mock('../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../__mocks__/sequelizeModelStub.ts', () => ({ __esModule: true, default: { findOne: jest.fn(), findAll: jest.fn() } }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/AssistantManagerTaskTemplate.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/AuditLog.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../services/taskAutomationService.js', () => ({ getTaskAutomationRules: jest.fn(), getTaskOwnerCandidates: jest.fn(), synchronizeBookingTasksNow: jest.fn() }));
jest.mock('../../services/taskAutomationLogService.js', () => ({ syncAutomationTaskLog: jest.fn() }));
jest.mock('../../services/productScopeService.js', () => ({ getAllowedProductTypeIds: jest.fn(), requireProductAccess: jest.fn() }));
jest.mock('../../services/configService.js', () => ({ updateConfigValue: jest.fn() }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { error: jest.fn() } }));
import sequelize from '../../config/database';
import User from '../../__mocks__/sequelizeModelStub';
import AuditLog from '../../models/AuditLog';
import { getTaskAutomationRules, getTaskOwnerCandidates } from '../../services/taskAutomationService';
import { syncAutomationTaskLog } from '../../services/taskAutomationLogService';
import { getAllowedProductTypeIds } from '../../services/productScopeService';
import { updateAutomationTask } from '../taskAutomationController';
import { DEFAULT_TASK_AUTOMATION_RULES } from '../../config/taskAutomationConfig';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest';
import type { Response } from 'express';

const task = { id: '90', rule_id: DEFAULT_TASK_AUTOMATION_RULES[2].id, kind: 'staff_approval', task_date: '2026-12-15', owner_id: 7, shift_assignment_id: 8, booking_id: null, product_id: null, status: 'pending', updated_at: '2026-12-15T12:00:00Z', meta: { sourceTaskDate: '2026-12-15' } };
const body = { action: 'reschedule', taskDate: '2026-12-16', ownerMode: 'person', userId: 9, reason: 'Cover tomorrow', expectedUpdatedAt: '2026-12-15T12:00:00.000Z' };
const run = async (changes = {}, roleSlug = 'admin') => {
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  await updateAutomationTask({ params: { id: '90' }, body: { ...body, ...changes }, authContext: { id: 7, roleSlug } } as unknown as AuthenticatedRequest, res as unknown as Response);
  return res;
};
beforeEach(() => {
  jest.resetAllMocks();
  (sequelize.query as jest.Mock).mockImplementation(async (sql: string) => sql.startsWith('SELECT') ? [{ ...task, meta: { ...task.meta } }] : []);
  (sequelize.transaction as jest.Mock).mockImplementation(callback => callback({ LOCK: { UPDATE: 'UPDATE' } }));
  (getAllowedProductTypeIds as jest.Mock).mockResolvedValue(null);
  (getTaskAutomationRules as jest.Mock).mockResolvedValue([{ ...DEFAULT_TASK_AUTOMATION_RULES[2], enabled: true }]);
  (getTaskOwnerCandidates as jest.Mock).mockResolvedValue([]);
  (User.findOne as jest.Mock).mockResolvedValue({ id: 9 });
});
it('moves the existing task/log and records both original and new responsibility', async () => {
  expect((await run()).json).toHaveBeenCalledWith({ success: true });
  expect(syncAutomationTaskLog).toHaveBeenCalledWith(expect.objectContaining({ id: '90', task_date: '2026-12-16', owner_id: 9, shift_assignment_id: null, meta: expect.objectContaining({ managerTaskDate: '2026-12-16', managerOwnerId: 9 }) }), expect.anything(), expect.anything());
  expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'task-automation.reschedule', metaJson: expect.objectContaining({ previousDate: '2026-12-15', taskDate: '2026-12-16', previousOwnerId: 7, ownerId: 9 }) }), expect.anything());
});
it('can change only the person without freezing the task source date', async () => {
  await run({ taskDate: task.task_date });
  const meta = (syncAutomationTaskLog as jest.Mock).mock.calls[0][0].meta;
  expect(meta).not.toHaveProperty('managerTaskDate');
  expect(meta.managerOwnerId).toBe(9);
});
it('keeps a date-only change unassigned when no schedule has been published', async () => {
  await run({ ownerMode: 'schedule' });
  expect(syncAutomationTaskLog).toHaveBeenCalledWith(expect.objectContaining({ owner_id: null, task_date: '2026-12-16' }), expect.anything(), expect.anything());
});
it.each([{ taskDate: '2026-02-31' }, { userId: 0 }, { reason: '' }])('rejects invalid changes without modifying the task', async changes => {
  expect((await run(changes)).status).toHaveBeenCalledWith(400);
  expect(syncAutomationTaskLog).not.toHaveBeenCalled();
});
it('rejects stale changes and non-manager reassignment', async () => {
  expect((await run({ expectedUpdatedAt: '2026-12-14T12:00:00Z' })).status).toHaveBeenCalledWith(409);
  expect((await run({}, 'assistant-manager')).status).toHaveBeenCalledWith(403);
  expect(syncAutomationTaskLog).not.toHaveBeenCalled();
});
