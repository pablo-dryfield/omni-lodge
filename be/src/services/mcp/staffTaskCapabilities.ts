import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';
import {calendarDate,positiveId,query,readData,type Capability} from './contracts.js';
import type {StaffTaskReassignmentReview} from '../staffTaskReassignmentReviewService.js';

const input=z.strictObject({taskId:positiveId,userId:positiveId,taskDate:calendarDate.refine(value=>!value.startsWith('0000-'),'Use a PostgreSQL-compatible calendar year.'),reason:z.string().trim().min(5).max(2000)});
export const staffTaskCapabilities:Capability[]=[{
  name:'tasks.reassign_staff_followup',version:1,module:'Task Planner',risk:'high-impact',recovery:'transactional-database-receipt-v1',
  roles:['admin','owner','manager'],pageAnyOf:['assistant-manager-tasks'],moduleAction:['am-task-management','view'],moduleActions:[['am-task-management','update']],
  permission:'Existing Task Planner page, view/update permissions, manager role and company-wide task API scope; pending incoming-staff tasks only',
  description:'Review and reassign the person and/or date of one pending incoming-staff approval follow-up with an explicit active standard template. Source person, approval event, task, template, rule, target and linked dashboard history are checked again under transaction locks. Existing evidence/points follow the same dashboard log. This is a manual person override, not a schedule reassignment; booking follow-ups and completed/waived logs are refused. Does not send email/WhatsApp or mark the task complete; existing task push reminders may notify the new assignee.',
  backend:'PATCH /api/assistantManagerTasks/automations/tasks/:id',input,output:z.json(),
  preview:async(accessToken,raw)=>{
    const p=input.parse(raw),review=await readData(accessToken,'tasks.reassign_staff_followup',query(`/api/assistantManagerTasks/automations/tasks/${p.taskId}/staff-reassignment-review`,{userId:p.userId,taskDate:p.taskDate})) as StaffTaskReassignmentReview;
    if(!review||!/^[a-f0-9]{64}$/.test(review.sourceHash)||!review.expectedUpdatedAt||!review.before||!review.target)throw new HttpError(409,'This staff task has no usable source review.');
    return {summary:`Reassign staff follow-up #${p.taskId} to ${String(review.target.name)} on ${p.taskDate}`,before:review.before,change:{...review.target,reason:p.reason},guard:review.sourceHash,
      effects:[review.before.dashboard?'The same dashboard log keeps its evidence and points and follows the selected person/date.':'A dashboard task log will be created for the selected person using the displayed task-template configuration.','This stores a manual person override; it does not change or publish the schedule.',review.before.taskDate===p.taskDate?'The date keeps its existing source/manual policy. Later source changes may still move it where the normal rules permit.':'The changed date becomes a manual date override until that override is reset.','A missed dashboard task remains missed if its date is unchanged; use the normal reopen workflow when required.','This action sends no email or WhatsApp message. Existing Task Planner push reminders may notify the new assignee. No task is completed.'],
      request:{capability:'tasks.reassign_staff_followup',method:'PATCH',path:`/api/assistantManagerTasks/automations/tasks/${p.taskId}`,body:{action:'reschedule',ownerMode:'person',userId:p.userId,taskDate:p.taskDate,reason:p.reason,expectedUpdatedAt:review.expectedUpdatedAt,expectedReviewHash:review.sourceHash},write:true}};
  },
}];
