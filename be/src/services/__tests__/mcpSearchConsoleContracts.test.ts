import {searchConsoleCapabilities} from '../mcp/searchConsoleCapabilities';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const get=(name:string)=>searchConsoleCapabilities.find(c=>c.name===`search_console.${name}`)!;
const range={siteUrl:'sc-domain:example.invalid',startDate:'2026-12-01',endDate:'2026-12-29'};

test('all Search Console adapters require the existing page and exact API roles without inventing a module',()=>{
  for(const c of searchConsoleCapabilities){
    expect(c.pageAnyOf).toEqual(['search-console']);expect(c.roles).toEqual(['admin','owner','manager']);expect(c.moduleAction).toBeUndefined();expect(c.risk).toBe('read');
    const example=c.name.endsWith('performance')?range:c.name.endsWith('actions')?{siteUrl:range.siteUrl}:c.name.endsWith('inspect_url')?{siteUrl:range.siteUrl,inspectionUrl:'https://example.invalid/page'}:{};
    for(const injection of [{actorId:1},{refresh:true},{path:'/api/config'},{approved:true},{requestIndexing:true}])expect(c.input.safeParse({...example,...injection}).success).toBe(false);
    const request=c.request!(c.input.parse(example));expect(request.write).toBe(false);expect(request.path).toMatch(/^\/api\/search-console\//);
  }
});

test('performance inputs preserve filters, lookahead pagination and valid calendar boundaries',()=>{
  const c=get('performance');const p=c.input.parse({...range,dimensions:['query','page'],query:'term & literal',queryMatch:'equals',page:'https://example.invalid/',pageMatch:'contains',country:'POL',device:'MOBILE',startRow:100,rowLimit:100});
  const url=new URL(c.request!(p).path,'http://localhost');expect(url.searchParams.get('query')).toBe('term & literal');expect(url.searchParams.get('dimensions')).toBe('query,page');expect(url.searchParams.get('startRow')).toBe('100');
  for(const raw of [{startDate:'2026-02-29'},{endDate:'2026-11-30'},{dimensions:['query','query']},{rowLimit:25000},{startRow:-1},{country:'PL'},{type:'advertising'},{device:'phone'},{query:'bad\nline'}])expect(c.input.safeParse({...range,...raw}).success).toBe(false);
  expect(c.input.safeParse({...range,startDate:'2024-02-29'}).success).toBe(true);
});

test('URL Inspection is a fixed read-only POST and accepts no URL credentials or unsupported schemes',()=>{
  const c=get('inspect_url'),input={siteUrl:'https://example.invalid/',inspectionUrl:'https://example.invalid/page'};
  expect(c.request!(c.input.parse(input))).toEqual({capability:'search_console.inspect_url',method:'POST',path:'/api/search-console/inspect-url',body:input,write:false});
  for(const url of ['file:///private','javascript:alert(1)','https://name:secret@example.invalid/','https://example.invalid/bad\nline'])expect(c.input.safeParse({...input,inspectionUrl:url}).success).toBe(false);
  for(const limit of [0,101,1.5])expect(get('actions').input.safeParse({siteUrl:range.siteUrl,limit}).success).toBe(false);
});
