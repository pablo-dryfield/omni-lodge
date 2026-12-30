import {z} from 'zod';
import {read,query,calendarDate,positiveId,managerRoles,type Capability} from './contracts.js';

const managers=['admin','owner','manager'];
const access={module:'Task Planner',pageAnyOf:['assistant-manager-tasks'],moduleAction:['am-task-management','view'] as [string,string],roles:managerRoles,permission:'Existing Task Planner page/module view, task manager API roles and current account/product scope'};
export const taskPlannerCapabilities:Capability[]=[
  read({...access,name:'tasks.stationary',description:'Read stationary booking/staff follow-up tasks for an inclusive range of at most 94 days. Pagination is zero-based, 50 tasks per page; status counts cover the complete selected range, not only this page. Assigned/unassigned visibility and configuration/diagnostic access retain the existing API role boundaries. Does not synchronize sources, generate tasks or send messages.',
    backend:'GET /api/assistantManagerTasks/automations/tasks',input:z.strictObject({from:calendarDate,to:calendarDate,page:z.number().int().min(0).max(100000).default(0)}).refine(p=>p.from<=p.to&&Date.parse(p.to)-Date.parse(p.from)<=93*86400000,'Choose an inclusive date range of at most 94 days.'),path:p=>query('/api/assistantManagerTasks/automations/tasks',p)}),
  read({...access,roles:managers,name:'tasks.assignments',description:'Read saved audience/assignment rules for one task template, including active and inactive assignments. Does not create assignments, generate task logs or change a schedule.',
    backend:'GET /api/assistantManagerTasks/templates/:id/assignments',input:z.strictObject({templateId:positiveId}),path:p=>`/api/assistantManagerTasks/templates/${p.templateId}/assignments`}),
  read({...access,roles:managers,moduleActions:[['am-task-management','update']],name:'tasks.stationary_reassignment_options',description:'Read the current date, owner mode, active approved person choices and source revision for an existing stationary task. This opens no reassignment and changes no date, person, shift or source booking.',
    backend:'GET /api/assistantManagerTasks/automations/tasks/:id/reassignment',input:z.strictObject({taskId:positiveId}),path:p=>`/api/assistantManagerTasks/automations/tasks/${p.taskId}/reassignment`}),
];
