jest.mock('../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), update: jest.fn() } }));
jest.mock('../../models/AssistantManagerTaskLog.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), create: jest.fn() } }));
jest.mock('../../models/AssistantManagerTaskTemplate.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), findOne: jest.fn() } }));
jest.mock('../../models/AuditLog.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../productScopeService.js', () => ({ getAllowedProductTypeIds: jest.fn(), requireProductAccess: jest.fn() }));

import sequelize from '../../config/database';
import Booking from '../../models/Booking';
import Log from '../../models/AssistantManagerTaskLog';
import Template from '../../models/AssistantManagerTaskTemplate';
import { getConfigValue } from '../configService';
import { getAllowedProductTypeIds, requireProductAccess } from '../productScopeService';
import { DEFAULT_TASK_AUTOMATION_RULES } from '../../config/taskAutomationConfig';
import { canAutoCompletePhoneTask, syncAutomationTaskLog, lockAutomationTaskForLog, applyAutomationLogStatus, assertAutomationTaskNotMoved, automationLogVisibility } from '../taskAutomationLogService';
import type { AutomationTask } from '../taskAutomationService';

const tx = { LOCK: { UPDATE: 'UPDATE' } } as never;
const rule = { ...DEFAULT_TASK_AUTOMATION_RULES[2], enabled: true, startDate: '2026-12-01', shiftTemplateIds: [7,8], taskTemplates: [{ templateId: 30, titleSuffix: 'Follow-up' }] };
const task = { id: '90', rule_id: rule.id, kind: 'staff_approval', template_id: 30, task_log_id: 41, title: 'Person - Follow-up', task_date: '2026-12-06',
  owner_id: 7, status: 'pending', meta: {}, booking_id: null } as AutomationTask;
const req = { authContext: { id: 7, roleSlug: 'assistant-manager' } } as never;

describe('automation creates normal planner work', () => {
  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(Template.findByPk).mockResolvedValue({ id: 30, isActive: true, scheduleConfig: { points: 3, evidenceRules: [{ type: 'link', required: true }] } } as never);
    jest.mocked(getAllowedProductTypeIds).mockResolvedValue(null);
    jest.mocked(getConfigValue).mockReturnValue([rule]);
  });
  it('creates one real dashboard log with template points and its durable source identity', async () => {
    jest.mocked(Log.create).mockResolvedValue({ id: 41 } as never);
    await syncAutomationTaskLog({ ...task, task_log_id: null }, rule, tx);
    expect(Log.create).toHaveBeenCalledWith(expect.objectContaining({ templateId: 30, userId: 7, taskDate: '2026-12-06',
      meta: expect.objectContaining({ points: 3, automationItemId: '90' }) }), { transaction: tx });
    expect(sequelize.query).toHaveBeenCalledWith(expect.stringContaining('SET task_log_id'), expect.objectContaining({ transaction: tx, replacements: { log: 41, id: '90' } }));
  });
  it('resets reminder receipts on reassignment while retaining task evidence and points', async () => {
    const log = { id: 41, templateId: 30, userId: 7, taskDate: '2026-12-06', status: 'pending',
      meta: { points: 3, evidenceItems: [{ id: 'existing-photo' }], pushNotificationEvents: { 'start:old': 'sent' } }, update: jest.fn() };
    jest.mocked(Log.findByPk).mockResolvedValue(log as never);
    await syncAutomationTaskLog({ ...task, owner_id: 9, task_date: '2026-12-07' }, rule, tx);
    const saved = log.update.mock.calls[0][0];
    expect(saved).toMatchObject({ userId: 9, taskDate: '2026-12-07', meta: { points: 3, evidenceItems: [{ id: 'existing-photo' }] } });
    expect(saved.meta).not.toHaveProperty('pushNotificationEvents');
  });
  it('cannot auto-complete a phone task if its default template was given evidence requirements', async () => {
    jest.mocked(Template.findOne).mockResolvedValue({ isActive: true, scheduleConfig: {} } as never);
    expect(await canAutoCompletePhoneTask(DEFAULT_TASK_AUTOMATION_RULES[0], tx)).toBe(true);
    jest.mocked(Template.findOne).mockResolvedValue({ isActive: true, scheduleConfig: { evidenceRules: [{ type: 'link', required: true }] } } as never);
    expect(await canAutoCompletePhoneTask(DEFAULT_TASK_AUTOMATION_RULES[0], tx)).toBe(false);
    expect(await canAutoCompletePhoneTask({ ...DEFAULT_TASK_AUTOMATION_RULES[0], taskTemplateId: 30 }, tx)).toBe(false);
  });
  it('automatically completes a configured phone-only template, but never skips additional evidence', async () => {
    const explicit = { ...DEFAULT_TASK_AUTOMATION_RULES[0], taskTemplateId: 36 };
    jest.mocked(Template.findByPk).mockResolvedValue({ isActive: true, scheduleConfig: { automationKind: 'booking_phone' } } as never);
    expect(await canAutoCompletePhoneTask(explicit,tx)).toBe(true);
    jest.mocked(Template.findByPk).mockResolvedValue({ isActive: true, scheduleConfig: { automationKind: 'booking_phone', evidenceRules: [{ type: 'image', required: true }] } } as never);
    expect(await canAutoCompletePhoneTask(explicit,tx)).toBe(false);
  });
  it('records automatic delivery evidence without awarding manual task points', async () => {
    jest.mocked(Log.create).mockResolvedValue({ id: 41 } as never);
    await syncAutomationTaskLog({ ...task, task_log_id: null, status: 'completed', meta: { automaticCompletion: { type: 'whatsapp_delivery', provider_message_id: 'wamid.proof' } } },rule,tx);
    expect(Log.create).toHaveBeenCalledWith(expect.objectContaining({ status: 'completed',meta:expect.objectContaining({ points:0,automaticCompletion:expect.objectContaining({provider_message_id:'wamid.proof'}) }) }),expect.anything());
  });
  it('reuses the same log and preserves uploaded evidence through replay, swaps and reopening the schedule', async () => {
    const meta = { evidenceItems: [{ id: 'photo', storagePath: '/private/photo' }], points: 3 };
    const log = { id: 41, templateId: 30, status: 'pending', meta, update: jest.fn() };
    jest.mocked(Log.findByPk).mockResolvedValue(log as never);
    await syncAutomationTaskLog({ ...task, owner_id: 8 }, rule, tx);
    expect(log.update).toHaveBeenLastCalledWith(expect.objectContaining({ userId: 8, taskDate: task.task_date,
      meta: expect.objectContaining({ evidenceItems: meta.evidenceItems, points: 3, automationDetached: false }) }), { transaction: tx });
    await syncAutomationTaskLog({ ...task, owner_id: null }, rule, tx);
    expect(log.update).toHaveBeenLastCalledWith(expect.objectContaining({ taskDate: task.task_date, meta: expect.objectContaining({ automationDetached: true, evidenceItems: meta.evidenceItems }) }), { transaction: tx });
    expect(Log.create).not.toHaveBeenCalled();
  });
  it('does not reassign completed history or replace an evidence-bearing template', async () => {
    const log = { id: 41, templateId: 30, status: 'completed', meta: {}, update: jest.fn() };
    jest.mocked(Log.findByPk).mockResolvedValue(log as never);
    await syncAutomationTaskLog({ ...task, status: 'completed', owner_id: 99 }, rule, tx);
    expect(log.update).not.toHaveBeenCalled();
    jest.mocked(Log.findByPk).mockResolvedValue({ ...log, status: 'pending', templateId: 29, meta: { evidenceItems: [{ id: 'saved' }] } } as never);
    await expect(syncAutomationTaskLog(task, rule, tx)).rejects.toThrow('already has evidence');
  });
  it('waives existing work even after its original template was retired', async () => {
    const meta = { evidenceItems: [{ id: 'saved' }], points: 3 };
    const log = { id: 41, templateId: 30, status: 'pending', meta, update: jest.fn() };
    jest.mocked(Log.findByPk).mockResolvedValue(log as never);
    jest.mocked(Template.findByPk).mockResolvedValue(null);
    await syncAutomationTaskLog({ ...task, status: 'waived' }, rule, tx);
    expect(log.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'waived', meta: expect.objectContaining({ evidenceItems: meta.evidenceItems }) }), { transaction: tx });
  });
  it('moves a waived task date and owner together, retaining evidence and showing its source reason', async () => {
    const log = { id:4783, templateId:37, userId:188, taskDate:'2026-12-18', status:'waived',
      meta:{points:1,evidenceItems:[{id:'photo'}],pushNotificationEvents:{old:'sent'}},update:jest.fn() };
    jest.mocked(Log.findByPk).mockResolvedValue(log as never);
    jest.mocked(Template.findByPk).mockResolvedValue(null);
    await syncAutomationTaskLog({...task,owner_id:191,task_date:'2026-12-19',booking_id:'12442',status:'waived',
      meta:{autoWaiver:'booking_no_show'}},rule,tx);
    const saved=log.update.mock.calls[0][0];
    expect(saved).toMatchObject({userId:191,taskDate:'2026-12-19',status:'waived',completedAt:null,
      meta:{automationBookingId:12442,automationWaiverReason:'booking_no_show',points:1,evidenceItems:[{id:'photo'}]}});
    expect(saved.meta).not.toHaveProperty('pushNotificationEvents');
    expect(Log.create).not.toHaveBeenCalled();
  });
  it('locks the booking before its automation task and validates the current product', async () => {
    const booked = { ...task, booking_id: '42' };
    jest.mocked(sequelize.query).mockResolvedValue([booked] as never);
    jest.mocked(Booking.findByPk).mockResolvedValue({ id: 42, productId: 99 } as never);
    expect(await lockAutomationTaskForLog({ automationItemId: '90' }, req, tx)).toEqual(booked);
    expect(requireProductAccess).toHaveBeenCalledWith(req, 99);
    expect(jest.mocked(Booking.findByPk).mock.invocationCallOrder[0]).toBeLessThan(jest.mocked(sequelize.query).mock.invocationCallOrder[1]);
  });
  it.each([false, true])('requires a saved phone and uploaded screenshot even with force=%s', async force => {
    const review = { ...DEFAULT_TASK_AUTOMATION_RULES[1], enabled: true, startDate: '2026-12-01', shiftTemplateIds: [7,8] };
    jest.mocked(getConfigValue).mockReturnValue([review]);
    const t = { ...task, rule_id: review.id, kind: 'booking_review', booking_id: '42' };
    const screenshot = { id: 'saved', type: 'image', ruleKey: 'booking_feedback_screenshot', storagePath: '/private/task/message.webp', mimeType: 'image/webp' };
    const log = { id: 41, meta: { evidenceItems: [screenshot] } } as never;
    jest.mocked(Booking.findByPk).mockResolvedValue({ id: 42, guestPhone: null } as never);
    await expect(applyAutomationLogStatus(t, log, 'completed', { force }, req, tx)).rejects.toThrow('phone number first');
    jest.mocked(Booking.findByPk).mockResolvedValue({ id: 42, guestPhone: '123456789' } as never);
    await expect(applyAutomationLogStatus(t, log, 'completed', { force }, req, tx)).rejects.toThrow('phone number first');
    jest.mocked(Booking.findByPk).mockResolvedValue({ id: 42, guestPhone: '+48123456789' } as never);
    for (const evidenceItems of [[], [{ type: 'link', value: 'https://example.com' }], [{ ...screenshot, id: 'fabricated' }], [{ ...screenshot, mimeType: 'text/plain' }]]) {
      await expect(applyAutomationLogStatus(t, log, 'completed', { force, contacted: true, evidenceItems }, req, tx)).rejects.toThrow('screenshot');
    }
    expect(sequelize.query).not.toHaveBeenCalled();
    await applyAutomationLogStatus(t, log, 'completed', { force, evidenceItems: [screenshot] }, req, tx);
    expect(sequelize.query).toHaveBeenCalledWith(expect.stringContaining('UPDATE task_automation_items SET status'), expect.objectContaining({ transaction: tx, replacements: expect.objectContaining({ status: 'completed' }) }));
  });
  it('saves a normalized phone and completes its linked source atomically from the normal task', async () => {
    const phoneRule = { ...DEFAULT_TASK_AUTOMATION_RULES[0], enabled: true, startDate: '2026-12-01', shiftTemplateIds: [7,8] };
    jest.mocked(getConfigValue).mockReturnValue([phoneRule]);
    jest.mocked(Booking.findByPk).mockResolvedValue({ id: 42, guestPhone: null } as never);
    const t = { ...task, rule_id: phoneRule.id, kind: 'booking_phone', booking_id: '42' };
    for (const phone of ['', 'Unavailable', '123456789', '0048123456789']) {
      await expect(applyAutomationLogStatus(t, { id: 41 } as never, 'completed', { phone, force: true }, req, tx)).rejects.toThrow('valid customer phone');
    }
    expect(Booking.update).not.toHaveBeenCalled();
    await applyAutomationLogStatus(t, { id: 41 } as never, 'completed', { phone: '+48 123 456 789' }, req, tx);
    expect(Booking.update).toHaveBeenCalledWith({ guestPhone: '+48123456789' }, { where: { id: 42 }, transaction: tx });
    expect(sequelize.query).toHaveBeenCalledWith(expect.stringContaining('UPDATE task_automation_items SET status'), expect.objectContaining({ transaction: tx,
      replacements: expect.objectContaining({ status: 'completed', actor: 7 }) }));
  });
  it('records waivers and rejects moving or deleting source-owned work', async () => {
    await expect(applyAutomationLogStatus(task, { id: 41 } as never, 'waived', {}, req, tx)).rejects.toThrow('reason');
    await applyAutomationLogStatus(task, { id: 41 } as never, 'waived', { notes: 'Customer opted out' }, req, tx);
    expect(() => assertAutomationTaskNotMoved({ meta: { automationItemId: '90' } } as never)).toThrow('rule and published shift');
    expect(() => assertAutomationTaskNotMoved({ meta: {} } as never)).not.toThrow();
  });
  it('scopes reads to the live booking product and hides detached assignments', async () => {
    jest.mocked(getAllowedProductTypeIds).mockResolvedValue([2]);
    const sql = await automationLogVisibility(req);
    expect(sql.val).toContain('b.product_id');
    expect(sql.val).toContain('p."productTypeId" IN (2)');
    expect(sql.val).toContain('automationDetached');
  });
});
