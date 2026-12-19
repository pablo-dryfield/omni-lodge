import { literal, QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../config/database.js';
import Booking from '../models/Booking.js';
import AssistantManagerTaskLog from '../models/AssistantManagerTaskLog.js';
import AssistantManagerTaskTemplate from '../models/AssistantManagerTaskTemplate.js';
import AuditLog from '../models/AuditLog.js';
import HttpError from '../errors/HttpError.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import type { TaskAutomationRule } from '../config/taskAutomationConfig.js';
import { parseTaskAutomationRules } from '../config/taskAutomationConfig.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { requireProductAccess, getAllowedProductTypeIds } from './productScopeService.js';
import { normalizeTaskPhone, supportsStationaryTemplate } from './taskAutomationPolicy.js';
import type { AutomationTask } from './taskAutomationService.js';

const query = <T extends object>(sql: string, replacements: Record<string, unknown>, transaction: Transaction) =>
  sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements, transaction });
const isManager = (req: AuthenticatedRequest) => ['admin','administrator','owner','manager','mgr'].includes(
  (req.authContext?.roleSlug ?? '').toLowerCase().replace(/[\s_-]+/g, ''));

export async function canAutoCompletePhoneTask(rule: TaskAutomationRule, transaction: Transaction): Promise<boolean> {
  const template = rule.taskTemplateId
    ? await AssistantManagerTaskTemplate.findByPk(rule.taskTemplateId, { transaction })
    : await AssistantManagerTaskTemplate.findOne({ where: { scheduleConfig: { automationKind: 'booking_phone' } }, transaction });
  return Boolean(template?.isActive && supportsStationaryTemplate(template.scheduleConfig)
    && (!rule.taskTemplateId || template.scheduleConfig?.automationKind === 'booking_phone')
    && !(Array.isArray(template.scheduleConfig?.evidenceRules) && template.scheduleConfig.evidenceRules.length));
}

/** A real planner log, not a second dashboard-only copy. Preserve uploaded evidence. */
export async function syncAutomationTaskLog(task: AutomationTask, rule: TaskAutomationRule, transaction: Transaction): Promise<void> {
  let log = task.task_log_id ? await AssistantManagerTaskLog.findByPk(task.task_log_id, { transaction, lock: transaction.LOCK.UPDATE }) : null;
  if (log?.status === 'completed' && task.status === 'completed') return;
  const sourceMeta: Record<string, unknown> = { ...log?.meta, automationItemId: String(task.id), automationKind: task.kind,
    automationTitle: task.title, automationPhone: task.meta.guestPhone ?? null,
    automationBookingId: task.booking_id ? Number(task.booking_id) : null,
    automationWaiverReason: task.meta.autoWaiver ?? task.meta.waiverNote ?? null };
  if (log && (log.userId !== task.owner_id || log.taskDate !== task.task_date)) delete sourceMeta.pushNotificationEvents;
  if (!task.owner_id) {
    if (log && log.status !== 'completed') await log.update({ ...(task.status === 'waived' ? { status: 'waived' as const } : {}),
      taskDate: task.task_date, meta: { ...sourceMeta, automationDetached: true } }, { transaction });
    return;
  }
  // Retiring a source/template must still waive its existing task and keep evidence.
  if (log && task.status === 'waived') {
    await log.update({ status: 'waived', completedAt: null, userId: task.owner_id, taskDate: task.task_date,
      meta: { ...sourceMeta, automationDetached: false } }, { transaction });
    return;
  }
  const template = task.template_id || rule.taskTemplateId
    ? await AssistantManagerTaskTemplate.findByPk(task.template_id ?? rule.taskTemplateId!, { transaction })
    : await AssistantManagerTaskTemplate.findOne({ where: { scheduleConfig: { automationKind: task.kind } }, transaction });
  if (!template?.isActive || !supportsStationaryTemplate(template.scheduleConfig)) {
    throw new Error('Select an active standard task template for automation rule "' + rule.name + '".');
  }
  const defaults = template.scheduleConfig ?? {};
  const meta: Record<string, unknown> = { ...sourceMeta,
    ...(task.meta.automaticCompletion ? { automaticCompletion: task.meta.automaticCompletion, points: 0 } : {}),
    automationTitle: task.title, automationPhone: task.meta.guestPhone ?? null, automationDetached: false, requireShift: false,
    ...(!log ? { points: task.meta.automaticCompletion ? 0 : Number(defaults.points ?? defaults.pointValue ?? 1), time: defaults.time ?? null,
      durationHours: Number(defaults.durationHours ?? 1), priority: defaults.priority ?? 'medium' } : {}) };
  // Reminder receipts belong to the previous person/date. Keep evidence and
  // scoring intact while allowing reminders for the new responsibility.
  if (log && (log.userId !== task.owner_id || log.taskDate !== task.task_date)) delete meta.pushNotificationEvents;
  // Midnight closure may have marked this pending task missed. Keep that status
  // until a normal planner reopen, a changed source date or an automatic waiver.
  const status = task.status === 'pending' && log?.status === 'missed' && log.taskDate === task.task_date ? 'missed' : task.status;
  if (!log) {
    log = await AssistantManagerTaskLog.create({ templateId: template.id, assignmentId: null, userId: task.owner_id,
      taskDate: task.task_date, status, completedAt: task.completed_at ? new Date(task.completed_at) : task.status === 'completed' ? new Date() : null, meta }, { transaction });
    await sequelize.query('UPDATE task_automation_items SET task_log_id=:log WHERE id=:id', { replacements: { log: log.id, id: task.id }, transaction });
    task.task_log_id = log.id;
  } else {
    if (log.templateId !== template.id && Array.isArray(log.meta.evidenceItems) && log.meta.evidenceItems.length)
      throw new Error('This task already has evidence. Keep its task template or resolve its recorded work first.');
    await log.update({ templateId: template.id, userId: task.owner_id, taskDate: task.task_date,
      status, completedAt: task.completed_at ? new Date(task.completed_at) : task.status === 'completed' ? new Date() : null, meta }, { transaction });
  }
}

