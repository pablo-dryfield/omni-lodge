jest.mock('../taskAutomationLogService.js', () => ({ syncAutomationTaskLog: jest.fn(), canAutoCompletePhoneTask: async () => true }));
jest.mock('../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
// The repository maps service-level User imports to this shared model stub.
jest.mock('../../__mocks__/sequelizeModelStub.ts', () => ({ __esModule: true, default: { findByPk: jest.fn(), findOne: jest.fn() } }));
jest.mock('../../models/StaffProfile.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/AssistantManagerTaskTemplate.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/ShiftAssignment.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/ShiftInstance.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ScheduleWeek.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ShiftRole.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/AuditLog.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { error: jest.fn() } }));

import sequelize from '../../config/database';
import Booking from '../../models/Booking';
import userStub from '../../__mocks__/sequelizeModelStub';
import StaffProfile from '../../models/StaffProfile';
import Template from '../../models/AssistantManagerTaskTemplate';
import ShiftAssignment from '../../models/ShiftAssignment';
import { getConfigValue } from '../configService';
import logger from '../../utils/logger';
import { syncAutomationTaskLog } from '../taskAutomationLogService';
import { DEFAULT_TASK_AUTOMATION_RULES } from '../../config/taskAutomationConfig';
import { processTaskAutomationQueue, synchronizeBookingTasksNow, synchronizeTaskOwners, type AutomationTask } from '../taskAutomationService';

const User = userStub as { findByPk: jest.Mock; findOne: jest.Mock };

describe('stationary task source and owner synchronization', () => {
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  let items: AutomationTask[], approvals: object[], queue: object[], rules: typeof DEFAULT_TASK_AUTOMATION_RULES, feedbackReceipt: object[];
  let insideTransaction: boolean;
  beforeEach(() => {
    jest.resetAllMocks();
    items = []; approvals = []; queue = []; feedbackReceipt = []; insideTransaction = false;
    rules = DEFAULT_TASK_AUTOMATION_RULES.map(r => ({ ...r, enabled: true, startDate: '2026-12-01', shiftTemplateIds: [7] }));
    jest.mocked(getConfigValue).mockImplementation(key => key === 'TASK_AUTOMATION_RULES' ? rules : key === 'SCHED_TZ' ? 'Europe/Warsaw' : 50);
    (sequelize.transaction as jest.Mock).mockImplementation(async run => {
      insideTransaction = true;
      try { return await run(transaction); } finally { insideTransaction = false; }
    });
    (sequelize.query as jest.Mock).mockImplementation(async (sql: string, options: { replacements?: Record<string, any> } = {}) => {
      const p = options.replacements ?? {};
      if (sql.startsWith('SELECT rules_hash')) return [{ rules_hash: null }];
      if (sql.startsWith('SELECT d.id delivery_id')) return feedbackReceipt;
      if (sql.startsWith('SELECT kind,entity_id,revision')) return queue;
      if (sql.startsWith('SELECT * FROM task_automation_approvals')) return approvals;
      if (sql.startsWith('SELECT * FROM task_automation_items WHERE rule_id=')) return items.filter(t => t.rule_id === p.rule && t.subject_key === p.key);
      if (sql.startsWith('SELECT * FROM task_automation_items WHERE status=')) return items.filter(t => t.status === 'pending' || (t.status === 'completed' && t.meta.dashboardAwaitingOwner === true));
      if (sql.startsWith('SELECT * FROM task_automation_items WHERE subject_key LIKE')) return items.filter(t => t.subject_key.startsWith('staff:'));
      if (sql.startsWith('INSERT INTO task_automation_items(')) {
        if (!items.some(t => t.rule_id === p.rule && t.subject_key === p.key)) items.push({ id: String(items.length + 1), rule_id: p.rule, kind: p.kind,
          subject_key: p.key, booking_id: p.booking, subject_user_id: p.user, template_id: p.template, title: p.title,
          task_date: p.date, product_id: p.product, status: 'pending', owner_id: null, shift_assignment_id: null, meta: {}, updated_at: new Date() });
      }
      if (sql.startsWith('UPDATE task_automation_items SET')) {
        const t = items.find(t => t.id === p.id)!;
        Object.assign(t, { owner_id: p.owner, shift_assignment_id: p.assignment, meta: JSON.parse(p.meta) },
          p.title ? { title: p.title, task_date: p.date, product_id: p.product, status: p.status } : {});
      }
      if (sql.startsWith('DELETE FROM task_automation_queue')) expect(insideTransaction).toBe(false);
      return [];
    });
    (ShiftAssignment.findAll as jest.Mock).mockResolvedValue([{ id: 8, userId: 70, assignee: { status: true, approved: true },
      shiftRole: { slug: 'manager' }, shiftInstance: { date: '2026-12-04', shiftTemplateId: 7, scheduleWeek: { state: 'published' } } }]);
  });

  it('creates both staff templates once per approval and reassigns the same dated work after a swap or republish', async () => {
    rules = [{ ...rules[2], dateAnchor: 'approval', offsetDays: 1, taskTemplates: [{ templateId: 10, titleSuffix: 'Equipment handover' }, { templateId: 11, titleSuffix: 'Welcome check' }] }];
    approvals = [{ id: '90', approved_at: new Date('2026-12-03T11:00:00Z'), staff_type: 'volunteer', arrival_date: '2026-12-01' }];
    queue = [{ kind: 'staff', entity_id: '1', revision: '2' }];
    (User.findByPk as jest.Mock).mockResolvedValue({ id: 1, firstName: 'Jamie', lastName: 'Example', approved: true, status: true });
    (StaffProfile.findByPk as jest.Mock).mockResolvedValue({ staffType: 'volunteer', active: true });
    (Template.findByPk as jest.Mock).mockResolvedValue({ isActive: true, name: 'Template', scheduleConfig: {}, description: 'Complete handover' });
    const result = await processTaskAutomationQueue();
    expect(logger.error).not.toHaveBeenCalled();
    expect(result).toEqual({ processed: 1, failed: 0 });
    await processTaskAutomationQueue();
    expect(items).toHaveLength(2);
    expect(items.map(t => [t.subject_key, t.title, t.task_date, t.owner_id])).toEqual([
      ['staff:1:approval:90:template:10', 'Jamie Example — Equipment handover', '2026-12-04', 70],
      ['staff:1:approval:90:template:11', 'Jamie Example — Welcome check', '2026-12-04', 70],
    ]);
    (ShiftAssignment.findAll as jest.Mock).mockResolvedValue([]);
    await synchronizeTaskOwners(transaction as never);
    expect(items.every(t => t.owner_id === null && t.task_date === '2026-12-04')).toBe(true);
    (ShiftAssignment.findAll as jest.Mock).mockResolvedValue([{ id: 8, userId: 71, assignee: { status: true, approved: true }, shiftRole: { slug: 'manager' },
      shiftInstance: { date: '2026-12-04', shiftTemplateId: 7, scheduleWeek: { state: 'published' } } }]);
    await synchronizeTaskOwners(transaction as never);
    expect(items.map(t => [t.id, t.owner_id, t.task_date])).toEqual([['1', 71, '2026-12-04'], ['2', 71, '2026-12-04']]);
  });

  it('links phone availability and full no-show waivers without overwriting completed or manually waived history', async () => {
    rules = rules.slice(0, 2);
    const booking = { id: 42, productId: 28, platform: 'airbnb', experienceDate: '2026-12-03', status: 'confirmed', attendanceStatus: 'not_checked_in', attendedTotal: 0, guestPhone: null };
    (Booking.findByPk as jest.Mock).mockResolvedValue(booking);
    await synchronizeBookingTasksNow(42, transaction as never);
    expect(items[1].meta.waitingForPhone).toBe(true);
    (Booking.findByPk as jest.Mock).mockResolvedValue({ ...booking, guestPhone: '+48123456789', attendanceStatus: 'no_show' });
    await synchronizeBookingTasksNow(42, transaction as never);
    expect(items.map(t => t.status)).toEqual(['completed', 'waived']);
    expect(items[1].meta.autoWaiver).toBe('booking_no_show');
    (Booking.findByPk as jest.Mock).mockResolvedValue({ ...booking, guestPhone: '+48123456789', attendanceStatus: 'no_show', attendedTotal: 1 });
    await synchronizeBookingTasksNow(42, transaction as never);
    expect(items[1].status).toBe('pending');
    items[1].status = 'waived'; items[1].meta.manualWaiver = true;
    await synchronizeBookingTasksNow(42, transaction as never);
    expect(items.map(t => t.status)).toEqual(['completed', 'waived']);
  });
  it('waives pending follow-ups for a merged source while preserving already completed staff credit', async () => {
    rules = rules.slice(0, 2);
    (Booking.findByPk as jest.Mock).mockResolvedValue({ id: 42, productId: 28, platform: 'airbnb',
      experienceDate: '2026-12-03', status: 'confirmed', attendanceStatus: 'not_checked_in', attendedTotal: 0, guestPhone: null });
    await synchronizeBookingTasksNow(42, transaction as never);
    expect(items.map(t => t.status)).toEqual(['pending', 'pending']);
    items[0].status = 'completed';
    const base = (sequelize.query as jest.Mock).getMockImplementation()!;
    (sequelize.query as jest.Mock).mockImplementation((sql, options) => sql.startsWith('SELECT primary_booking_id FROM booking_merges')
      ? Promise.resolve([{ primary_booking_id: '43' }]) : base(sql, options));
    await synchronizeBookingTasksNow(42, transaction as never);
    expect(items.map(t => t.status)).toEqual(['completed', 'waived']);
  });
  it('keeps an explicit date and person across source synchronization and schedule swaps', async () => {
    rules = rules.slice(0, 1);
    (Booking.findByPk as jest.Mock).mockResolvedValue({ id: 42, productId: 28, platform: 'airbnb', experienceDate: '2026-12-03', status: 'confirmed', attendanceStatus: 'not_checked_in', attendedTotal: 0, guestPhone: null });
    await synchronizeBookingTasksNow(42, transaction as never);
    items[0].meta.managerTaskDate = '2026-12-05'; items[0].meta.managerOwnerId = 99;
    User.findOne.mockResolvedValue({ id: 99 });
    await synchronizeBookingTasksNow(42, transaction as never);
    await synchronizeTaskOwners(transaction as never);
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ task_date: '2026-12-05', owner_id: 99, shift_assignment_id: null, meta: { managerTaskDate: '2026-12-05', managerOwnerId: 99 } });
    User.findOne.mockResolvedValue(null);
    await synchronizeTaskOwners(transaction as never);
    expect(items[0].owner_id).toBeNull();
    expect(items[0].meta.assignmentIssue).toContain('manually assigned person is inactive');
  });
  it('adds an automatically satisfied phone task to the normal dashboard when its schedule is published later', async () => {
    rules = rules.slice(0, 1);
    (Booking.findByPk as jest.Mock).mockResolvedValue({ id: 42, productId: 28, platform: 'airbnb', experienceDate: '2026-12-04', status: 'confirmed',
      attendanceStatus: 'not_checked_in', attendedTotal: 0, guestPhone: '+48123456789' });
    (ShiftAssignment.findAll as jest.Mock).mockResolvedValue([]);
    await synchronizeBookingTasksNow(42, transaction as never);
    expect(items[0]).toMatchObject({ status: 'completed', owner_id: null, meta: { dashboardAwaitingOwner: true } });
    (ShiftAssignment.findAll as jest.Mock).mockResolvedValue([{ id: 8, userId: 70, assignee: { status: true, approved: true },
      shiftRole: { slug: 'manager' }, shiftInstance: { date: '2026-12-04', shiftTemplateId: 7, scheduleWeek: { state: 'published' } } }]);
    await synchronizeTaskOwners(transaction as never);
    expect(items[0]).toMatchObject({ status: 'completed', owner_id: 70, task_date: '2026-12-04', meta: { dashboardAwaitingOwner: false } });
  });
  it('uses a linked confirmed delivery as feedback evidence while preserving manual waivers and completed history', async () => {
    rules=rules.slice(1,2);
    (Booking.findByPk as jest.Mock).mockResolvedValue({ id:42,productId:28,platform:'airbnb',experienceDate:'2026-12-03',experienceStartAt:'2026-12-03T20:00:00Z',status:'confirmed',attendanceStatus:'checked_in',attendedTotal:1,guestPhone:'+48123456789' });
    await synchronizeBookingTasksNow(42,transaction as never);expect(items[0].status).toBe('pending');
    feedbackReceipt=[{delivery_id:'verified',provider_message_id:'wamid.proof',delivery_status:'delivered'}];
    await synchronizeBookingTasksNow(42,transaction as never);
    expect(items[0]).toMatchObject({status:'completed',meta:{automaticCompletion:{type:'whatsapp_delivery',provider_message_id:'wamid.proof'}}});
    items[0].status='waived';items[0].meta.manualWaiver=true;
    await synchronizeBookingTasksNow(42,transaction as never);expect(items[0].status).toBe('waived');
  });
  it('retains failed queue work and creates one task when synchronization is retried successfully', async () => {
    rules = rules.slice(0, 1);
    queue = [{ kind: 'booking', entity_id: '11734', revision: '2' }];
    (Booking.findByPk as jest.Mock).mockResolvedValue({ id: 11734, productId: 28, platform: 'airbnb',
      experienceDate: '2026-12-04', status: 'confirmed', attendanceStatus: 'not_checked_in', attendedTotal: 0, guestPhone: null });
    (sequelize.transaction as jest.Mock).mockImplementation(async run => {
      const before = structuredClone(items);
      insideTransaction = true;
      try { return await run(transaction); }
      catch (error) { items = before; throw error; }
      finally { insideTransaction = false; }
    });
    const queryMock = sequelize.query as jest.Mock;
    const query = queryMock.getMockImplementation()!;
    let failOnce = true;
    queryMock.mockImplementation(async (sql: string, options: object) => {
      if (failOnce && sql.startsWith('UPDATE task_automation_items SET title=')) {
        failOnce = false;
        throw new Error('Temporary database failure');
      }
      return query(sql, options);
    });
    expect(await processTaskAutomationQueue()).toEqual({ processed: 0, failed: 1 });
    expect(items).toHaveLength(0);
    expect(queryMock.mock.calls.filter(([sql]) => sql.startsWith('DELETE FROM task_automation_queue'))).toHaveLength(0);
    expect(queryMock).toHaveBeenCalledWith(expect.stringContaining('SET attempts=attempts+1'), expect.objectContaining({
      replacements: expect.objectContaining({ kind: 'booking', id: '11734', revision: '2' }),
    }));
    expect(await processTaskAutomationQueue()).toEqual({ processed: 1, failed: 0 });
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ subject_key: 'booking:11734', booking_id: 11734, status: 'pending', owner_id: 70 });
    await processTaskAutomationQueue(); // Replayed work also keeps the same task.
    expect(items).toHaveLength(1);
  });
  it('updates a waived follow-up when its recorded published manager is corrected, without reopening it or rewriting completed work', async () => {
    rules=[rules[1]];
    const waived={id:'10101',rule_id:rules[0].id,kind:'booking_review',task_date:'2026-12-04',status:'waived',owner_id:70,shift_assignment_id:8,meta:{autoWaiver:'booking_no_show'}} as AutomationTask;
    const completed={...waived,id:'10102',status:'completed'} as AutomationTask;
    items.push(waived,completed);
    (sequelize.query as jest.Mock).mockImplementationOnce(async()=>[waived]);
    (ShiftAssignment.findAll as jest.Mock).mockResolvedValue([{id:8,userId:71,assignee:{status:true,approved:true},shiftRole:{slug:'manager'},shiftInstance:{date:'2026-12-04',shiftTemplateId:7,scheduleWeek:{state:'published'}}}]);
    await synchronizeTaskOwners(transaction as never);
    expect(waived.owner_id).toBe(71);expect(waived.status).toBe('waived');expect(waived.task_date).toBe('2026-12-04');
    expect(completed.owner_id).toBe(70);expect(completed.status).toBe('completed');
    expect(syncAutomationTaskLog).toHaveBeenCalledWith(expect.objectContaining({id:'10101',owner_id:71,status:'waived'}),expect.anything(),transaction);
  });

});
