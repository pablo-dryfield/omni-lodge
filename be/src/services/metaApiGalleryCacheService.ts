import {MetaApiState} from '../models/MetaApi.js';
import {getConfigValue,refreshConfigCacheKeys} from './configService.js';
import {cacheJsonPost} from './storefrontCacheRefreshHttp.js';
import {CACHE_REFRESH_ZONE} from '../config/storefrontCacheRefreshConfig.js';
import {MetaApiError} from './metaApiPolicy.js';
import {metaAudit} from './metaApiControlService.js';

export function ktkGalleryCachePlan(environment:unknown){
  if(!['staging','production'].includes(String(environment)))throw new MetaApiError(400,'Select staging or production.');
  const path=environment==='staging'?'/staging/gallery':'/gallery';
  const files:Array<string|{url:string;headers:{'CF-Device-Type':string}}>=[];
  for(const host of ['krawlthroughkrakow.com','www.krawlthroughkrakow.com'])for(const slash of ['','/']){
    const url=`https://${host}${path}${slash}`;files.push(url);
    for(const device of ['desktop','mobile','tablet'])files.push({url,headers:{'CF-Device-Type':device}});
  }
  return {files};
}
/** Fixed KTK Gallery URLs only. Uses the existing encrypted cache token; never retries a request. */
export async function purgeKtkGalleryCache(environment:unknown,requestId:unknown,actorId:number,confirmed:unknown,post:typeof cacheJsonPost=cacheJsonPost){
  const plan=ktkGalleryCachePlan(environment);
  if(confirmed!==true||typeof requestId!=='string'||!/^([a-f0-9]{8}-)([a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(requestId))throw new MetaApiError(400,'Confirm this cache plan with a unique request ID.');
  const id=`gallery-cache:${requestId}`;const existing=await MetaApiState.findByPk(id);
  if(existing){if(existing.data.actorId!==actorId||existing.data.environment!==environment)throw new MetaApiError(409,'This request ID belongs to another action.');return existing.data;}
  await refreshConfigCacheKeys(['STOREFRONT_CACHE_CLOUDFLARE_TOKEN']);const token=String(getConfigValue('STOREFRONT_CACHE_CLOUDFLARE_TOKEN')??'').trim();
  if(!token)throw new MetaApiError(409,'Configure the existing KTK Cloudflare cache purge token first.');
  const state=await MetaApiState.create({id,data:{actorId,environment,status:'running',requestedAt:new Date().toISOString(),plan}});
  let status='uncertain',httpStatus:number|null=null;
  try{
    const result=await post(`https://api.cloudflare.com/client/v4/zones/${CACHE_REFRESH_ZONE}/purge_cache`,JSON.stringify(plan),{Authorization:`Bearer ${token}`});httpStatus=result.status;
    status=result.status===200&&result.body?.success===true?'completed':result.status>=400&&result.status<500?'failed':'uncertain';
  }catch{/* Outcome remains uncertain; an identical request ID cannot issue another purge. */}
  const data={...state.data,status,httpStatus,completedAt:new Date().toISOString()};await state.update({data});
  await metaAudit(actorId,'gallery-cache-purge',requestId,{environment,status,httpStatus});return data;
}
