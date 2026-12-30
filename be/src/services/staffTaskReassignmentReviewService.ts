import {QueryTypes,Transaction} from 'sequelize';
import sequelize from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import User from '../models/User.js';
import StaffProfile from '../models/StaffProfile.js';
import AssistantManagerTaskTemplate from '../models/AssistantManagerTaskTemplate.js';
import AssistantManagerTaskLog from '../models/AssistantManagerTaskLog.js';
import {parseTaskAutomationRules,TASK_AUTOMATION_RULES_KEY,type TaskAutomationRule} from '../config/taskAutomationConfig.js';
import {supportsStationaryTemplate} from './taskAutomationPolicy.js';
import {validTaskDate,automationTaskDate} from './taskAutomationReassignmentPolicy.js';
import {resultDigest} from './mcp/canonicalJson.js';
import {readConfigValueSnapshot} from './configService.js';
import type {AutomationTask} from './taskAutomationService.js';

export type StaffTaskReassignmentTarget={taskId:number;userId:number;taskDate:string};
type Approval={id:string;user_id:number;approved_at:Date|string;arrival_date:string|null;staff_type:string|null;source:string};
export type StaffTaskReassignmentReview={sourceHash:string;expectedUpdatedAt:string;before:Record<string,unknown>;target:Record<string,unknown>};
const plain=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
const personName=(user:User)=>[user.firstName,user.lastName].filter(Boolean).join(' ');
const requireId=(value:number)=>{if(!Number.isSafeInteger(value)||value<1)throw new HttpError(400,'Choose an existing task and approved person.');};

/** Fixed staff-only source review. It neither synchronizes automation sources nor
 * creates a log. The same source digest is checked inside the business TX. */
