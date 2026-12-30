import { QueryTypes } from 'sequelize';
import type { Response } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import sequelize from '../config/database.js';
import Booking from '../models/Booking.js';
import Product from '../models/Product.js';
import AssistantManagerTaskTemplate from '../models/AssistantManagerTaskTemplate.js';
import AssistantManagerTaskLog from '../models/AssistantManagerTaskLog.js';
import AuditLog from '../models/AuditLog.js';
import User from '../models/User.js';
import HttpError from '../errors/HttpError.js';
import logger from '../utils/logger.js';
import { syncAutomationTaskLog } from '../services/taskAutomationLogService.js';
import { getAllowedProductTypeIds, requireProductAccess } from '../services/productScopeService.js';
import { supportsStationaryTemplate } from '../services/taskAutomationPolicy.js';
import { selectTaskOwner } from '../services/taskAutomationPolicy.js';
import { automationTaskDate, validTaskDate } from '../services/taskAutomationReassignmentPolicy.js';
import { getTaskAutomationRules, getTaskOwnerCandidates, processTaskAutomationQueue, synchronizeBookingTasksNow,
  type AutomationTask } from '../services/taskAutomationService.js';
import { updateConfigValue } from '../services/configService.js';
import { parseTaskAutomationRules, TASK_AUTOMATION_RULES_KEY, type TaskAutomationRule } from '../config/taskAutomationConfig.js';
import {getVerifiedMcpWriteContext} from '../services/mcp/delegation.js';
import {beginMcpBusinessMutation,recordMcpBusinessReceipt} from '../services/mcp/businessReceipts.js';
import {readStaffTaskReassignmentReview,reviewStaffTaskReassignment} from '../services/staffTaskReassignmentReviewService.js';

const roleKey = (req: AuthenticatedRequest) => (req.authContext?.roleSlug ?? '').trim().toLowerCase().replace(/[\s_-]+/g, '');
const manager = (req: AuthenticatedRequest) => ['admin', 'administrator', 'owner', 'manager', 'mgr'].includes(roleKey(req));
const fail = (res: Response, error: unknown) => {
  if (!(error instanceof HttpError)) logger.error('[task-automation] Request failed', error);
  res.status(error instanceof HttpError ? error.status : 500).json([{ message: error instanceof HttpError ? error.message : 'Task automation is unavailable. Please retry.' }]);
};
const select = <T extends object>(sql: string, replacements: Record<string, unknown> = {}) =>
  sequelize.query<T>(sql, { type: QueryTypes.SELECT, replacements });