/** Lock source before planner log, matching worker and ingestion lock order. */
export async function lockAutomationTaskForLog(meta: Record<string, unknown>, req: AuthenticatedRequest, transaction: Transaction): Promise<AutomationTask | null> {
  if (!meta.automationItemId) return null;
  const [initial] = await query<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id', { id: String(meta.automationItemId) }, transaction);
  if (!initial) throw new HttpError(409, 'The task automation source was removed.');
  if (initial.booking_id) {
    const booking = await Booking.findByPk(initial.booking_id, { transaction, lock: transaction.LOCK.UPDATE });
    if (booking?.productId) await requireProductAccess(req, booking.productId);
    else if (await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'The booking is outside your product scope.');
  } else if (await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'This staff task is outside your product scope.');
  const [task] = await query<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id FOR UPDATE', { id: initial.id }, transaction);
  if (!task.owner_id || (!isManager(req) && task.owner_id !== req.authContext?.id)) throw new HttpError(403, 'Only the current responsible person or a manager can change this task.');
  return task;
}

/** Runs in the planner's evidence-validated status transaction, even for force actions. */
export async function applyAutomationLogStatus(task: AutomationTask | null, log: AssistantManagerTaskLog,
  status: string | undefined, body: Record<string, unknown>, req: AuthenticatedRequest, transaction: Transaction): Promise<void> {
  if (!task || !status) return;
  if (task.task_log_id !== log.id) throw new HttpError(409, 'The task changed. Refresh before continuing.');
  await refreshConfigCacheKeys(['TASK_AUTOMATION_RULES']);
  const rule = parseTaskAutomationRules(getConfigValue('TASK_AUTOMATION_RULES') ?? []).find(r => r.id === task.rule_id && r.enabled);
  if (!rule) throw new HttpError(409, 'Enable this automation rule before changing its tasks.');
  const reason = typeof body.notes === 'string' ? body.notes.trim().slice(0,2000) : '';
  if (status === 'pending' && task.status === 'waived' && task.meta.manualWaiver !== true)
    throw new HttpError(409, 'Correct the booking or linked source before reopening this automatic waiver.');
  if (status === 'completed') {
    if (task.status === 'waived') throw new HttpError(409, 'Reopen this waived task before completing it.');
    if (task.kind === 'booking_phone' || task.kind === 'booking_review') {
      const booking = await Booking.findByPk(task.booking_id!, { transaction });
      if (!booking || booking.status === 'cancelled' || (task.kind === 'booking_review' && booking.attendanceStatus === 'no_show' && !(Number(booking.attendedTotal) > 0)))
        throw new HttpError(409, 'This booking was cancelled or marked no-show. Refresh its tasks.');
      if (task.kind === 'booking_phone') {
        const phone = normalizeTaskPhone(body.phone ?? booking.guestPhone);
        if (!phone) throw new HttpError(400, 'Enter a valid customer phone number starting with + and the country code.');
        await Booking.update({ guestPhone: phone }, { where: { id: booking.id }, transaction });
      } else {
        if (!normalizeTaskPhone(booking.guestPhone)) throw new HttpError(409, 'Save the customer phone number first.');
        const submittedItems = body.evidenceItems === undefined ? log.meta?.evidenceItems : body.evidenceItems;
        const storedItems = Array.isArray(log.meta?.evidenceItems) ? log.meta.evidenceItems : [];
        const hasScreenshot = Array.isArray(submittedItems) && submittedItems.some(item => item && typeof item === 'object'
          && item.type === 'image' && item.valid !== false && typeof item.storagePath === 'string' && item.storagePath.length > 0
          && typeof item.mimeType === 'string' && item.mimeType.startsWith('image/')
          && storedItems.some(stored => stored.id === item.id && stored.type === 'image' && stored.storagePath === item.storagePath && stored.mimeType === item.mimeType));
        if (!hasScreenshot) throw new HttpError(400, 'Upload a screenshot of the message sent to the customer before completing this task.');
      }
    }
  }
  if (status === 'waived' && !reason) throw new HttpError(400, 'Record the reason for waiving this task.');
  const sourceStatus = status === 'missed' ? 'pending' : status;
  const nextMeta = { ...task.meta, ...(status === 'waived' ? { manualWaiver: true, waiverReason: 'not_applicable', waiverNote: reason }
    : status === 'pending' ? { manualWaiver: false, reopenedReason: reason } : { completionNote: reason }) };
  await sequelize.query("UPDATE task_automation_items SET status=:status,meta=CAST(:meta AS jsonb),completed_at=CASE WHEN :status = 'completed' THEN NOW() ELSE NULL END,completed_by=CASE WHEN :status = 'completed' THEN :actor ELSE NULL END,updated_at=NOW() WHERE id=:id",
    { replacements: { id: task.id, status: sourceStatus, meta: JSON.stringify(nextMeta), actor: req.authContext!.id }, transaction });
  await AuditLog.create({ actorId: req.authContext!.id, action: 'task-automation.planner-status', entity: 'task_automation_item', entityId: String(task.id),
    metaJson: { previousStatus: task.status, status: sourceStatus, taskLogId: log.id, taskDate: task.task_date, reason } }, { transaction });
}

