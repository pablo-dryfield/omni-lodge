import {createHmac} from 'node:crypto';
import {META_API_FEATURES,type MetaCredential} from '../config/metaApiFeatures.js';
import type {MetaApiConfig} from '../config/metaApiConfig.js';
import {MetaApiError,type MetaApiRequest,sanitizeMetaValue} from './metaApiPolicy.js';
import {validateReelUploadBody,assertReelFileBinding,openReelFile,type MetaReelFile} from './metaReelUpload.js';
import logger from '../utils/logger.js';
export type MetaTransportResult={httpStatus:number|null;data:unknown;errorCode:string|null;message:string|null;uncertain:boolean};
export function metaCredential(c:MetaApiConfig,kind:MetaCredential):string{
  if(kind==='public')return '';
  const token=kind==='app'?c.appId&&c.appSecret?`${c.appId}|${c.appSecret}`:'':c.tokens[kind];
  if(!token)throw new MetaApiError(409,`Configure or authorize the ${kind} credential first.`,'not_connected');return token;
}
export function metaSecrets(c:MetaApiConfig):string[]{return [c.appSecret,c.threadsAppSecret,c.instagramAppSecret,c.webhookVerifyToken,...Object.values(c.tokens),`${c.appId}|${c.appSecret}`].filter(s=>s.length>=16);}
export async function boundedMetaJson(response:Response,maxBytes=8*1024*1024):Promise<unknown>{
  if(response.status===204)return {success:true};
  const reader=response.body?.getReader();if(!reader)throw new Error('Empty response');const parts:Uint8Array[]=[];let total=0;
  for(;;){const part=await reader.read();if(part.done)break;total+=part.value.byteLength;if(total>maxBytes){await reader.cancel();throw new Error('Response too large');}parts.push(part.value);}
  return JSON.parse(Buffer.concat(parts).toString('utf8'));
}
export async function performMetaGraphRequest(c:MetaApiConfig,r:MetaApiRequest,fetchImpl:typeof fetch=fetch,reelFile?:MetaReelFile):Promise<MetaTransportResult>{
  const feature=META_API_FEATURES.find(f=>f.id===r.feature)!;
  if(feature.host==='mcp'){const {performMetaMcpRequest}=await import('./metaApiMcpService.js');return performMetaMcpRequest(c,r,fetchImpl);}
  const threadsEmbed=r.feature==='embeds'&&r.path==='threads_oembed';
  const token=metaCredential(c,r.credential);const host=r.credential==='instagram'?'graph.instagram.com':feature.host==='threads'||threadsEmbed?'graph.threads.com':'graph.facebook.com';
  const reelUpload=r.feature==='pages'&&r.presetId==='upload-reel-file';
  if(reelUpload&&(r.credential!=='page'||r.method!=='POST'||!/^\d{1,40}\/upload$/.test(r.path)||r.assetId!==c.pageId||Object.keys(r.query).length))throw new MetaApiError(400,'Invalid Page Reel upload.');
  if(reelUpload)validateReelUploadBody(r.body);
  assertReelFileBinding(r,reelFile);
  const version=feature.host==='threads'||threadsEmbed?c.threadsVersion:c.version;const url=new URL(`https://${host}/${version}/${threadsEmbed?'oembed':r.path}`);
  if(reelUpload){url.hostname='rupload.facebook.com';url.pathname=`/video-upload/${c.version}/${r.path.split('/')[0]}`;}
  for(const [key,value] of Object.entries(r.query))url.searchParams.set(key,value);
  if(!reelUpload&&token&&host==='graph.facebook.com'&&c.appSecret)url.searchParams.set('appsecret_proof',createHmac('sha256',c.appSecret).update(token).digest('hex'));
  let response:Response;let data:unknown;
  let binary:Awaited<ReturnType<typeof openReelFile>>|undefined;
  if(reelUpload&&r.body.upload_mode==='binary'){
    try{binary=await openReelFile(r,reelFile!);}catch{return {httpStatus:null,data:null,errorCode:'invalid_upload',message:'The private video no longer matches the approved upload.',uncertain:false};}
  }
  try{
    response=await fetchImpl(url,{method:r.method,headers:binary?{Authorization:`OAuth ${token}`,offset:'0',file_size:String(r.body.file_size),'Content-Length':String(r.body.file_size),'Content-Type':'application/octet-stream'}:reelUpload?{Authorization:`OAuth ${token}`,file_url:String(r.body.file_url)}:{...(token?{Authorization:`Bearer ${token}`} : {}),...(r.method!=='GET'?{'Content-Type':'application/x-www-form-urlencoded'}:{})},
      ...(binary?{body:binary.stream as unknown as BodyInit,duplex:'half'}:{}),
      ...(!reelUpload&&r.method!=='GET'?{body:new URLSearchParams(Object.entries(r.body).map(([k,v])=>[k,k==='children'&&Array.isArray(v)?v.join(','):typeof v==='string'?v:JSON.stringify(v)]))}:{}),redirect:'error',signal:AbortSignal.timeout(c.timeoutMs??30000)});
    data=await boundedMetaJson(response);
  }catch{return {httpStatus:null,data:null,errorCode:'transport',message:r.method==='GET'?'The provider request did not complete.':'The provider outcome is uncertain. Check Meta before preparing another write.',uncertain:r.method!=='GET'};}finally{await binary?.close().catch(()=>logger.warn('[meta-api] Private Reel file cleanup needs attention.'));}
  const error=data&&typeof data==='object'?(data as Record<string,unknown>).error:undefined;
  const e=error&&typeof error==='object'?error as Record<string,unknown>:{};
  const failed=!response.ok||Boolean(error);
  return {httpStatus:response.status,data,errorCode:failed?String(e.code??response.status):null,
    message:failed?String(sanitizeMetaValue(String(e.message??'Meta rejected this request.'),metaSecrets(c))).slice(0,2000):null,uncertain:r.method!=='GET'&&response.status>=500};
}
