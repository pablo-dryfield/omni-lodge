import {taskPlannerCapabilities} from '../mcp/taskPlannerCapabilities';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const get=(name:string)=>taskPlannerCapabilities.find(c=>c.name===`tasks.${name}`)!;
test('task planner reads compile only fixed routes and preserve page/module requirements',()=>{
  for(const c of taskPlannerCapabilities){
    expect(c.risk).toBe('read');expect(c.pageAnyOf).toEqual(['assistant-manager-tasks']);expect(c.moduleAction).toEqual(['am-task-management','view']);
    const example=c.name==='tasks.stationary'?{from:'2026-12-01',to:'2026-12-31'}:c.name==='tasks.assignments'?{templateId:1}:{taskId:1};
    for(const injection of [{actorId:1},{action:'complete'},{retryFailures:true},{path:'/api/config'},{approved:true}])expect(c.input.safeParse({...example,...injection}).success).toBe(false);
    expect(c.request!(c.input.parse(example))).toMatchObject({method:'GET',write:false});
  }
  expect(get('stationary_reassignment_options').moduleActions).toEqual([['am-task-management','update']]);
  expect(get('assignments').roles).toEqual(['admin','owner','manager']);
});
test('stationary pagination is explicit and bounded by the real API calendar window',()=>{
  const c=get('stationary');expect(c.request!(c.input.parse({from:'2026-12-01',to:'2026-12-31'})).path).toBe('/api/assistantManagerTasks/automations/tasks?from=2026-12-01&to=2026-12-31&page=0');
  expect(c.input.safeParse({from:'2026-01-01',to:'2026-04-04'}).success).toBe(true);
  for(const raw of [{from:'2026-02-29',to:'2026-03-01'},{from:'2026-12-31',to:'2026-12-01'},{from:'2026-01-01',to:'2026-04-05'},{from:'2026-12-01',to:'2026-12-31',page:-1},{from:'2026-12-01',to:'2026-12-31',page:0.5}])expect(c.input.safeParse(raw).success).toBe(false);
});