export function assertAutomationTaskNotMoved(log: Pick<AssistantManagerTaskLog,'meta'>): void {
  if (log.meta.automationItemId) throw new HttpError(409, 'This task follows its automation rule and published shift. Change its rule or schedule, or waive it with a reason.');
}

/** Use the current booking product, even while the worker is catching up. */
export async function automationLogVisibility(req: AuthenticatedRequest) {
  const allowed = await getAllowedProductTypeIds(req);
  const ids = (allowed ?? []).filter(id => Number.isSafeInteger(id) && id > 0);
  const scope = allowed === null ? '' : ` AND p."productTypeId" IN (${ids.length ? ids.join(',') : '-1'})`;
  return literal(`(NOT (meta ? 'automationItemId') OR (COALESCE(meta->>'automationDetached','false') <> 'true'
    AND EXISTS(SELECT 1 FROM task_automation_items i LEFT JOIN bookings b ON b.id=i.booking_id
      LEFT JOIN products p ON p.id=CASE WHEN i.booking_id IS NOT NULL THEN b.product_id ELSE i.product_id END
      WHERE i.task_log_id="AssistantManagerTaskLog".id${scope})))`);
}

export async function assertAutomationLogAccess(meta: Record<string, unknown>, req: AuthenticatedRequest): Promise<void> {
  if (!meta.automationItemId) return;
  const [task] = await sequelize.query<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id',
    { type: QueryTypes.SELECT, replacements: { id: String(meta.automationItemId) } });
  if (!task || !task.owner_id || (!isManager(req) && task.owner_id !== req.authContext?.id)) throw new HttpError(403, 'The task is no longer assigned to you.');
  if (task.booking_id) {
    const booking = await Booking.findByPk(task.booking_id);
    if (booking?.productId) await requireProductAccess(req, booking.productId);
    else if (await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'Outside your product scope.');
  } else if (await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'Outside your product scope.');
}

export async function countUnassignedAutomationTasks(req: AuthenticatedRequest, from: string, to: string): Promise<number> {
  const allowed = await getAllowedProductTypeIds(req);
  const [row] = await sequelize.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM task_automation_items i
    LEFT JOIN bookings b ON b.id=i.booking_id LEFT JOIN products p ON p.id=CASE WHEN i.booking_id IS NOT NULL THEN b.product_id ELSE i.product_id END
    WHERE i.owner_id IS NULL AND i.status='pending' AND i.task_date BETWEEN :from AND :to
    ${allowed === null ? '' : 'AND p."productTypeId" IN (:types)'}`,
  { type: QueryTypes.SELECT, replacements: { from, to, types: allowed?.length ? allowed : [-1] } });
  return Number(row?.count ?? 0);
}
