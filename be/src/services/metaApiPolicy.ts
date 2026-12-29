import {createHash} from 'node:crypto';
import {META_API_FEATURES,type MetaCredential,type MetaFeatureId} from '../config/metaApiFeatures.js';
import {metaResourceHost} from '../config/metaApiPermissions.js';
export class MetaApiError extends Error{constructor(public status:number,message:string,public code='invalid_request'){super(message);}}
export type MetaApiRequest={feature:MetaFeatureId;credential:MetaCredential;method:'GET'|'POST'|'DELETE';path:string;assetId:string;query:Record<string,string>;body:Record<string,unknown>;reason:string;presetId:string|null};
const SECRET_KEY=/(?:token|secret|password|authorization|cookie|stream_url|secure_stream_url|stream_key)/i;
export function sanitizeMetaValue(value:unknown,secrets:string[]=[]):unknown{
  if(Array.isArray(value))return value.map(v=>sanitizeMetaValue(v,secrets));
  if(value&&typeof value==='object')return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,SECRET_KEY.test(k)?'[REDACTED]':sanitizeMetaValue(v,secrets)]));
  if(typeof value==='string'){
    let text=value;for(const secret of secrets.filter(s=>s.length>=16))text=text.split(secret).join('[REDACTED]');
    return text.replace(/EAA[A-Za-z0-9_-]{20,}/g,'[REDACTED_TOKEN]').replace(/([?&](?:access_token|appsecret_proof|client_secret)=)[^&\s"<>]+/gi,'$1[REDACTED]');
  }
  return value;
}
function safeValue(v:unknown,depth:number):unknown{
  if(depth>12)throw new MetaApiError(400,'Request JSON is nested too deeply.');
  if(Array.isArray(v)){if(v.length>1000)throw new MetaApiError(400,'Request arrays are too large.');return v.map(x=>safeValue(x,depth+1));}
  if(v&&typeof v==='object')return safeObject(v,depth);
  if(['string','number','boolean'].includes(typeof v)||v===null){if(typeof v==='number'&&!Number.isFinite(v))throw new MetaApiError(400,'Invalid number.');return v;}
  throw new MetaApiError(400,'Unsupported request value.');
}
function safeObject(value:unknown,depth=0):Record<string,unknown>{
  if(!value||typeof value!=='object'||Array.isArray(value)||depth>12)throw new MetaApiError(400,'Enter a bounded JSON object.');
  const result:Record<string,unknown>=Object.create(null);
  for(const [key,v] of Object.entries(value)){
    if(['__proto__','constructor','prototype'].includes(key)||SECRET_KEY.test(key))throw new MetaApiError(400,'Credentials and protected fields must stay in server-side connection settings.');
    result[key]=safeValue(v,depth+1);
  }
  if(JSON.stringify(result).length>60000)throw new MetaApiError(400,'API request is too large.');return result;
}
export function parseMetaRequest(input:unknown):MetaApiRequest{
  const b=input as Record<string,unknown>;
  if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).some(k=>!['feature','credential','method','path','assetId','query','body','reason','presetId'].includes(k)))throw new MetaApiError(400,'Invalid Meta API request.');
  const feature=META_API_FEATURES.find(f=>f.id===b.feature);if(!feature)throw new MetaApiError(400,'Choose an enabled Meta use case.');
  const credential=String(b.credential??feature.credential) as MetaCredential;
  if(!['user','page','system','instagram','threads','app','public'].includes(credential))throw new MetaApiError(400,'Choose a configured credential type.');
  if(credential==='public'&&feature.id!=='embeds')throw new MetaApiError(400,'Tokenless requests are limited to official public embeds.');
  if(feature.host==='threads'&&credential!=='threads'||feature.host==='mcp'&&credential!=='user'&&credential!=='system'||feature.host==='facebook'&&credential==='threads'||feature.id!=='instagram'&&credential==='instagram')throw new MetaApiError(400,'This credential does not match the API host.');
  if(!['GET','POST','DELETE'].includes(String(b.method)))throw new MetaApiError(400,'Unsupported API method.');
  const path=typeof b.path==='string'?b.path.trim().replace(/^\//,''):'';
  if(!path||path.length>500||!path.split('/').every(s=>/^[A-Za-z0-9_-]{1,120}$/.test(s))||path.split('/').some(s=>/^(?:oauth|access_tokens|debug_token|permissions)$/i.test(s)))throw new MetaApiError(400,'Use a relative Graph resource path. Authentication and permission administration use their separate controls.');
  const assetId=String(b.assetId??'');if(!/^(?:act_)?\d{1,40}$/.test(assetId)&&assetId!=='me')throw new MetaApiError(400,'Choose an authorized parent asset.');
  if(credential==='app'&&feature.id!=='embeds')throw new MetaApiError(400,'App credentials are limited to official embeds.');
  const queryRaw=safeObject(b.query??{});const query:Record<string,string>={};
  for(const [k,v] of Object.entries(queryRaw)){
    if(typeof v!=='string'&&typeof v!=='number'&&typeof v!=='boolean')throw new MetaApiError(400,'Query values must be text, numbers or booleans.');
    const text=String(v);if(text.length>8000||/(?:token|secret|password|authorization|cookie)/i.test(text)&&k==='fields')throw new MetaApiError(400,'Protected fields are not available in the API workbench.');query[k]=text;
  }
  if(JSON.stringify(query).length>14000)throw new MetaApiError(400,'Query parameters are too large.');
  if(query.limit&&(!/^\d+$/.test(query.limit)||Number(query.limit)<1||Number(query.limit)>1000))throw new MetaApiError(400,'Choose an API page size between 1 and 1,000.');
  const body=safeObject(b.body??{});if(b.method==='GET'&&Object.keys(body).length)throw new MetaApiError(400,'GET requests cannot include a request body.');
  const reason=typeof b.reason==='string'?b.reason.trim():'';if(reason.length>500||b.method!=='GET'&&!reason)throw new MetaApiError(400,'A short reason is required for API writes.');
  const presetId=b.presetId==null?null:String(b.presetId);if(presetId&&!feature.presets.some(p=>p.id===presetId))throw new MetaApiError(400,'Unknown API preset.');
  if(feature.host==='mcp'&&(path!=='tools'||!['GET','POST'].includes(String(b.method))||b.method==='POST'&&(typeof body.name!=='string'||!/^[A-Za-z0-9_.-]{1,120}$/.test(body.name)||!body.arguments||typeof body.arguments!=='object'||Array.isArray(body.arguments))))throw new MetaApiError(400,'Choose an official MCP tool and JSON arguments.');
  if(feature.id==='embeds'){
    if(b.method!=='GET'||!['instagram_oembed','oembed_post','oembed_video','threads_oembed'].includes(path))throw new MetaApiError(400,'Embeds support presentation-only reads.');
    const hosts=path==='threads_oembed'?['www.threads.com','threads.com','www.threads.net','threads.net']:path==='instagram_oembed'?['www.instagram.com','instagram.com']:['www.facebook.com','facebook.com'];
    try{const u=new URL(query.url);if(u.protocol!=='https:'||u.username||u.password||!hosts.includes(u.hostname))throw new Error();}catch{throw new MetaApiError(400,'Enter a public post URL for the selected embed platform.');}
  }
  return {feature:feature.id,credential,method:b.method as MetaApiRequest['method'],path,assetId,query,body,reason,presetId};
}
function canonical(value:unknown):unknown{
  if(Array.isArray(value))return value.map(canonical);
  if(value&&typeof value==='object')return Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical((value as Record<string,unknown>)[k])]));
  return value;
}
/** Hash the external effect, not editable UI labels, reasons or credential names. */
export const metaRequestEffectHost=(request:Pick<MetaApiRequest,'feature'|'presetId'|'credential'>)=>request.feature==='pages'&&request.presetId==='upload-reel-file'?'facebook-reel-upload':metaResourceHost(request);
export function metaRequestDigest(request:MetaApiRequest):string{
  const host=metaRequestEffectHost(request);
  return createHash('sha256').update(JSON.stringify(canonical({host,method:request.method,path:request.path,query:request.query,body:request.body}))).digest('hex');
}