const idOf = (req: AuthenticatedRequest) => {
  const id = Number(req.params.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Invalid task ID.');
  return id;
};
async function assertTaskScope(req: AuthenticatedRequest, task: AutomationTask) {
  if (task.product_id !== null) await requireProductAccess(req, task.product_id);
  else if (await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'This task is outside your product scope.');
  if (!manager(req) && task.owner_id !== req.authContext?.id) throw new HttpError(403, 'Only the assigned person or a manager can change this task.');
}

export async function listAutomationTasks(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const from = String(req.query.from ?? ''), to = String(req.query.to ?? '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)
      || !Number.isFinite(Date.parse(from)) || !Number.isFinite(Date.parse(to))
      || Date.parse(to) < Date.parse(from) || Date.parse(to) - Date.parse(from) > 93 * 86400000)
      throw new HttpError(400, 'Choose a valid date range of at most 94 days.');
    const allowed = await getAllowedProductTypeIds(req);
    const canConfigure = allowed === null && ['admin','administrator','owner'].includes(roleKey(req));
    const productScope = allowed === null ? '' : ' AND p."productTypeId" IN (:types)';
    const ownerScope = manager(req) ? '' : ' AND (t.owner_id=:actor OR t.owner_id IS NULL)';
    const page = Math.max(0, Math.min(100000, Math.floor(Number(req.query.page) || 0)));
    // A booking can move products before the background task refresh catches up.
    // Scope reads against the current source, not a stale task product snapshot.
    const fromClause = ' FROM task_automation_items t LEFT JOIN bookings b ON b.id=t.booking_id LEFT JOIN products p ON p.id=CASE WHEN t.booking_id IS NOT NULL THEN b.product_id ELSE t.product_id END';
    const where = ' WHERE t.task_date BETWEEN :from AND :to'
      + (allowed !== null && allowed.length === 0 ? ' AND FALSE' : productScope) + ownerScope;
    const replacements = { from, to, actor: req.authContext!.id, types: allowed?.length ? allowed : [-1], limit: 50, offset: page * 50 };
    const [tasks, counts, rules, diagnostics, products, taskTemplates] = await Promise.all([
      select<AutomationTask>('SELECT t.*,b.platform,b.platform_booking_id,b.guest_first_name,b.guest_last_name,b.guest_phone,b.experience_date,b.attendance_status,b.attended_total,u."firstName" AS staff_first_name,u."lastName" AS staff_last_name,owner."firstName" AS owner_first_name,owner."lastName" AS owner_last_name'
        + fromClause + ' LEFT JOIN users u ON u.id=t.subject_user_id LEFT JOIN users owner ON owner.id=t.owner_id' + where
        + ' ORDER BY t.task_date,t.id LIMIT :limit OFFSET :offset', replacements),
      select<{ status: string; count: string; unassigned: string }>('SELECT t.status,COUNT(*)::text AS count,COUNT(*) FILTER(WHERE t.owner_id IS NULL AND t.status=\'pending\')::text AS unassigned' + fromClause + where + ' GROUP BY t.status', replacements),
      getTaskAutomationRules(),
      manager(req) && allowed === null ? select<{ kind: string; entity_id: string; attempts: number; error: string | null }>('SELECT kind,entity_id,attempts,error FROM task_automation_queue WHERE error IS NOT NULL ORDER BY updated_at LIMIT 50') : Promise.resolve([]),
      Product.findAll({ attributes: ['id','name'], ...(allowed === null ? {} : { where: { productTypeId: allowed } }), order: [['name','ASC']] }),
      canConfigure ? AssistantManagerTaskTemplate.findAll({ where: { isActive: true }, attributes: ['id','name','scheduleConfig'], order: [['name','ASC']] }) : Promise.resolve([]),
    ]);
    res.json({ tasks: tasks.map(t => ({ ...t, canEdit: manager(req) || t.owner_id === req.authContext?.id })), counts,
      rules: rules.map(r => ({ id: r.id, enabled: r.enabled })), configuration: canConfigure ? rules : null, diagnostics,
      products: products.map(p => ({ value: String(p.id), label: p.name })), page, pageSize: 50,
      taskTemplates: taskTemplates.map(t => ({ value: String(t.id), label: t.name + (supportsStationaryTemplate(t.scheduleConfig) ? '' : ' (specialized workflow)'), disabled: !supportsStationaryTemplate(t.scheduleConfig) })),
      canManage: manager(req), canSynchronize: manager(req) && allowed === null,
      canConfigure });
  } catch (error) { fail(res, error); }
}

