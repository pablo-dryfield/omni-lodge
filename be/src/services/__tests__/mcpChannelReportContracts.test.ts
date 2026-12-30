import {channelReportCapabilities} from '../mcp/channelReportCapabilities';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const range={startDate:'2026-12-01',endDate:'2026-12-31'};
const byName=(name:string)=>channelReportCapabilities.find(c=>c.name===name)!;
test('channel reports use compiled read-only paths and the existing page boundary',()=>{
  for(const cap of channelReportCapabilities){expect(cap.risk).toBe('read');expect(cap.pageAnyOf).toEqual(['channel-numbers']);expect(cap.request).toBeDefined();expect(cap.preview).toBeUndefined();}
  const request=byName('channel_numbers.summary').request!(range);expect(request).toMatchObject({method:'GET',write:false,path:'/api/channelNumbers/summary?startDate=2026-12-01&endDate=2026-12-31'});
  for(const input of [{...range,endDate:'2026-11-01'},{...range,startDate:'2026-02-29'},{...range,productId:1},{...range,refresh:true},{...range,startDate:'0000-01-01'}])expect(byName('channel_numbers.summary').input.safeParse(input).success).toBe(false);
});
test('details distinguish all products from explicit unassigned rows and require exact add-on metadata',()=>{
  const cap=byName('channel_numbers.details');expect(cap.request!({...range,metric:'normal',productId:null}).path).toContain('productId=null');expect(cap.request!({...range,metric:'normal'}).path).not.toContain('productId=');
  for(const input of [{...range,metric:'addon'},{...range,metric:'nonShow',addonKey:'cocktails'},{...range,metric:'unknown'},{...range,metric:'normal',sql:'injected'}])expect(cap.input.safeParse(input).success).toBe(false);
  expect(cap.input.safeParse({...range,metric:'addonNonShow',addonKey:'cocktails',channelId:2,productId:32}).success).toBe(true);
});
test('trend projection keeps independent summary/trend and omits unrelated finance catalogs',()=>{
  const cap=byName('channel_numbers.report');expect(cap.projectRead!({summary:{total:5},trend:{currentYear:2026},finance:{accounts:[{id:1}]}},range)).toEqual({summary:{total:5},trend:{currentYear:2026}});
  expect(()=>cap.projectRead!({summary:{}},range)).toThrow();
});
