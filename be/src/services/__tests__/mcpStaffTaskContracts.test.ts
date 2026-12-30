import {staffTaskCapabilities} from '../mcp/staffTaskCapabilities';
import {callMcpApi} from '../mcp/gateway';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const capability=staffTaskCapabilities[0],input={taskId:10,userId:2,taskDate:'2027-01-03',reason:'Manager responsibility change'};
const source={sourceHash:'a'.repeat(64),expectedUpdatedAt:'2026-12-30T12:00:00.000Z',before:{taskId:10,dashboard:null},target:{taskDate:input.taskDate,userId:2,name:'Synthetic manager',ownerMode:'person'}};
beforeEach(()=>jest.resetAllMocks());

test('staff reassignment requires current manager/page/view/update and has a transactional recovery contract',()=>{
  expect(capability.roles).toEqual(['admin','owner','manager']);expect(capability.pageAnyOf).toEqual(['assistant-manager-tasks']);
  expect(capability.moduleAction).toEqual(['am-task-management','view']);expect(capability.moduleActions).toEqual([['am-task-management','update']]);
  expect(capability.risk).toBe('high-impact');expect(capability.recovery).toBe('transactional-database-receipt-v1');
  for(const extra of [{actorId:1},{ownerMode:'schedule'},{resetDate:true},{meta:{}},{expectedReviewHash:'forged'},{status:'completed'},{approved:true}])expect(capability.input.safeParse({...input,...extra}).success).toBe(false);
  for(const change of [{taskDate:'2026-02-29'},{taskDate:'0000-01-01'},{userId:0},{taskId:-1},{reason:'no'}])expect(capability.input.safeParse({...input,...change}).success).toBe(false);
});

test('preview fixes the request and source guard, and discloses dashboard creation and future push reminders',async()=>{
  jest.mocked(callMcpApi).mockResolvedValue({status:200,data:source});const preview=await capability.preview!('synthetic-access',input);
  expect(jest.mocked(callMcpApi).mock.calls[0][1]).toMatchObject({method:'GET',write:false,path:'/api/assistantManagerTasks/automations/tasks/10/staff-reassignment-review?userId=2&taskDate=2027-01-03'});
  expect(preview.guard).toBe(source.sourceHash);expect(preview.effects.join(' ')).toMatch(/will be created/);expect(preview.effects.join(' ')).toMatch(/push reminders/);
  expect(preview.request).toEqual({capability:'tasks.reassign_staff_followup',method:'PATCH',path:'/api/assistantManagerTasks/automations/tasks/10',write:true,body:{action:'reschedule',ownerMode:'person',userId:2,taskDate:input.taskDate,reason:input.reason,expectedUpdatedAt:source.expectedUpdatedAt,expectedReviewHash:source.sourceHash}});
});

test('existing evidence stays on the linked log and an incomplete source review cannot prepare a mutation',async()=>{
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{...source,before:{taskId:10,taskDate:input.taskDate,dashboard:{id:5,evidenceCount:1,points:3}}}});
  const preview=await capability.preview!('synthetic-access',input);expect(preview.effects[0]).toMatch(/same dashboard log/);expect(preview.effects.join(' ')).toMatch(/keeps its existing source\/manual policy/);
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{...source,sourceHash:'invalid'}});await expect(capability.preview!('synthetic-access',input)).rejects.toThrow('usable source review');
});
