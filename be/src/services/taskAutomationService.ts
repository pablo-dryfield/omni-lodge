import { createHash } from 'node:crypto';
import { QueryTypes, type Transaction } from 'sequelize';
import dayjs from 'dayjs';
import sequelize from '../config/database.js';
import Booking from '../models/Booking.js';
import User from '../models/User.js';
import StaffProfile from '../models/StaffProfile.js';
import AssistantManagerTaskTemplate from '../models/AssistantManagerTaskTemplate.js';
import ShiftAssignment from '../models/ShiftAssignment.js';
import ShiftInstance from '../models/ShiftInstance.js';
import ScheduleWeek from '../models/ScheduleWeek.js';
import ShiftRole from '../models/ShiftRole.js';
import AuditLog from '../models/AuditLog.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { parseTaskAutomationRules, TASK_AUTOMATION_RULES_KEY, type TaskAutomationRule } from '../config/taskAutomationConfig.js';
import { bookingTaskDecision, selectTaskOwner, staffApprovalTaskKey, staffApprovalTaskTitle, supportsStationaryTemplate, taskSubjectKey, type TaskOwnerCandidate } from './taskAutomationPolicy.js';
import { DID_NOT_OPERATE_NOTE } from '../constants/nightReports.js';
import logger from '../utils/logger.js';
import { canAutoCompletePhoneTask, syncAutomationTaskLog } from './taskAutomationLogService.js';
import { automationTaskDate, manuallyAssignedTaskUser } from './taskAutomationReassignmentPolicy.js';

export type AutomationTask = {
  id: string; rule_id: string; kind: string; subject_key: string; booking_id: string | null;
  subject_user_id: number | null; template_id: number | null; title: string; task_date: string; product_id: number | null;
  status: 'pending' | 'completed' | 'waived'; owner_id: number | null;
  shift_assignment_id: number | null; task_log_id?: number | null; completed_at?: Date | string | null; meta: Record<string, unknown>; updated_at: Date | string;
};
type QueueEntry = { kind: string; entity_id: string; revision: string };
const select = <T extends object>(sql: string, replacements: Record<string, unknown> = {}, transaction?: Transaction) =>
  sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements, transaction });

export async function getTaskAutomationRules(): Promise<TaskAutomationRule[]> {
  await refreshConfigCacheKeys([TASK_AUTOMATION_RULES_KEY, 'SCHED_TZ']);
  const configured = getConfigValue(TASK_AUTOMATION_RULES_KEY);
  return configured == null ? [] : parseTaskAutomationRules(configured);
}

export async function getTaskOwnerCandidates(taskDate: string, transaction?: Transaction): Promise<TaskOwnerCandidate[]> {
  const rows = await ShiftAssignment.findAll({ include: [
    { model: User, as: 'assignee', attributes: ['id', 'status', 'approved'], required: true },
    { model: ShiftRole, as: 'shiftRole', attributes: ['slug'] },
    { model: ShiftInstance, as: 'shiftInstance', where: { date: taskDate }, required: true,
      include: [{ model: ScheduleWeek, as: 'scheduleWeek', attributes: ['state'] }] },
  ], transaction });
  return rows.map(a => ({ id: a.id, userId: a.userId, date: a.shiftInstance!.date,
    published: a.shiftInstance!.scheduleWeek?.state === 'published',
    templateId: a.shiftInstance!.shiftTemplateId, roleSlug: (a.shiftRole?.slug ?? a.roleInShift).trim().toLowerCase().replace(/[\s_]+/g, '-'),
    active: a.assignee?.status === true && a.assignee?.approved === true }));
}

