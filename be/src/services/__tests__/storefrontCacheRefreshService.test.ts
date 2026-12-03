jest.mock('../../controllers/storefrontController',()=>({loadStorefrontProducts:jest.fn()}));
jest.mock('../configService',()=>({getConfigValue:jest.fn(),refreshConfigCacheKeys:jest.fn()}));
jest.mock('../storefrontCacheRefreshStore',()=>({sqlCacheRefreshStore:{},CacheLeaseLostError:class extends Error{}}));
jest.mock('../../utils/logger',()=>({__esModule:true,default:{warn:jest.fn(),error:jest.fn()}}));
import { deliverCacheWork, type CacheRefreshDependencies, type CacheRefreshSettings } from '../storefrontCacheRefreshService';
import { signature } from '../storefrontCacheRefreshProtocol';
import { CacheLeaseLostError, type CacheWork, type CacheRefreshStore } from '../storefrontCacheRefreshStore';
import type { JsonReply } from '../storefrontCacheRefreshHttp';

const settings:CacheRefreshSettings={environments:['production'],secrets:{production:'synthetic-only-production-secret-123456'},token:'synthetic-only-cloudflare-token',maxFailures:5,pollSeconds:60};
function fixture(){
  const work:CacheWork={environment:'production',generation:'2',observed_revision:'a'.repeat(64),snapshot:[{id:28,slug:'pub-crawl-28',digest:'b'.repeat(64)}],native_done:false,work_paths:null,edge_cursor:0,lease_token:'fixture-lease'};
  const calls:Array<{url:string;body:Record<string,unknown>;headers:Record<string,string>}>=[];
  const failures:Array<{status:number;tag:string}>=[];let completed=false;let released=false;
  const store:CacheRefreshStore={observe:jest.fn(),claim:jest.fn(),nativeDone:async(_w,paths)=>{work.native_done=true;work.work_paths=paths;},cursor:async(_w,next)=>{work.edge_cursor=next;},complete:async()=>{completed=true;},release:async()=>{released=true;},fail:async(_w,status,tag)=>{failures.push({status,tag});}};
  let response:(call:typeof calls[number])=>Promise<JsonReply>=async call=>call.url.includes('api.cloudflare.com')?{status:200,body:{success:true,errors:[]}}:{status:200,body:{ok:true,generation:'2',revision:work.observed_revision,paths:['/store2/pub-crawl-28/']}};
  const dependencies:CacheRefreshDependencies={store,snapshot:jest.fn(),now:()=>Date.parse('2026-12-03T12:00:00Z'),post:async(url,body,headers)=>{const call={url,body:JSON.parse(body),headers};calls.push(call);return response(call);}};
  return{work,calls,failures,dependencies,setResponse:(fn:typeof response)=>{response=fn;},get completed(){return completed;},get released(){return released;}};
}
describe('durable two-layer cache delivery',()=>{
  it('stops without an edge request or acknowledgement after losing its lease',async()=>{
    const f=fixture();f.dependencies.store.nativeDone=async()=>{throw new CacheLeaseLostError();};
    await deliverCacheWork(f.work,settings,f.dependencies);
    expect(f.calls).toHaveLength(1);expect(f.completed).toBe(false);expect(f.failures).toEqual([]);
  });
  it('orders native refresh before scoped edge requests and acknowledges last',async()=>{
    const f=fixture();await deliverCacheWork(f.work,settings,f.dependencies);
    expect(f.completed).toBe(true);expect(f.failures).toEqual([]);
    expect(f.calls.map(c=>c.body.action??(c.body.prefixes?'prefixes':'catalogue'))).toEqual(['refresh','prefixes','catalogue','ack']);
    const request=f.calls[0];expect(request.headers['X-KTK-Cache-Signature']).toBe(signature(settings.secrets.production!,request.headers['X-KTK-Cache-Timestamp'],JSON.stringify(request.body)));
    expect(f.calls[1].body).toEqual({prefixes:['krawlthroughkrakow.com/store2/pub-crawl-28/','www.krawlthroughkrakow.com/store2/pub-crawl-28/']});
    expect(f.work.edge_cursor).toBe(2);
  });
  it('does not purge the edge when WordPress rejects the notification',async()=>{
    const f=fixture();f.setResponse(async()=>({status:403,body:{message:'untrusted response text'}}));
    await deliverCacheWork(f.work,settings,f.dependencies);
    expect(f.calls).toHaveLength(1);expect(f.completed).toBe(false);expect(f.failures).toEqual([{status:403,tag:'wordpress_refresh_failed'}]);
  });
  it.each([['/'],['/store2/checkout/'],['/staging/store2/pub-crawl-28/'],['https://other.example/store2/pub-crawl-28/']])('rejects a WordPress plan outside the signed target scope %s',async path=>{
    const f=fixture();f.setResponse(async()=>({status:200,body:{ok:true,generation:'2',revision:f.work.observed_revision,paths:[path]}}));
    await deliverCacheWork(f.work,settings,f.dependencies);
    expect(f.calls).toHaveLength(1);expect(f.work.native_done).toBe(false);expect(f.failures[0].tag).toBe('wordpress_plan_rejected');
  });
  it('rejects an acknowledgement for a different generation',async()=>{
    const f=fixture();f.setResponse(async()=>({status:200,body:{ok:true,generation:'3',revision:f.work.observed_revision,paths:['/store2/pub-crawl-28/']}}));
    await deliverCacheWork(f.work,settings,f.dependencies);expect(f.calls).toHaveLength(1);expect(f.completed).toBe(false);
  });
  it('resumes a failed edge phase without replaying native or successful edge batches',async()=>{
    const f=fixture();let fail=true;
    f.setResponse(async call=>{
      if(call.url.includes('api.cloudflare.com')){
        if(call.body.files&&fail){fail=false;return{status:429,body:{success:false}};}
        return{status:200,body:{success:true,errors:[]}};
      }
      return{status:200,body:{ok:true,generation:'2',revision:f.work.observed_revision,paths:['/store2/pub-crawl-28/']}};
    });
    await deliverCacheWork(f.work,settings,f.dependencies);expect(f.work.native_done).toBe(true);expect(f.work.edge_cursor).toBe(1);expect(f.completed).toBe(false);
    await deliverCacheWork(f.work,settings,f.dependencies);
    expect(f.completed).toBe(true);expect(f.calls.filter(c=>c.body.action==='refresh')).toHaveLength(1);expect(f.calls.filter(c=>c.body.prefixes)).toHaveLength(1);expect(f.calls.filter(c=>c.body.files)).toHaveLength(2);
  });
  it('does not repeat purges after an uncertain final acknowledgement',async()=>{
    const f=fixture();let ackFails=true;
    f.setResponse(async call=>{
      if(call.body.action==='ack'&&ackFails){ackFails=false;throw new Error('synthetic dropped reply');}
      if(call.url.includes('api.cloudflare.com'))return{status:200,body:{success:true,errors:[]}};
      return{status:200,body:{ok:true,generation:'2',revision:f.work.observed_revision,paths:['/store2/pub-crawl-28/']}};
    });
    await deliverCacheWork(f.work,settings,f.dependencies);await deliverCacheWork(f.work,settings,f.dependencies);
    expect(f.completed).toBe(true);expect(f.calls.filter(c=>c.body.action==='ack')).toHaveLength(2);expect(f.calls.filter(c=>c.body.prefixes||c.body.files)).toHaveLength(2);
  });
  it('yields a long batch without counting a delivery failure',async()=>{
    const f=fixture();let time=0;f.dependencies.now=()=>{time+=50000;return time;};
    await deliverCacheWork(f.work,settings,f.dependencies);
    expect(f.released).toBe(true);expect(f.failures).toEqual([]);expect(f.work.native_done).toBe(true);expect(f.calls.filter(c=>c.url.includes('api.cloudflare.com'))).toHaveLength(0);
  });
});