export async function updateAutomationTask(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const id = idOf(req), body = req.body ?? {}, actor = req.authContext!.id;
    const [initial] = await select<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id', { id });
    if (!initial) throw new HttpError(404, 'Task not found.');
    await assertTaskScope(req, initial);
    const mcpContext=getVerifiedMcpWriteContext(req,'tasks.reassign_staff_followup');
    const outcome=await sequelize.transaction(async transaction => {
      let task:AutomationTask,rule:TaskAutomationRule|undefined;
      if(mcpContext){
        if(!manager(req)||body.action!=='reschedule'||body.ownerMode!=='person'||body.resetDate!==undefined
          ||Object.keys(body).some(key=>!['action','ownerMode','userId','taskDate','reason','expectedUpdatedAt','expectedReviewHash'].includes(key))
          ||typeof body.expectedReviewHash!=='string'||!/^[a-f0-9]{64}$/.test(body.expectedReviewHash)
          ||typeof body.reason!=='string'||body.reason.trim().length<5||body.reason.length>2000)
          throw new HttpError(400,'Use the exact reviewed staff-task reassignment.');
        await beginMcpBusinessMutation(mcpContext,transaction);
        const reviewed=await reviewStaffTaskReassignment({taskId:id,userId:body.userId,taskDate:body.taskDate},transaction,true);
        if(reviewed.review.sourceHash!==body.expectedReviewHash)throw new HttpError(409,'This staff task or its source changed. Prepare it again.');
        task=reviewed.task;rule=reviewed.rule;
      }else{
        if (initial.booking_id) {
          const source = await Booking.findByPk(initial.booking_id, { transaction, lock: transaction.LOCK.UPDATE });
          if (source?.productId != null) await requireProductAccess(req, source.productId);
          else if (await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'The booking is outside your current product scope.');
          if (body.action === 'complete') await synchronizeBookingTasksNow(Number(initial.booking_id), transaction);
        }
        const [existing] = await sequelize.query<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id FOR UPDATE', { type: QueryTypes.SELECT, replacements: { id }, transaction });
        if (!existing) throw new HttpError(404, 'Task not found.');
        task=existing;
      }
      await assertTaskScope(req, task);
      if (String(body.expectedUpdatedAt) !== new Date(task.updated_at).toISOString()) throw new HttpError(409, 'This task changed. Refresh before trying again.');
      if(!mcpContext){const rules=await getTaskAutomationRules();rule=rules.find(r=>r.id===task.rule_id&&r.enabled);}
      if (!rule) throw new HttpError(409, 'This automation rule is disabled. Enable it before changing its tasks.');
      let status = task.status, meta = { ...task.meta }, owner = task.owner_id, assignment = task.shift_assignment_id, taskDate = task.task_date;
      const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 2000) : '';
      if (body.action === 'reschedule') {
        if (!manager(req)) throw new HttpError(403, 'A manager must reassign or reschedule this task.');
        if (task.status !== 'pending') throw new HttpError(409, 'Reopen this task before changing its date or assignee.');
        if (!reason) throw new HttpError(400, 'Record a reason for changing this task.');
        if (!validTaskDate(body.taskDate) || !['schedule', 'person'].includes(body.ownerMode)) throw new HttpError(400, 'Choose a valid date and assignment.');
        if (body.resetDate === true) delete meta.managerTaskDate;
        else if (body.taskDate !== task.task_date) meta.managerTaskDate = body.taskDate;
        taskDate = automationTaskDate(meta, typeof meta.sourceTaskDate === 'string' ? meta.sourceTaskDate : body.taskDate, body.taskDate);
        if (body.ownerMode === 'person') {
          if (typeof body.userId !== 'number' || !Number.isSafeInteger(body.userId) || body.userId <= 0) throw new HttpError(400, 'Choose an active person.');
          const user = await User.findOne({ where: { id: body.userId, status: true, approved: true }, attributes: ['id'], transaction });
          if (!user) throw new HttpError(400, 'Choose an active, approved person.');
          owner = user.id; assignment = null; meta.managerOwnerId = user.id; meta.assignmentIssue = null;
        } else {
          delete meta.managerOwnerId; delete meta.manualShift;
          const selected = selectTaskOwner(rule, taskDate, await getTaskOwnerCandidates(taskDate, transaction));
          owner = selected.ownerId; assignment = selected.assignmentId; meta.assignmentIssue = selected.issue;
        }
        meta.managerScheduleChangedBy = actor; meta.managerScheduleChangedAt = new Date().toISOString();
        meta.managerScheduleReason = reason;
      } else if (body.action === 'assign') {
        if (!manager(req)) throw new HttpError(403, 'A manager must assign the responsible shift.');
        if (task.status !== 'pending') throw new HttpError(409, 'Only pending tasks can be reassigned. Reopen this task first.');
        const candidate = (await getTaskOwnerCandidates(task.task_date, transaction)).find(c => c.id === Number(body.shiftAssignmentId) && c.active && c.published);
        if (!candidate) throw new HttpError(400, 'Select an active published shift on the task date.');
        owner = candidate.userId; assignment = candidate.id; meta = { ...meta, manualShift: true, assignmentIssue: null };
        delete meta.managerOwnerId;
      } else if (body.action === 'waive') {
        if (task.status !== 'pending') throw new HttpError(409, 'Only pending tasks can be waived.');
        if (!['customer_opt_out','contact_unavailable','duplicate','not_applicable'].includes(body.waiverReason) || !reason)
          throw new HttpError(400, 'Choose a waiver reason and explain it.');
        status = 'waived'; meta = { ...meta, manualWaiver: true, waiverReason: body.waiverReason, waiverNote: reason, waivedBy: actor, waivedAt: new Date().toISOString() };
      } else if (body.action === 'reopen') {
        if (!manager(req) || !reason) throw new HttpError(400, 'A manager and a recorded reason are required to reopen a task.');
        if (task.meta.autoWaiver && task.meta.manualWaiver !== true) throw new HttpError(409, 'This waiver comes from the booking or a linked task. Correct that source first.');
        status = 'pending'; meta = { ...meta, manualWaiver: false, reopenedReason: reason };
      } else if (body.action === 'complete') {
        throw new HttpError(409, 'Open this task in the dashboard to complete its evidence and booking checks. Publish the responsible schedule and synchronize first if no dashboard task is available.');
      } else throw new HttpError(400, 'Unknown task action.');
      await sequelize.query('UPDATE task_automation_items SET status=:status,task_date=:taskDate,meta=CAST(:meta AS jsonb),owner_id=:owner,shift_assignment_id=:assignment,completed_at=CASE WHEN :status = \'completed\' THEN NOW() ELSE NULL END,completed_by=CASE WHEN :status = \'completed\' THEN :actor ELSE NULL END,updated_at=NOW() WHERE id=:id',
        { replacements: { id, status, taskDate, meta: JSON.stringify(meta), owner, assignment, actor }, transaction });
      const nextTask={ ...task, status, task_date: taskDate, meta, owner_id: owner, shift_assignment_id: assignment };
      await syncAutomationTaskLog(nextTask, rule, transaction);
      await AuditLog.create({ actorId: actor, action: 'task-automation.' + body.action, entity: 'task_automation_item', entityId: String(id),
        metaJson: { previousStatus: task.status, status, previousOwnerId: task.owner_id, ownerId: owner, previousDate: task.task_date, taskDate, reason } }, { transaction });
      if (task.booking_id) await synchronizeBookingTasksNow(Number(task.booking_id), transaction);
      const dashboard=mcpContext&&nextTask.task_log_id?await AssistantManagerTaskLog.findByPk(nextTask.task_log_id,{attributes:['id','status','userId','taskDate'],transaction}):null;
      if(mcpContext&&!dashboard)throw new HttpError(409,'The reassigned dashboard task could not be verified.');
      const result=mcpContext?{success:true,task:{id:String(id),taskDate,ownerId:owner,ownerMode:'person',status,taskLogId:nextTask.task_log_id??null,dashboard:dashboard?.get({plain:true})}}:{success:true};
      if(mcpContext)await recordMcpBusinessReceipt(mcpContext,{status:200,data:result},transaction);
      return result;
    });
    res.json(outcome);
  } catch (error) { fail(res, error); }
}

