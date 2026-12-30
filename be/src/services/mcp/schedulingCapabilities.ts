import {z} from 'zod';
import {read,query,noInput,positiveId as id,managerRoles,type Capability} from './contracts.js';
import {reviewedAssignmentsSchema} from '../../utils/reviewedAssignments.js';
import {callMcpApi} from './gateway.js';
import HttpError from '../../errors/HttpError.js';

export const isoScheduleWeek=z.string().regex(/^\d{4}-W(?:0[1-9]|[1-4]\d|5[0-3])$/,'Use an explicit ISO week such as 2026-W53.');
const weekInput=z.strictObject({weekId:id});
const state=z.enum(['pending_partner','pending_manager','approved','denied','canceled']);
const manager={module:'Schedules',pageAnyOf:['scheduling'],moduleAction:['scheduling-builder','view'] as [string,string],roles:managerRoles,permission:'Existing scheduling builder page/module, manager role and API account/product boundaries'};
const own=(moduleSlug:string)=>({module:'Schedules',pageAnyOf:['scheduling'],moduleAction:[moduleSlug,'view'] as [string,string],permission:'Own account from the existing API authentication; no caller-supplied user identifier'});
export const schedulingCapabilities:Capability[]=[
  {
    ...manager,name:'schedules.assign_staff',version:1,risk:'high-impact',recovery:'transactional-database-receipt-v1',
    moduleActions:[['scheduling-builder','create']],
    description:'Assign staff and guides to one existing unpublished schedule week. Shows exact people, roles and departure times before approval. Existing eligibility, availability, overlap and slot rules remain enforced. This does not publish or notify staff.',
    backend:'POST /api/schedules/shift-assignments/bulk',
    input:z.strictObject({assignments:reviewedAssignmentsSchema,reason:z.string().trim().min(3).max(2000)}),output:z.json(),
    preview:async(accessToken,raw)=>{
      const p=z.strictObject({assignments:reviewedAssignmentsSchema,reason:z.string().trim().min(3).max(2000)}).parse(raw);
      const reviewed=await callMcpApi(accessToken,{capability:'schedules.assign_staff',method:'POST',path:'/api/schedules/shift-assignments/review',body:{assignments:p.assignments},write:false});
      if(reviewed.status>=400)throw new HttpError(reviewed.status,'The application could not review these staff assignments.');
      const before=z.looseObject({expectedSnapshot:z.string().regex(/^[a-f0-9]{64}$/),week:z.json(),proposed:z.array(z.json()),effects:z.array(z.string())}).parse(reviewed.data);
      return {summary:`Assign ${p.assignments.length} staff/guide roles`,before,change:{assignments:before.proposed,reason:p.reason},effects:before.effects,guard:{snapshot:before.expectedSnapshot},
        request:{capability:'schedules.assign_staff',method:'POST',path:'/api/schedules/shift-assignments/bulk',body:{assignments:p.assignments,expectedSnapshot:before.expectedSnapshot},write:true}};
    },
  },
  read({...manager,name:'schedules.lookup_week',description:'Look up an existing explicit ISO week without generating it, creating shifts or notifying staff. A missing week returns not found.',backend:'GET /api/schedules/weeks/lookup',input:z.strictObject({week:isoScheduleWeek}),path:p=>query('/api/schedules/weeks/lookup',p)}),
  read({...manager,name:'schedules.instances',description:'Read the existing shifts and assigned staff/guide roles for one week, including departure times. Does not assign, remove, publish or reopen anything.',backend:'GET /api/schedules/shift-instances',input:weekInput,path:p=>query('/api/schedules/shift-instances',p)}),
  read({...manager,name:'schedules.shift_types',description:'Read current scheduling shift-type definitions and their product mappings. Does not change them.',backend:'GET /api/schedules/shift-types',input:noInput,path:()=>'/api/schedules/shift-types'}),
  read({...manager,name:'schedules.shift_templates',description:'Read current repeating shift templates and role requirements without generating instances.',backend:'GET /api/schedules/shift-templates',input:noInput,path:()=>'/api/schedules/shift-templates'}),
  read({...manager,name:'schedules.availability',description:'Read staff availability for one existing schedule week. Does not submit or override availability.',backend:'GET /api/schedules/availability',input:weekInput,path:p=>query('/api/schedules/availability',p)}),
  read({...own('scheduling-availability'),name:'schedules.my_availability',description:'Read only the connected person’s availability for a selected week. The API derives the person from the authenticated account.',backend:'GET /api/schedules/availability/me',input:weekInput,path:p=>query('/api/schedules/availability/me',p)}),
  read({...own('scheduling-swaps'),name:'schedules.my_swaps',description:'Read the connected person’s existing swap requests and recorded decisions. Does not create, accept, cancel or approve a request.',backend:'GET /api/schedules/swaps/mine',input:noInput,path:()=>'/api/schedules/swaps/mine'}),
  read({...own('scheduling-swaps'),name:'schedules.my_change_requests',description:'Read the connected person’s existing swap, takeover and drop requests. Does not respond or change an assignment.',backend:'GET /api/schedules/shift-change-requests/mine',input:noInput,path:()=>'/api/schedules/shift-change-requests/mine'}),
  read({...manager,moduleAction:['scheduling-swaps','view'],name:'schedules.swaps',description:'Read existing swap requests with an explicit status filter. Does not approve or alter staff assignments.',backend:'GET /api/schedules/swaps',input:z.strictObject({status:state.default('pending_manager')}),path:p=>query('/api/schedules/swaps',p)}),
  read({...manager,moduleAction:['scheduling-swaps','view'],name:'schedules.change_requests',description:'Read existing shift change requests by status and optional swap, takeover or drop type. Does not approve, decline or send notifications.',backend:'GET /api/schedules/shift-change-requests',input:z.strictObject({status:state.default('pending_manager'),type:z.enum(['swap','takeover','drop']).optional()}),path:p=>query('/api/schedules/shift-change-requests',p)}),
  read({...manager,moduleAction:['scheduling-history','view'],name:'schedules.exports',description:'Read metadata of already generated schedule exports for an existing week. Does not generate a document, publish a schedule or send notifications. Protected credential-bearing links are removed; file adapters remain separate.',backend:'GET /api/schedules/exports',input:weekInput,path:p=>query('/api/schedules/exports',p)}),
  read({...manager,moduleAction:['scheduling-history','view'],name:'schedules.assignment_history',description:'Read recorded staff assignments between two inclusive explicit ISO weeks, optionally for a specific staff member. Retains the existing API’s history semantics; no publication is triggered.',backend:'GET /api/schedules/reports/schedules',input:z.strictObject({from:isoScheduleWeek,to:isoScheduleWeek,userId:id.optional()}).refine(value=>value.from<=value.to,'The first week must not follow the last week.'),path:p=>query('/api/schedules/reports/schedules',p)}),
];
