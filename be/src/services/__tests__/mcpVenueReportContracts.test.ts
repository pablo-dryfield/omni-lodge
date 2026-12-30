import {venueReportCapabilities} from '../mcp/venueReportCapabilities';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
test('venue summary is a fixed read-only snapshot and entries preserve their real table filters',()=>{
  const [summary,entries]=venueReportCapabilities;
  for(const cap of venueReportCapabilities){expect(cap.risk).toBe('read');expect(cap.pageAnyOf).toEqual(['venue-numbers']);}
  expect(summary.request!({startDate:'2026-12-01',endDate:'2026-12-31'})).toMatchObject({method:'GET',write:false,path:'/api/venueNumbers/summary-snapshot?period=custom&startDate=2026-12-01&endDate=2026-12-31'});
  expect(summary.input.safeParse({startDate:'2026-12-31',endDate:'2026-12-01'}).success).toBe(false);
  expect(entries.request!({from:'2026-12-01',to:'2026-12-31',leaderId:2,status:'submitted'}).path).toContain('leaderId=2');
  expect(entries.input.safeParse({from:'2026-12-01',to:'2026-12-31',status:'all'}).success).toBe(false);
  expect(entries.projectRead!({nightReports:[{data:[]}],finance:{accounts:[{}]},counters:[{}]},{})).toEqual({nightReports:[{data:[]}]});
});
