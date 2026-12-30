import {schedulingCapabilities,isoScheduleWeek} from '../mcp/schedulingCapabilities';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));

test('scheduling reads have compiled routes, explicit page/module policy and no write request',()=>{
  for(const capability of schedulingCapabilities){
    expect(capability.risk).toBe('read');expect(capability.pageAnyOf).toEqual(['scheduling']);expect(capability.moduleAction?.[1]).toBe('view');
    const input=capability.name==='schedules.lookup_week'?{week:'2026-W53'}:capability.name==='schedules.assignment_history'?{from:'2026-W52',to:'2027-W01'}:capability.input.safeParse({}).success?{}:{weekId:7};
    const request=capability.request!(capability.input.parse(input));expect(request.method).toBe('GET');expect(request.write).toBe(false);expect(request.path).toMatch(/^\/api\/schedules\//);
  }
});
test('own request contracts reject alternate identities and write-shaped inputs',()=>{
  for(const name of ['schedules.my_availability','schedules.my_swaps','schedules.my_change_requests']){
    const capability=schedulingCapabilities.find(c=>c.name===name)!;
    const input=name==='schedules.my_availability'?{weekId:7}:{};
    expect(()=>capability.input.parse({...input,userId:2})).toThrow();expect(()=>capability.input.parse({...input,approve:true})).toThrow();
    expect(capability.roles).toBeUndefined();
  }
});
test('explicit weeks and statuses cannot silently fall back to another reporting period',()=>{
  for(const week of ['2026-12-31','2026-W00','2026-W54','next week','2026-W1'])expect(()=>isoScheduleWeek.parse(week)).toThrow();
  expect(isoScheduleWeek.parse('2026-W53')).toBe('2026-W53');
  const history=schedulingCapabilities.find(c=>c.name==='schedules.assignment_history')!;
  expect(()=>history.input.parse({from:'2027-W01',to:'2026-W53'})).toThrow();
  const requests=schedulingCapabilities.find(c=>c.name==='schedules.change_requests')!;
  expect(()=>requests.input.parse({status:'anything'})).toThrow();expect(()=>requests.input.parse({type:'delete'})).toThrow();
});
