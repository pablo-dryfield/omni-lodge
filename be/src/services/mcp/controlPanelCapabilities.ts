import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';
import {callMcpApi} from './gateway.js';
import {read,query,type Capability} from './contracts.js';

const key=z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/);
const reason=z.string().trim().min(3).max(2000);
const value=z.json();
const proposed=z.strictObject({key,value});
const mutation=proposed.extend({reason});
const policy={module:'Control Panel',pageAnyOf:['settings-control-panel'],roles:['admin'],
  permission:'Existing administrator role, Control Panel page, company-wide scope and native setting editability. Credential updates remain in the native password-confirmed workflow.'};
type Review={sourceHash:string;before:{key:string;label:string;description:string|null;category:string;valueType:string;impact:string;value:string|null;effectiveValue:unknown;stored:boolean;updatedAt:string|null;updatedBy:number|null};change:{value:string|null;effectiveValue:unknown;storesExplicitUnset:boolean}};
async function preview(accessToken:string,capability:string,input:z.infer<typeof proposed>):Promise<Review>{
  const result=await callMcpApi(accessToken,{capability,method:'POST',path:`/api/config/${encodeURIComponent(input.key)}/change-preview`,body:{value:input.value},write:false});
  if(result.status>=400)throw new HttpError(result.status,'The native Control Panel refused this proposed configuration change. Read its current metadata and validation rules.');
  const review=result.data as Review;
  if(!review||!/^[a-f0-9]{64}$/.test(review.sourceHash)||review.before?.key!==input.key)throw new HttpError(502,'The native configuration review is unavailable.');
  return review;
}

export const controlPanelCapabilities:Capability[]=[
  read({...policy,name:'settings.config_search',description:'Search registered Control Panel settings by key, label or description and category, with bounded native pagination. Returns values for ordinary settings and masked credential metadata only. Does not reveal credentials, initialize defaults, change a setting or run a seed.',
    backend:'GET /api/config',input:z.strictObject({q:z.string().max(200).optional(),category:z.string().max(128).optional(),limit:z.number().int().min(1).max(100).default(50),offset:z.number().int().min(0).max(1000000).default(0)}),path:p=>query('/api/config',p)}),
  read({...policy,name:'settings.config_details',description:'Read the exact registered setting metadata, ordinary saved value, validation and impact. Credential values/defaults/fallbacks stay masked. Does not reveal a secret or change the value.',
    backend:'GET /api/config/:key',input:z.strictObject({key}),path:p=>'/api/config/'+encodeURIComponent(p.key)}),
  read({...policy,name:'settings.config_history',description:'Read the last 50 native changes for one registered setting, including actor, reason, time and ordinary before/after values. Credential value history remains masked.',
    backend:'GET /api/config/:key/history',input:z.strictObject({key}),path:p=>'/api/config/'+encodeURIComponent(p.key)+'/history'}),
  read({...policy,pageAnyOf:['settings-control-panel','settings-maintenance'],name:'settings.seed_history',description:'Read bounded existing configuration/access-control seed-run history. Does not initialize, rerun or mark a seed.',
    backend:'GET /api/config/seed/runs',input:z.strictObject({limit:z.number().int().min(1).max(25).default(5)}),path:p=>query('/api/config/seed/runs',p)}),
  read({...policy,name:'settings.seed_catalog',description:'Read the native catalog of available configuration/access-control seeds. Listing a seed never runs or marks it.',
    backend:'GET /api/config/seed/catalog',input:z.strictObject({}),path:()=>'/api/config/seed/catalog'}),
  read({...policy,name:'settings.seed_preview',description:'Read the existing native pending-change preview for one catalog seed, including whether that seed supports preview. Does not run, restore or mark a seed. Unsupported native previews remain explicitly unsupported.',
    backend:'GET /api/config/seed/preview',input:z.strictObject({seedKey:z.string().trim().min(1).max(128).regex(/^[a-zA-Z0-9._-]+$/)}),path:p=>query('/api/config/seed/preview',p)}),
  {...policy,name:'settings.preview_config_change',version:1,risk:'read',
    description:'Validate one proposed non-credential setting value through the normal registry and business validators. Returns fresh transaction-bound before/after values and a source fingerprint without saving an override/history, changing the cache or running jobs. Null means explicit unset, not restore defaults.',
    backend:'POST /api/config/:key/change-preview',input:proposed,output:z.json(),
    request:raw=>{const p=proposed.parse(raw);return {capability:'settings.preview_config_change',method:'POST',path:`/api/config/${encodeURIComponent(p.key)}/change-preview`,body:{value:p.value},write:false};}},
  {...policy,name:'settings.update_config',version:1,risk:'high-impact',recovery:'transactional-database-receipt-v1',
    description:'Review and save one editable non-credential Control Panel value with its existing validation, current source guard, actor/reason history and atomic recovery receipt. Operational settings can affect future jobs/messages or invalidate connections as their native descriptions explain. Null saves an explicit-unset tombstone. Does not reveal credentials, restore defaults or run a seed.',
    backend:'POST /api/config/:key',input:mutation,output:z.json(),
    preview:async(accessToken,raw)=>{
      const p=mutation.parse(raw),review=await preview(accessToken,'settings.update_config',p);
      return {summary:`Change ${review.before.label} (${p.key})`,before:review.before,change:{...review.change,reason:p.reason},guard:review,
        effects:[review.before.description??'The normal setting description and validation apply.',
          'Saves one explicit override with native actor/reason history. No seed, provider action or customer send is performed by this save.',
          'Existing jobs and integration workflows may react to the saved value on their next run. Changes to connection settings can suspend this connection.',
          'Null stores an explicit unset and suppresses environment/default fallbacks; it does not restore defaults.',
          'The reviewed source, native edit, history and encrypted recovery receipt are checked/committed together. Cache updates occur after commit.'],
        request:{capability:'settings.update_config',method:'POST',path:'/api/config/'+encodeURIComponent(p.key),body:{value:review.change.value,reason:p.reason,reviewedSourceHash:review.sourceHash},write:true}};
    },intent:(raw,review)=>({key:mutation.parse(raw).key,source:(review.guard as Review).sourceHash,value:(review.guard as Review).change.value})},
];