export async function getStaffTaskReassignmentReview(req:AuthenticatedRequest,res:Response):Promise<void>{
  try{
    if(!manager(req))throw new HttpError(403,'A manager must review a staff-task reassignment.');
    if(Object.keys(req.query).some(key=>!['userId','taskDate'].includes(key))||typeof req.query.userId!=='string'
      ||!/^[1-9]\d*$/.test(req.query.userId)||typeof req.query.taskDate!=='string')throw new HttpError(400,'Choose an existing person and task date.');
    const id=idOf(req),[task]=await select<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id',{id});
    if(!task)throw new HttpError(404,'Task not found.');await assertTaskScope(req,task);
    res.setHeader('Cache-Control','private, no-store');
    res.json(await readStaffTaskReassignmentReview({taskId:id,userId:Number(req.query.userId),taskDate:req.query.taskDate}));
  }catch(error){fail(res,error);}
}

export async function getAutomationTaskReassignment(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    if (!manager(req)) throw new HttpError(403, 'A manager must reassign or reschedule tasks.');
    const [task] = await select<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id', { id: idOf(req) });
    if (!task) throw new HttpError(404, 'Task not found.');
    await assertTaskScope(req, task);
    if (task.booking_id) {
      const booking = await Booking.findByPk(task.booking_id, { attributes: ['id', 'productId'] });
      if (booking?.productId) await requireProductAccess(req, booking.productId);
      else if (await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'Outside your product scope.');
    }
    const users = await User.findAll({ where: { status: true, approved: true }, attributes: ['id', 'firstName', 'lastName'], order: [['firstName', 'ASC'], ['lastName', 'ASC']] });
    res.json({ taskDate: task.task_date, userId: task.owner_id, expectedUpdatedAt: new Date(task.updated_at).toISOString(),
      manualDate: validTaskDate(task.meta.managerTaskDate), sourceDate: task.meta.sourceTaskDate ?? null,
      ownerMode: typeof task.meta.managerOwnerId === 'number' ? 'person' : 'schedule',
      users: users.map(user => ({ value: String(user.id), label: `${user.firstName} ${user.lastName}`.trim() })) });
  } catch (error) { fail(res, error); }
}

