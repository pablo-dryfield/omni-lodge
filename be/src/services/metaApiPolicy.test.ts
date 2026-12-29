import {META_API_FEATURES} from '../config/metaApiFeatures.js';
import {metaRequestDigest,parseMetaRequest,sanitizeMetaValue} from './metaApiPolicy.js';
const request=(changes:Record<string,unknown>={})=>({feature:'pages',credential:'page',method:'POST',path:'123/feed',assetId:'123',query:{},body:{message:'A real preview'},reason:'Owner requested update',...changes});
describe('Meta API boundary',()=>{
  test('covers exactly the fourteen independently configured use cases',()=>{
    expect(new Set(META_API_FEATURES.map(f=>f.id)).size).toBe(14);expect(META_API_FEATURES.every(f=>f.docs.startsWith('https://developers.facebook.com/'))).toBe(true);
  });
  test.each(['https://evil.test/123','123/../../me','123?access_token=x','oauth/access_token','123/permissions','123/debug_token','123/%2e%2e'])('rejects unsafe resource %s',path=>expect(()=>parseMetaRequest(request({path}))).toThrow());
  test('requires a reason and forbids credential injection and prototype keys at every depth',()=>{
    expect(()=>parseMetaRequest(request({reason:''}))).toThrow();
    for(const body of [{nested:[{access_token:'secret'}]},JSON.parse('{"nested":{"__proto__":{"polluted":true}}}')])expect(()=>parseMetaRequest(request({body}))).toThrow();
    expect(()=>parseMetaRequest(request({query:{fields:'id,access_token'}}))).toThrow();
    expect(parseMetaRequest(request({body:{matrix:[[1,2],['a',null]]}})).body).toEqual({matrix:[[1,2],['a',null]]});
  });
  test('a repeated effect has the same digest despite changed labels, key order or credential selection',()=>{
    const a=parseMetaRequest(request({query:{b:'2',a:'1'}})),b=parseMetaRequest(request({feature:'ads',credential:'user',assetId:'999',reason:'Another reason',query:{a:'1',b:'2'}}));
    expect(metaRequestDigest(a)).toBe(metaRequestDigest(b));expect(metaRequestDigest({...b,body:{message:'Different'}})).not.toBe(metaRequestDigest(a));
  });
  test('hosted Reel uploads have a different effect from a relative Graph request',()=>{
    const upload=parseMetaRequest(request({path:'777/upload',presetId:'upload-reel-file',body:{file_url:'https://example.test/approved.mp4'}}));expect(metaRequestDigest(upload)).not.toBe(metaRequestDigest({...upload,presetId:null}));
  });
  test('only official presentation reads are accepted by the embed use case',()=>{
    expect(()=>parseMetaRequest(request({feature:'embeds',credential:'app',method:'GET',path:'instagram_oembed',body:{},query:{url:'https://instagram.com.evil.test/p/abc'}}))).toThrow();
    expect(()=>parseMetaRequest(request({feature:'embeds',credential:'app',path:'123/feed'}))).toThrow();
  });
  test('redacts recursive credentials, paging URLs, known values and live stream keys',()=>{
    const secret='private-credential-value';const safe=JSON.stringify(sanitizeMetaValue({access_token:secret,data:[{stream_url:'rtmps://private',message:`has ${secret}`}],paging:{next:'https://graph.facebook.com/1?access_token=hidden&after=abc'}},[secret]));
    expect(safe).not.toContain(secret);expect(safe).not.toContain('rtmps://private');expect(safe).not.toContain('access_token=hidden');expect(safe).toContain('after=abc');
  });
  test('MCP tool calls need bounded named tools and object arguments',()=>{
    expect(()=>parseMetaRequest(request({feature:'ads-mcp',credential:'user',path:'tools',body:{name:'tool',arguments:[]}}))).toThrow();
    expect(parseMetaRequest(request({feature:'ads-mcp',credential:'user',path:'tools',body:{name:'read_ad_accounts',arguments:{account_id:'123'}}})).feature).toBe('ads-mcp');
  });
});
