jest.mock('../../services/taskAutomationLogService.js', () => ({ syncAutomationTaskLog: jest.fn() }));
jest.mock('../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), update: jest.fn() } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/AssistantManagerTaskTemplate.js', () => ({ __esModule: true, default: { findAll: jest.fn(), findByPk: jest.fn() } }));
jest.mock('../../models/AuditLog.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../services/productScopeService.js', () => ({ getAllowedProductTypeIds: jest.fn(), requireProductAccess: jest.fn() }));
jest.mock('../../services/configService.js', () => ({ updateConfigValue: jest.fn(), getConfigValue: () => 'Europe/Warsaw' }));
jest.mock('../../services/taskAutomationService.js', () => ({ getTaskAutomationRules: jest.fn(), getTaskOwnerCandidates: jest.fn(), processTaskAutomationQueue: jest.fn(), synchronizeBookingTasksNow: jest.fn() }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { error: jest.fn() } }));

import sequelize from '../../config/database';
import Booking from '../../models/Booking';
import AuditLog from '../../models/AuditLog';
import { getAllowedProductTypeIds, requireProductAccess } from '../../services/productScopeService';
import HttpError from '../../errors/HttpError';
import { getTaskAutomationRules, synchronizeBookingTasksNow } from '../../services/taskAutomationService';
import { updateAutomationTask, saveAutomationRules } from '../taskAutomationController';

const updated = '2026-12-01T10:00:00.000Z';
const task = { id: '1', rule_id: 'phone', kind: 'booking_phone', booking_id: '42', product_id: 28, status: 'pending',
  owner_id: 7, task_date: '2026-12-01', updated_at: updated, meta: {} };
const transaction = { LOCK: { UPDATE: 'UPDATE' } };
const response = () => { const res = { status: jest.fn(), json: jest.fn() }; res.status.mockReturnValue(res); return res; };
const req = (body: Record<string, unknown>, roleSlug = 'assistant-manager') => ({ params: { id: '1' }, body: { expectedUpdatedAt: updated, ...body }, authContext: { id: 7, roleSlug } }) as never;
describe('stationary task updates', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(getAllowedProductTypeIds).mockResolvedValue(null);
    (sequelize.query as jest.Mock).mockImplementation(async (sql: string) => sql.startsWith('SELECT') ? [{ ...task }] : []);
    (sequelize.transaction as jest.Mock).mockImplementation(async callback => callback(transaction));
    jest.mocked(getTaskAutomationRules).mockResolvedValue([{ id: 'phone', enabled: true } as never]);
    (Booking.findByPk as jest.Mock).mockResolvedValue({ status: 'confirmed', attendanceStatus: 'checked_in_full', guestPhone: '+48123456789' });
  });
  it('saves the booking phone and completes its linked task in the same transaction', async () => {
    const res = response();
    await updateAutomationTask(req({ action: 'complete', phone: '+48 123 456 789' }), res as never);
    expect(Booking.update).toHaveBeenCalledWith({ guestPhone: '+48123456789' }, { where: { id: '42' }, transaction });
    expect(synchronizeBookingTasksNow).toHaveBeenCalledWith(42, transaction);
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ actorId: 7, metaJson: expect.objectContaining({ status: 'completed', taskDate: '2026-12-01' }) }), { transaction });
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
  it('rejects stale changes and invalid phone numbers without changing the booking', async () => {
    const stale = response();
    await updateAutomationTask(req({ action: 'complete', phone: '+48123456789', expectedUpdatedAt: 'old' }), stale as never);
    expect(stale.status).toHaveBeenCalledWith(409);
    const invalid = response();
    await updateAutomationTask(req({ action: 'complete', phone: 'not available' }), invalid as never);
    expect(invalid.status).toHaveBeenCalledWith(400);
    expect(Booking.update).not.toHaveBeenCalled();
  });
  it('requires a recorded waiver reason and never changes the task date from request input', async () => {
    const res = response();
    await updateAutomationTask(req({ action: 'waive', waiverReason: 'customer_opt_out', reason: '', taskDate: '2027-01-01' }), res as never);
    expect(res.status).toHaveBeenCalledWith(400);
    expect(AuditLog.create).not.toHaveBeenCalled();
  });
  it('keeps assistant managers from changing another assignee task', async () => {
    (sequelize.query as jest.Mock).mockResolvedValue([{ ...task, owner_id: 99 }]);
    const res = response();
    await updateAutomationTask(req({ action: 'complete', phone: '+48123456789' }), res as never);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(Booking.update).not.toHaveBeenCalled();
  });
  it('does not let assistant managers configure company-wide rules', async () => {
    const res = response();
    await saveAutomationRules(req({ rules: [] }), res as never);
    expect(res.status).toHaveBeenCalledWith(403);
  });
  it('recognizes the existing manager alias when reopening another person task', async () => {
    (sequelize.query as jest.Mock).mockImplementation(async (sql: string) => sql.startsWith('SELECT') ? [{ ...task, owner_id: 99, status: 'waived' }] : []);
    const res = response();
    await updateAutomationTask(req({ action: 'reopen', reason: 'Corrected contact information' }, 'mgr'), res as never);
    expect(res.json).toHaveBeenCalledWith({ success: true });
  });
  it('preserves completed history instead of reassigning and replacing its completion record', async () => {
    (sequelize.query as jest.Mock).mockImplementation(async (sql: string) => sql.startsWith('SELECT') ? [{ ...task, status: 'completed' }] : []);
    const res = response();
    await updateAutomationTask(req({ action: 'assign', shiftAssignmentId: 9 }, 'manager'), res as never);
    expect(res.status).toHaveBeenCalledWith(409);
    expect(AuditLog.create).not.toHaveBeenCalled();
    expect((sequelize.query as jest.Mock).mock.calls.some(([sql]) => sql.startsWith('UPDATE task_automation_items'))).toBe(false);
  });
  it('rechecks the locked booking product before waiving a task whose source was reassigned', async () => {
    (Booking.findByPk as jest.Mock).mockResolvedValue({ productId: 99 });
    jest.mocked(requireProductAccess).mockImplementation(async (_req, productId) => {
      if (productId === 99) throw new HttpError(403, 'Outside scope');
    });
    const res = response();
    await updateAutomationTask(req({ action: 'waive', waiverReason: 'not_applicable', reason: 'Moved product' }), res as never);
    expect(requireProductAccess).toHaveBeenCalledWith(expect.anything(), 99);
    expect(res.status).toHaveBeenCalledWith(403);
    expect(AuditLog.create).not.toHaveBeenCalled();
  });
});