async function saveTask(rule: TaskAutomationRule, subject: {
  key: string; bookingId?: number; userId?: number; templateId?: number; date: string | null; productId?: number | null;
  matches: boolean; waiver: string | null; hasPhone?: boolean; sourceMeta?: Record<string, unknown>;
  completionReceipt?: Record<string, unknown>;
}, transaction: Transaction): Promise<void> {
  let [task] = await select<AutomationTask>('SELECT * FROM task_automation_items WHERE rule_id=:rule AND subject_key=:key FOR UPDATE',
    { rule: rule.id, key: subject.key }, transaction);
  if (!task && subject.matches && subject.date) {
    await sequelize.query('INSERT INTO task_automation_items(rule_id,kind,subject_key,booking_id,subject_user_id,template_id,title,task_date,product_id) VALUES(:rule,:kind,:key,:booking,:user,:template,:title,:date,:product) ON CONFLICT(rule_id,subject_key) DO NOTHING',
      { replacements: { rule: rule.id, kind: rule.kind, key: subject.key, booking: subject.bookingId ?? null,
        user: subject.userId ?? null, template: subject.templateId ?? null, title: rule.name, date: subject.date, product: subject.productId ?? null }, transaction });
    [task] = await select<AutomationTask>('SELECT * FROM task_automation_items WHERE rule_id=:rule AND subject_key=:key FOR UPDATE',
      { rule: rule.id, key: subject.key }, transaction);
  }
  if (!task) return;
  if (task.status === 'completed' || task.meta.manualWaiver === true) {
    await syncAutomationTaskLog(task, rule, transaction);
    return;
  }
  const date = automationTaskDate(task.meta, subject.date, task.task_date);
  const candidates = await getTaskOwnerCandidates(date, transaction);
  const owner = selectTaskOwner(rule, date, candidates);
  // A manual assignment binds a shift, not a person; future swaps still follow it.
  const manual = task.meta.manualShift === true ? candidates.find(c => c.id === task.shift_assignment_id && c.active && c.published) : null;
  const explicitOwner = manuallyAssignedTaskUser(task.meta);
  const explicitUser = explicitOwner ? await User.findOne({ where: { id: explicitOwner, status: true, approved: true }, attributes: ['id'], transaction }) : null;
  const ownerId = explicitOwner ? explicitUser?.id ?? null : manual?.userId ?? owner.ownerId;
  const assignmentId = explicitOwner ? null : manual?.id ?? owner.assignmentId;
  const meta: Record<string, unknown> = { ...task.meta, ...(subject.sourceMeta ?? {}), instructions: rule.instructions, autoWaiver: subject.waiver,
    sourceTaskDate: subject.date, assignmentIssue: explicitOwner ? explicitUser ? null : 'The manually assigned person is inactive. Reassign this task.' : manual ? null : owner.issue,
    waitingForPhone: rule.kind === 'booking_review' && !subject.hasPhone };
  const phoneComplete = rule.kind === 'booking_phone' && subject.hasPhone && await canAutoCompletePhoneTask(rule, transaction);
  const status = subject.waiver ? 'waived' : phoneComplete || subject.completionReceipt ? 'completed' : 'pending';
  if (status === 'completed') meta.automaticCompletion = subject.completionReceipt ?? { type: 'saved_phone' };
  meta.dashboardAwaitingOwner = status === 'completed' && ownerId === null && !task.task_log_id;
  const changed = task.status !== status || task.task_date !== date || task.owner_id !== ownerId
    || task.shift_assignment_id !== assignmentId || task.title !== rule.name
    || task.product_id !== (subject.productId ?? null) || JSON.stringify(meta) !== JSON.stringify(task.meta);
  if (!changed) { await syncAutomationTaskLog(task, rule, transaction); return; }
  await sequelize.query('UPDATE task_automation_items SET title=:title,task_date=:date,product_id=:product,status=:status,owner_id=:owner,shift_assignment_id=:assignment,meta=CAST(:meta AS jsonb),completed_at=CASE WHEN :status = \'completed\' THEN NOW() ELSE NULL END,updated_at=NOW() WHERE id=:id',
    { replacements: { id: task.id, title: rule.name, date, product: subject.productId ?? null, status,
      owner: ownerId, assignment: assignmentId, meta: JSON.stringify(meta) }, transaction });
  await syncAutomationTaskLog({ ...task, title: rule.name, task_date: date, product_id: subject.productId ?? null,
    status, owner_id: ownerId, shift_assignment_id: assignmentId, meta }, rule, transaction);
  await AuditLog.create({ actorId: null, action: 'task-automation.synchronized', entity: 'task_automation_item', entityId: String(task.id),
    metaJson: { previousStatus: task.status, status, previousOwnerId: task.owner_id, ownerId,
      previousDate: task.task_date, taskDate: date, automaticReason: subject.waiver } }, { transaction });
}