export async function refreshAutomationTasks(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    if (!manager(req) || await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'A company-wide manager must run synchronization.');
    if (req.body?.retryFailures === true) await sequelize.transaction(async transaction => {
      await sequelize.query('UPDATE task_automation_queue SET attempts=0,error=NULL WHERE attempts>0', { transaction });
      await AuditLog.create({ actorId: req.authContext!.id, action: 'task-automation.retry-requested',
        entity: 'task_automation_queue', entityId: 'failed', metaJson: { reason: 'Retry requested in Task Planner' } }, { transaction });
    });
    res.json(await processTaskAutomationQueue());
  } catch (error) { fail(res, error); }
}
export async function saveAutomationRules(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    if (!['admin','administrator','owner'].includes(roleKey(req)) || await getAllowedProductTypeIds(req) !== null)
      throw new HttpError(403, 'Only company-wide administrators and owners can configure automation.');
    let rules;
    try { rules = parseTaskAutomationRules(req.body.rules); }
    catch (error) { throw new HttpError(400, error instanceof Error ? error.message : 'Invalid automation rules.'); }
    for (const rule of rules) {
      const [existing] = await select<{ kind: string }>('SELECT kind FROM task_automation_items WHERE rule_id=:id LIMIT 1', { id: rule.id });
      if (existing && existing.kind !== rule.kind) throw new HttpError(409, 'An existing rule cannot change trigger type. Create a new rule instead.');
      for (const target of rule.enabled ? [...(rule.taskTemplates ?? []), ...(rule.taskTemplateId ? [{ templateId: rule.taskTemplateId }] : [])] : []) {
        const template = await AssistantManagerTaskTemplate.findByPk(target.templateId);
        if (!template || !template.isActive) throw new HttpError(400, 'Select active task templates.');
        if (!supportsStationaryTemplate(template.scheduleConfig)) throw new HttpError(400, 'This template uses a specialized workflow. Select a standard task template for automation.');
      }
    }
    await updateConfigValue({ key: TASK_AUTOMATION_RULES_KEY, value: rules, actorId: req.authContext!.id, reason: req.body.reason ?? 'Task Planner automation configuration' });
    res.json({ rules });
  } catch (error) { fail(res, error); }
}
