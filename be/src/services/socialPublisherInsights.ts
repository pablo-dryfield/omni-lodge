import {MetaApiResource} from '../models/MetaApi.js';
import {readMetaApiConfig} from '../config/metaApiConfig.js';
import {readSocialPublisherConfig} from '../config/socialPublisherConfig.js';
import type {AuthenticatedRequest} from '../types/AuthenticatedRequest.js';
import {assertPublisherAccess,loadPublication,publisherRows,publisherSnapshot,type Publication} from './socialPublisherService.js';
import {publisherRead,attachPublishedLink,reconcilePublicationAcknowledgement} from './socialPublisherWorker.js';
import {metaAudit} from './metaApiControlService.js';
import {resolvePublisherTarget} from './socialPublisherTarget.js';
import {publicationPermalink} from './socialPublisherPlan.js';
import type {PublisherPlatform} from './socialPublisherPolicy.js';
import HttpError from '../errors/HttpError.js';
type Metrics={views:number|null;reach:number|null;interactions:number|null;likes:number|null;comments:number|null;reactions:number|null;shares:number|null;replies:number|null;reposts:number|null;quotes:number|null};
type Observation={id:string;observed_at:string;metrics:Metrics;error:string|null};
const count=(value:unknown)=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:null;
export function publicationInsightMetrics(media:Record<string,any>|null,insights:Record<string,any>|null,platform:PublisherPlatform='instagram'):Metrics{
  const metrics:Metrics={views:null,reach:null,interactions:null,likes:count(media?.like_count),comments:count(platform==='facebook'?media?.comments?.summary?.total_count:media?.comments_count),reactions:count(media?.reactions?.summary?.total_count),shares:count(media?.shares?.count),replies:null,reposts:null,quotes:null};
  const names:Record<string,keyof Metrics>={views:'views',reach:'reach',total_interactions:'interactions',likes:'likes',replies:'replies',reposts:'reposts',quotes:'quotes'};
  for(const entry of Array.isArray(insights?.data)?insights.data:[]){
    const key=names[entry?.name];if(key)metrics[key]=count(entry.total_value?.value??entry.values?.[0]?.value);
  }
  return metrics;
}
async function savedInsights(id:string){return publisherRows<Observation>('SELECT id,observed_at,metrics,error FROM social_media_publication_insights WHERE publication_id=:id ORDER BY observed_at DESC,id DESC LIMIT 50',{id});}
async function refresh(job:Publication,observerId:number|null){
  const cfg=await readSocialPublisherConfig(),api=await readMetaApiConfig(),snapshot=publisherSnapshot(job),target=await resolvePublisherTarget(api,job.platform);
  if(job.status!=='published'||!job.provider_media_id)throw new HttpError(409,'Insights become available after Meta acknowledges publication.');
  if(target.accountId!==snapshot.accountId)throw new HttpError(409,'Reconnect the account that owns this publication.');
  const claimed=await publisherRows(`UPDATE social_media_publications SET insights_after=now()+make_interval(mins=>:minutes),updated_at=now()
    WHERE id=:id AND (insights_after IS NULL OR insights_after<=now()) RETURNING id`,{id:job.id,minutes:cfg.insightMinutes});
  if(!claimed.length)return {cached:true};
  // This ID came from a verified publish acknowledgement, not from caller input.
  // Refresh only its own current-account provenance after ordinary API history
  // retention expires; no arbitrary foreign media IDs are introduced.
  await MetaApiResource.upsert({host:target.host,assetId:target.assetId,resourceId:job.provider_media_id,seenAt:new Date()});
  let media:Record<string,any>|null=null,insights:Record<string,any>|null=null;const errors:string[]=[];
  try{
    const data=await publisherRead(api,job.provider_media_id,{fields:job.platform==='facebook'?'id,permalink_url,created_time,reactions.limit(0).summary(true),comments.limit(0).summary(true),shares':job.platform==='threads'?'id,permalink,timestamp':'id,permalink,media_type,media_product_type,timestamp,like_count,comments_count'},job.platform==='facebook'?'post-details':'media-details',undefined,job.platform);
    if(data.id!==job.provider_media_id)throw new Error('Instagram returned a different media identifier.');media=data;
    const link=publicationPermalink(job.platform,data.permalink??data.permalink_url);if(link)await attachPublishedLink(job.id,link);
  }catch(error){errors.push(error instanceof Error?error.message:'Media details unavailable.');}
  if(job.platform!=='facebook')try{insights=await publisherRead(api,`${job.provider_media_id}/insights`,{metric:job.platform==='threads'?'views,likes,replies,reposts,quotes':'views,reach,total_interactions'},'insights',undefined,job.platform);}
  catch(error){errors.push(error instanceof Error?error.message:'Provider insights unavailable.');}
  const metrics=publicationInsightMetrics(media,insights,job.platform),error=errors.length?errors.join(' ').slice(0,1000):null;
  await publisherRows(`INSERT INTO social_media_publication_insights(publication_id,metrics,error) VALUES(:id,CAST(:metrics AS jsonb),:error) RETURNING id`,{id:job.id,metrics:JSON.stringify(metrics),error});
  await metaAudit(observerId,'planner-insights-refreshed',job.id,{available:Object.values(metrics).some(v=>v!==null),partial:errors.length>0});
  return {cached:false};
}
export async function publicationInsights(req:AuthenticatedRequest,id:string,doRefresh=false){
  const {actorId}=await assertPublisherAccess(req),job=await reconcilePublicationAcknowledgement(id,actorId);
  const result=doRefresh?await refresh(job,actorId):{cached:true};
  return {...result,rows:(await savedInsights(id)).map(row=>({id:row.id,observedAt:row.observed_at,metrics:row.metrics,error:row.error}))};
}
export async function refreshPublishedInsights(){
  const cfg=await readSocialPublisherConfig();if(!cfg.enabled||process.env.DISABLE_BACKGROUND_JOBS==='true')return;
  const api=await readMetaApiConfig();
  const accounts:string[]=[];for(const platform of ['instagram','facebook','threads'] as const){try{accounts.push((await resolvePublisherTarget(api,platform)).accountId);}catch{/* Only connected accounts are polled. */}}
  if(!accounts.length)return;
  const jobs=await publisherRows<Publication>(`SELECT * FROM social_media_publications WHERE status='published' AND account_id IN(:accounts)
    AND (insights_after IS NULL OR insights_after<=now()) ORDER BY insights_after NULLS FIRST,updated_at,id LIMIT :batch`,{accounts,batch:cfg.batch});
  for(const job of jobs){
    try{await refresh(job,null);}catch{/* Permission/provider errors never trigger a publication attempt. */}
  }
}