async function syncBooking(id: number, rules: TaskAutomationRule[], transaction: Transaction): Promise<void> {
  const booking = await Booking.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
  const mergedSource = booking ? (await select<{ primary_booking_id: string }>('SELECT primary_booking_id FROM booking_merges WHERE source_booking_id=:id', { id }, transaction)).length > 0 : false;
  const notOperating = booking?.productId && booking.experienceDate
    ? (await select<{ id: number }>("SELECT n.id FROM night_reports n JOIN counters c ON c.id=n.counter_id WHERE n.activity_date=:date AND c.product_id=:product AND lower(trim(COALESCE(n.notes,'')))=lower(:note) LIMIT 1",
      { date: booking.experienceDate, product: booking.productId, note: DID_NOT_OPERATE_NOTE }, transaction)).length > 0 : false;
  const linkedWaivers = await select<{ kind: string; meta: Record<string, unknown> }>("SELECT kind,meta FROM task_automation_items WHERE booking_id=:id AND status='waived' AND meta->>'manualWaiver'='true'",
    { id }, transaction);
  for (const rule of rules.filter(r => r.kind !== 'staff_approval')) {
    const decision = bookingTaskDecision(rule, mergedSource ? null : booking);
    const contactWaiver = rule.kind === 'booking_review'
      ? linkedWaivers.some(t => t.meta.waiverReason === 'customer_opt_out') ? 'customer_opt_out'
        : !decision.hasPhone && linkedWaivers.some(t => t.kind === 'booking_phone' && t.meta.waiverReason === 'contact_unavailable') ? 'contact_unavailable' : null
      : null;
    const subjectLabel = booking ? [booking.guestFirstName, booking.guestLastName, booking.platformBookingId].filter(Boolean).join(' ') : '';
    const [receipt] = rule.kind === 'booking_review' && booking ? await select<Record<string, unknown>>(`SELECT d.id delivery_id,d.rule_id message_rule_id,r.provider_message_id,r.conversation_id,r.status delivery_status
      FROM message_automation_deliveries d JOIN message_center_recipients r ON r.campaign_id=d.campaign_id
      WHERE d.booking_id=:id AND d.task_planner_rule_id=:rule AND r.status IN ('delivered','read') AND r.provider_message_id IS NOT NULL
      AND d.anchor_value=:anchor ORDER BY r.updated_at DESC LIMIT 1`, { id, rule: rule.id, anchor: booking.experienceStartAt ?? null }, transaction) : [];
    await saveTask(subjectLabel ? { ...rule, name: (rule.name + ' - ' + subjectLabel).slice(0,700) } : rule, { key: taskSubjectKey('booking', id), bookingId: booking ? id : undefined,
      date: decision.taskDate, matches: decision.matches, waiver: decision.waiver ?? (notOperating ? 'activity_did_not_operate' : contactWaiver),
      hasPhone: decision.hasPhone, productId: booking?.productId, sourceMeta: { guestPhone: booking?.guestPhone ?? null },
      completionReceipt: receipt ? { type: 'whatsapp_delivery', ...receipt } : undefined }, transaction);
  }
}
async function syncStaff(id: number, rules: TaskAutomationRule[], transaction: Transaction): Promise<void> {
  const user = await User.findByPk(id, { transaction });
  const profile = await StaffProfile.findByPk(id, { transaction });
  const arrival = user?.arrivalDate ? dayjs(user.arrivalDate).format('YYYY-MM-DD') : null;
  type Approval = { id: string; approved_at: Date; staff_type: string | null; arrival_date: string | null; source: string };
  const approvals = await select<Approval>('SELECT * FROM task_automation_approvals WHERE user_id=:id ORDER BY approved_at,id', { id }, transaction);
  const old = await select<AutomationTask>('SELECT * FROM task_automation_items WHERE subject_key LIKE :key AND status <> \'completed\'',
    { key: 'staff:' + id + ':%' }, transaction);
  for (const approval of approvals) {
    if (!approval.staff_type && profile?.staffType) {
      approval.staff_type = profile.staffType;
      await sequelize.query('UPDATE task_automation_approvals SET staff_type=:type WHERE id=:id AND staff_type IS NULL',
        { replacements: { id: approval.id, type: profile.staffType }, transaction });
    }
  }
  for (const rule of rules.filter(r => r.kind === 'staff_approval')) {
    const activeKeys = new Set<string>();
    for (const approval of approvals) {
      const approvalDate = new Intl.DateTimeFormat('en-CA', { timeZone: String(getConfigValue('SCHED_TZ') ?? 'Europe/Warsaw'), year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(approval.approved_at));
      const anchor = rule.dateAnchor === 'approval' ? approvalDate : arrival ?? approval.arrival_date;
      if (!anchor || !rule.startDate || approvalDate < rule.startDate || !rule.staffTypes.includes(approval.staff_type ?? '')) continue;
      for (const target of rule.taskTemplates ?? []) {
        const template = await AssistantManagerTaskTemplate.findByPk(target.templateId, { transaction });
        if (!template?.isActive || !supportsStationaryTemplate(template.scheduleConfig)) continue;
        const key = staffApprovalTaskKey(id, approval.id, target.templateId);
        activeKeys.add(key);
        const currentApproval = approvals[approvals.length - 1].id === approval.id;
        const waiver = !user?.approved || !user.status || !profile?.active ? 'staff_approval_revoked_or_inactive'
          : !currentApproval ? 'superseded_approval' : null;
        const name = user ? [user.firstName,user.lastName].filter(Boolean).join(' ') : 'Former staff member';
        await saveTask({ ...rule, name: staffApprovalTaskTitle(name, target.titleSuffix, template.name), instructions: template.description || rule.instructions },
          { key, userId: user ? id : undefined, templateId: target.templateId,
            date: dayjs(anchor).add(rule.offsetDays, 'day').format('YYYY-MM-DD'), matches: true, waiver,
            sourceMeta: { approvalEventId: approval.id, approvalSource: approval.source, sourceTemplateId: target.templateId } }, transaction);
      }
    }
    for (const task of old.filter(t => t.rule_id === rule.id && !activeKeys.has(t.subject_key))) {
      await saveTask(rule, { key: task.subject_key, userId: user ? id : undefined,
        date: task.task_date, matches: false, waiver: 'approval_or_template_no_longer_matches' }, transaction);
    }
  }
}

export const TASK_OWNER_SYNC_SQL = `SELECT * FROM task_automation_items WHERE status='pending'
  OR (status='waived' AND EXISTS (SELECT 1 FROM shift_assignments a
    WHERE a.id=task_automation_items.shift_assignment_id AND a.user_id IS DISTINCT FROM task_automation_items.owner_id)
    AND NOT EXISTS (SELECT 1 FROM am_task_logs l WHERE l.id=task_automation_items.task_log_id AND l.status='completed'))
  OR (status='completed' AND meta->>'dashboardAwaitingOwner'='true') ORDER BY id FOR UPDATE`;

export async function synchronizeTaskOwners(transaction?: Transaction): Promise<void> {
  if (!transaction) return sequelize.transaction(t => synchronizeTaskOwners(t));
  const rules = await getTaskAutomationRules();
  const tasks = await select<AutomationTask>(TASK_OWNER_SYNC_SQL, {}, transaction);
  const candidatesByDate = new Map<string, TaskOwnerCandidate[]>();
  for (const task of tasks) {
    const rule = rules.find(r => r.id === task.rule_id && r.enabled);
    if (!rule) continue;
    if (!candidatesByDate.has(task.task_date)) candidatesByDate.set(task.task_date, await getTaskOwnerCandidates(task.task_date, transaction));
    const candidates = candidatesByDate.get(task.task_date)!;
    const manual = task.meta.manualShift === true ? candidates.find(c => c.id === task.shift_assignment_id && c.published && c.active) : null;
    const owner = selectTaskOwner(rule, task.task_date, candidates);
    const explicitOwner = manuallyAssignedTaskUser(task.meta);
    const explicitUser = explicitOwner ? await User.findOne({ where: { id: explicitOwner, status: true, approved: true }, attributes: ['id'], transaction }) : null;
    const ownerId = explicitOwner ? explicitUser?.id ?? null : manual?.userId ?? owner.ownerId, assignmentId = explicitOwner ? null : manual?.id ?? owner.assignmentId;
    const meta = { ...task.meta, assignmentIssue: explicitOwner ? explicitUser ? null : 'The manually assigned person is inactive. Reassign this task.' : manual ? null : owner.issue,
      dashboardAwaitingOwner: task.meta.dashboardAwaitingOwner === true && ownerId === null };
    if (task.owner_id === ownerId && task.shift_assignment_id === assignmentId && JSON.stringify(task.meta) === JSON.stringify(meta)) {
      await syncAutomationTaskLog(task, rule, transaction); continue;
    }
    await sequelize.query('UPDATE task_automation_items SET owner_id=:owner,shift_assignment_id=:assignment,meta=CAST(:meta AS jsonb),updated_at=NOW() WHERE id=:id',
      { replacements: { id: task.id, owner: ownerId, assignment: assignmentId, meta: JSON.stringify(meta) }, transaction });
    await syncAutomationTaskLog({ ...task, owner_id: ownerId, shift_assignment_id: assignmentId, meta }, rule, transaction);
    await AuditLog.create({ actorId: null, action: 'task-automation.owner-synchronized', entity: 'task_automation_item',
      entityId: String(task.id), metaJson: { fromUserId: task.owner_id, toUserId: ownerId, taskDate: task.task_date, shiftAssignmentId: assignmentId } }, { transaction });
  }
}

export async function processTaskAutomationQueue(): Promise<{ processed: number; failed: number }> {
  const rules = await getTaskAutomationRules(), enabled = rules.filter(r => r.enabled);
  await refreshConfigCacheKeys(['TASK_AUTOMATION_BATCH_SIZE']);
  const hash = createHash('sha256').update(JSON.stringify(rules)).digest('hex');
  // Configuration changes enqueue a bounded-by-start-date backfill, once per hash.
  await sequelize.transaction(async transaction => {
    const [state] = await select<{ rules_hash: string }>('SELECT rules_hash FROM task_automation_state WHERE id=1 FOR UPDATE', {}, transaction);
    if (state.rules_hash === hash) return;
    const first = enabled.map(r => r.startDate!).sort()[0];
    if (first) {
      await sequelize.query("INSERT INTO task_automation_queue(kind,entity_id) SELECT 'booking',id FROM bookings WHERE experience_date >= :first ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,attempts=0,error=NULL",
        { replacements: { first }, transaction });
      await sequelize.query("INSERT INTO task_automation_queue(kind,entity_id) SELECT DISTINCT 'staff',user_id FROM task_automation_approvals WHERE approved_at >= CAST(:first AS date) - INTERVAL '1 day' AND user_id IS NOT NULL ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,attempts=0,error=NULL",
        { replacements: { first }, transaction });
      await sequelize.query("INSERT INTO task_automation_queue(kind,entity_id) SELECT CASE WHEN booking_id IS NULL THEN 'staff' ELSE 'booking' END, COALESCE(booking_id,subject_user_id) FROM task_automation_items WHERE status<>'completed' AND COALESCE(booking_id,subject_user_id) IS NOT NULL GROUP BY 1,2 ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,attempts=0,error=NULL", { transaction });
    }
    await sequelize.query('UPDATE task_automation_state SET rules_hash=:hash WHERE id=1', { replacements: { hash }, transaction });
  });
  const limit = Math.min(200, Math.max(1, Number(getConfigValue('TASK_AUTOMATION_BATCH_SIZE')) || 50));
  // Delivery webhooks update Message Center, not the booking. Reconcile only confirmed
  // deliveries linked when the message was scheduled; never infer proof from a rule rename.
  await sequelize.query(`INSERT INTO task_automation_queue(kind,entity_id) SELECT DISTINCT 'booking',i.booking_id
    FROM task_automation_items i JOIN message_automation_deliveries d ON d.booking_id=i.booking_id AND d.task_planner_rule_id=i.rule_id
    JOIN bookings b ON b.id=i.booking_id AND d.anchor_value=b.experience_start_at
    JOIN message_center_recipients r ON r.campaign_id=d.campaign_id
    WHERE i.kind='booking_review' AND i.status='pending' AND r.status IN ('delivered','read') AND r.provider_message_id IS NOT NULL
    ON CONFLICT(kind,entity_id) DO NOTHING`);
  const queue = await select<QueueEntry>('SELECT kind,entity_id,revision FROM task_automation_queue WHERE attempts<5 ORDER BY updated_at,kind,entity_id LIMIT :limit', { limit });
  let processed = 0, failed = 0;
  const deadline = Date.now() + 45000;
  for (const entry of queue) {
    if (Date.now() > deadline) break;
    try {
      await sequelize.transaction(async transaction => {
        await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: 'task-automation:' + entry.kind + ':' + entry.entity_id }, transaction });
        if (enabled.length) {
          if (entry.kind === 'booking') await syncBooking(Number(entry.entity_id), enabled, transaction);
          else if (entry.kind === 'staff') await syncStaff(Number(entry.entity_id), enabled, transaction);
          else if (entry.kind === 'schedule') await synchronizeTaskOwners(transaction);
          else if (entry.kind === 'templates') await sequelize.query("INSERT INTO task_automation_queue(kind,entity_id) SELECT DISTINCT 'staff',user_id FROM task_automation_approvals WHERE user_id IS NOT NULL ON CONFLICT(kind,entity_id) DO UPDATE SET revision=task_automation_queue.revision+1,attempts=0,error=NULL", { transaction });
        }
      });
      // Acknowledge only after releasing source/task locks. Source writers enqueue
      // in their own transactions; a newer revision must survive this acknowledgement.
      // A crash between commit and acknowledgement is safe because work is idempotent.
      await sequelize.query('DELETE FROM task_automation_queue WHERE kind=:kind AND entity_id=:id AND revision=:revision',
        { replacements: { kind: entry.kind, id: entry.entity_id, revision: entry.revision } });
      processed++;
    } catch (error) {
      logger.error('[task-automation] Source synchronization failed', error);
      failed++;
      await sequelize.query('UPDATE task_automation_queue SET attempts=attempts+1,error=:error WHERE kind=:kind AND entity_id=:id AND revision=:revision',
        { replacements: { kind: entry.kind, id: entry.entity_id, revision: entry.revision,
          error: 'Task synchronization failed. Retry or inspect the server diagnostics.' } });
    }
  }
  return { processed, failed };
}

export async function synchronizeBookingTasksNow(id: number, transaction: Transaction): Promise<void> {
  const rules = (await getTaskAutomationRules()).filter(r => r.enabled);
  await syncBooking(id, rules, transaction);
}
export async function synchronizeTasksForActivity(date: string, productId: number | null, transaction: Transaction): Promise<void> {
  if (!productId) return;
  const rules = (await getTaskAutomationRules()).filter(r => r.enabled && r.kind !== 'staff_approval');
  if (!rules.length) return;
  const bookings = await select<{ id: string }>('SELECT id FROM bookings WHERE experience_date=:date AND product_id=:product ORDER BY id',
    { date, product: productId }, transaction);
  for (const booking of bookings) await syncBooking(Number(booking.id), rules, transaction);
}
