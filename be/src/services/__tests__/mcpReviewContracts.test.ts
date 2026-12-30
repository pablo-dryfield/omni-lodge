import {reviewReadCapabilities} from '../mcp/reviewReadCapabilities';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const find=(name:string)=>reviewReadCapabilities.find(c=>c.name===name)!;
test('review reads compile only fixed retained-data routes with the current page and module view permissions',()=>{
  for(const c of reviewReadCapabilities){
    expect(c.risk).toBe('read');expect(c.pageAnyOf).toEqual(['reviews']);expect(c.moduleAction).toEqual(['review-counter-management','view']);
    const example=c.name==='reviews.credit_summary'?{start:'2026-12-01',end:'2026-12-31'}:c.name==='reviews.month_lock'?{month:'2026-12'}:{};
    for(const injection of [{actorId:1},{refresh:true},{sync:true},{path:'/api/config'},{approved:true},{assignments:[1]}])expect(c.input.safeParse({...example,...injection}).success).toBe(false);
    const request=c.request!(c.input.parse(example));expect(request.method).toBe('GET');expect(request.write).toBe(false);expect(request.path).toMatch(/^\/api\/reviews\/archive/);
  }
});
test('archive pagination and filtering cannot silently clamp or accept injected platforms',()=>{
  const c=find('reviews.archive');expect(c.request!(c.input.parse({platform:'civitatis',deleted:'false',search:'  variants  ',page:2,pageSize:1})).path)
    .toBe('/api/reviews/archive?platform=civitatis&deleted=false&search=variants&page=2&pageSize=1');
  for(const raw of [{page:0},{pageSize:101},{pageSize:0},{deleted:'yes'},{platform:'../config'},{platform:'google&sync=true'}])expect(c.input.safeParse(raw).success).toBe(false);
  expect(c.input.safeParse({platform:'configured_custom_source'}).success).toBe(true);
});
test('month and credit-date inputs validate calendar boundaries explicitly',()=>{
  const summary=find('reviews.credit_summary'),lock=find('reviews.month_lock');
  expect(summary.input.safeParse({start:'2024-02-29',end:'2024-03-01'}).success).toBe(true);
  for(const raw of [{start:'2026-02-29',end:'2026-03-01'},{start:'2026-12-31',end:'2026-12-01'},{}])expect(summary.input.safeParse(raw).success).toBe(false);
  for(const month of ['2026-00','2026-13','2026-12-01','December'])expect(lock.input.safeParse({month}).success).toBe(false);
  const trends=find('reviews.trends');for(const days of [0,6,731])expect(trends.input.safeParse({days}).success).toBe(false);
});