export async function reviewStaffTaskReassignment(
  target:StaffTaskReassignmentTarget,transaction:Transaction,lockSources=false,
):Promise<{review:StaffTaskReassignmentReview;task:AutomationTask;rule:TaskAutomationRule}>{
  requireId(target.taskId);requireId(target.userId);
  if(!validTaskDate(target.taskDate)||target.taskDate.startsWith('0000-'))throw new HttpError(400,'Choose a valid task date.');
  const [initial]=await sequelize.query<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id',{replacements:{id:target.taskId},type:QueryTypes.SELECT,transaction});
  if(!initial)throw new HttpError(404,'Task not found.');
  if(initial.kind!=='staff_approval'||initial.booking_id!==null||!initial.subject_user_id)
    throw new HttpError(409,'This reviewed action supports incoming-staff follow-up tasks only.');

  // Shared parent locks fence metadata edits/deletion while allowing FK key-share
  // checks and independent task moves that read the same rule/person/template.
  const snapshots=new Map<string,Awaited<ReturnType<typeof readConfigValueSnapshot>>>();
  for(const key of [TASK_AUTOMATION_RULES_KEY,'SCHED_TZ'].sort())snapshots.set(key,await readConfigValueSnapshot(key,transaction,lockSources));
  const config=snapshots.get(TASK_AUTOMATION_RULES_KEY)!,timeZone=snapshots.get('SCHED_TZ')!;
  if(!config.source.stored||config.value==null)throw new HttpError(409,'Save the automation rules before preparing a reviewed staff-task change.');
  // A missing row cannot be protected by a row lock against a concurrent insert.
  // Normal configuration reads may still use defaults; this write needs a saved
  // timezone so its reviewed context remains fenced through business commit.
  if(!timeZone.source.stored)throw new HttpError(409,'Save the Task Planner timezone in Control Panel before reviewing this change.');
  try{if(typeof timeZone.value!=='string'||!timeZone.value.trim())throw new Error('Missing timezone');new Intl.DateTimeFormat('en',{timeZone:timeZone.value}).format(new Date());}
  catch{throw new HttpError(409,'Configure a valid Task Planner timezone before reviewing this change.');}
  const rules=parseTaskAutomationRules(config.value);
  const userIds=[...new Set([initial.subject_user_id,target.userId])].sort((a,b)=>a-b);
  const people=new Map<number,User>();
  for(const id of userIds){const user=await User.findByPk(id,{attributes:['id','firstName','lastName','status','approved','approvedAt','arrivalDate','userTypeId'],transaction,...(lockSources?{lock:transaction.LOCK.SHARE}:{})});if(user)people.set(id,user);}
  const subject=people.get(initial.subject_user_id),owner=people.get(target.userId);
  if(!subject?.status||!subject.approved)throw new HttpError(409,'The incoming staff member is no longer active and approved. Review the source task first.');
  if(!owner?.status||!owner.approved)throw new HttpError(409,'Choose an active approved person.');
  const profile=await StaffProfile.findByPk(subject.id,{transaction,...(lockSources?{lock:transaction.LOCK.SHARE}:{})});
  if(!profile?.active)throw new HttpError(409,'The incoming staff profile is inactive. Review the source task first.');
  const approvals=await sequelize.query<Approval>('SELECT * FROM task_automation_approvals WHERE user_id=:user ORDER BY approved_at,id'+(lockSources?' FOR SHARE':''),{replacements:{user:subject.id},type:QueryTypes.SELECT,transaction});
  const approval=approvals.at(-1);
  // Explicit templates avoid a new fallback choice appearing between approval
  // and execution. This does not change the normal UI's fallback behaviour.
  const templateId=initial.template_id;
  if(!templateId)throw new HttpError(409,'This reviewed action needs an explicit saved task template.');
  const template=await AssistantManagerTaskTemplate.findByPk(templateId,{transaction,...(lockSources?{lock:transaction.LOCK.SHARE}:{})});
  if(!template?.isActive||!supportsStationaryTemplate(template.scheduleConfig))throw new HttpError(409,'Choose an active standard task template.');
  const [task]=await sequelize.query<AutomationTask>('SELECT * FROM task_automation_items WHERE id=:id'+(lockSources?' FOR UPDATE':''),{replacements:{id:target.taskId},type:QueryTypes.SELECT,transaction});
  if(!task||task.subject_user_id!==initial.subject_user_id||task.template_id!==templateId||task.kind!=='staff_approval'||task.booking_id!==null)
    throw new HttpError(409,'This task source changed. Prepare it again.');
  if(task.status!=='pending'||task.meta.autoWaiver||task.meta.manualWaiver===true)throw new HttpError(409,'Only pending staff follow-up tasks can be reassigned. Reopen or resolve the source first.');
  const nextMeta={...task.meta};if(target.taskDate!==task.task_date)nextMeta.managerTaskDate=target.taskDate;
  if(automationTaskDate(nextMeta,typeof nextMeta.sourceTaskDate==='string'?nextMeta.sourceTaskDate:target.taskDate,target.taskDate)!==target.taskDate)
    throw new HttpError(409,'This task has inconsistent source/manual dates. Synchronize it before changing only its person.');
  const rule=rules.find(r=>r.id===task.rule_id&&r.enabled&&r.kind==='staff_approval');
  if(!rule||!rule.taskTemplates?.some(t=>t.templateId===templateId))throw new HttpError(409,'The enabled staff rule no longer includes this task template.');
  if(!approval||String(task.meta.approvalEventId)!==String(approval.id))throw new HttpError(409,'This task belongs to an older or missing staff approval. Synchronize its source first.');
  const timestamp=(value:Date|string)=>value instanceof Date?value.getTime():Date.parse(value);
  if(subject.approvedAt&&timestamp(subject.approvedAt)!==timestamp(approval.approved_at))throw new HttpError(409,'The current staff approval changed. Synchronize the source before reassignment.');
  const log=task.task_log_id?await AssistantManagerTaskLog.findByPk(task.task_log_id,{transaction,...(lockSources?{lock:transaction.LOCK.UPDATE}:{})}):null;
  if(task.task_log_id&&!log)throw new HttpError(409,'The linked dashboard task is missing. Resolve its history first.');
  if(log&&!['pending','missed'].includes(log.status))throw new HttpError(409,'The linked dashboard task must be pending or missed before reassignment.');
  if(log&&log.templateId!==templateId)throw new HttpError(409,'The linked dashboard template changed. Review it before reassignment.');
  if(task.owner_id===owner.id&&task.task_date===target.taskDate)throw new HttpError(409,'The task already has that person and date.');
  const source=plain({task,config,timeZone,subject:subject.get({plain:true}),profile:profile.get({plain:true}),owner:owner.get({plain:true}),template:template.get({plain:true}),approval,log:log?.get({plain:true})??null,target});
  const evidence=log&&Array.isArray(log.meta?.evidenceItems)?log.meta.evidenceItems:[];
  const review:StaffTaskReassignmentReview={sourceHash:resultDigest(source),expectedUpdatedAt:new Date(task.updated_at).toISOString(),
    before:{taskId:Number(task.id),title:task.title,status:task.status,taskDate:task.task_date,sourceDate:task.meta.sourceTaskDate??null,manualDate:validTaskDate(task.meta.managerTaskDate)?task.meta.managerTaskDate:null,ownerId:task.owner_id,ownerMode:typeof task.meta.managerOwnerId==='number'?'person':'schedule',sourcePerson:{id:subject.id,name:personName(subject),arrivalDate:subject.arrivalDate,staffType:profile.staffType},template:{id:template.id,name:template.name,cadence:template.cadence,configuration:template.scheduleConfig},approval:{id:approval.id,approvedAt:approval.approved_at,arrivalDate:approval.arrival_date,staffType:approval.staff_type},dashboard:log?{id:log.id,status:log.status,userId:log.userId,taskDate:log.taskDate,evidenceCount:evidence.length,points:log.meta?.points??null}:null},
    target:{taskDate:target.taskDate,timeZone:timeZone.value,userId:owner.id,name:personName(owner),ownerMode:'person'}};
  return {review:plain(review),task,rule};
}

export async function readStaffTaskReassignmentReview(target:StaffTaskReassignmentTarget):Promise<StaffTaskReassignmentReview>{
  return sequelize.transaction({isolationLevel:Transaction.ISOLATION_LEVELS.REPEATABLE_READ,readOnly:true},async transaction=>(await reviewStaffTaskReassignment(target,transaction)).review);
}
