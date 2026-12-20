import { createHash } from 'node:crypto';
import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import { COMPETITOR_CONFIG_KEY, COMPETITOR_SITES_KEY, COMPETITOR_TRIPADVISOR_WIDGET_PATH_KEY, DEFAULT_TRIPADVISOR_WIDGET_PATH, COMPETITOR_GYG_WIDGET_PATH_KEY, DEFAULT_GYG_WIDGET_PATH, DEFAULT_COMPETITOR_PLATFORM_SITES, DEFAULT_COMPETITOR_TRACKING, competitorPlatformPriority, parseCompetitorPlatformSites, parseCompetitorTracking, type CompetitorListing, type TrackedCompetitor } from '../config/competitorReviewConfig.js';
import CompetitorReviewSnapshot, { CompetitorReviewCheck } from '../models/CompetitorReviewSnapshot.js';
import ReviewPlatform from '../models/ReviewPlatform.js';
import AuditLog from '../models/AuditLog.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { fetchCompetitorListing, platformListingUrl } from './competitorReviewFetch.js';
import {fetchGoogleMapsAggregate,googleListingId} from './competitorGoogleMaps.js';
import {fetchTripAdvisorAggregate,tripAdvisorListing} from './competitorTripAdvisor.js';
import {fetchGetYourGuideAggregate,getYourGuideListing} from './competitorGetYourGuide.js';
import { competitorDay, competitorCheckSlot, parseListingAggregate, validateReviewAggregate, type ReviewAggregate } from './competitorReviewParser.js';
import logger from '../utils/logger.js';

export const competitorSourceKey = (id:string,l:CompetitorListing):string => createHash('sha256').update(JSON.stringify([id,l.platformId,l.url])).digest('hex');
export async function loadCompetitorTracking(){
  await refreshConfigCacheKeys([COMPETITOR_CONFIG_KEY,COMPETITOR_SITES_KEY,COMPETITOR_TRIPADVISOR_WIDGET_PATH_KEY,COMPETITOR_GYG_WIDGET_PATH_KEY,'COMPETITOR_REVIEW_TIMEOUT_MS','COMPETITOR_REVIEW_GOOGLE_TIMEOUT_MS','SERPAPI_API_KEY','SCHED_TZ']);
  return parseCompetitorTracking(getConfigValue(COMPETITOR_CONFIG_KEY) ?? DEFAULT_COMPETITOR_TRACKING);
}
export const competitorTimezone = ():string => String(getConfigValue('SCHED_TZ') || 'Europe/Warsaw');
const platformWebsite=(p:ReviewPlatform):string|null=>{
  if(p.platformUrl)return p.platformUrl;
  const sites=parseCompetitorPlatformSites(getConfigValue(COMPETITOR_SITES_KEY)??DEFAULT_COMPETITOR_PLATFORM_SITES);
  return sites[p.slug]??sites[p.sourceKey??'']??null;
};
export async function validateCompetitorPlatforms(value:unknown){
  const config=parseCompetitorTracking(value);
  const platforms=await ReviewPlatform.findAll();
  for(const c of config.competitors)for(const l of c.listings){
    const p=platforms.find(p=>p.id===l.platformId);if(!p)throw new Error('A selected review platform no longer exists.');
    if(l.method==='public-page'){
      platformListingUrl(l.url,platformWebsite(p));
      if(competitorPlatformPriority(p)===1)tripAdvisorListing(l.url);
      if(competitorPlatformPriority(p)===2)getYourGuideListing(l.url);
    }
    if(l.method==='google-maps'){
      if(competitorPlatformPriority(p)!==0)throw new Error('Google Maps collection is available only for the Google review platform.');
      googleListingId(l.url);
    }
  }
  return config;
}
type Source={competitor:TrackedCompetitor;listing:CompetitorListing;platform:ReviewPlatform;key:string};
async function currentSources(){
  const config=await loadCompetitorTracking(),platforms=await ReviewPlatform.findAll({order:[['name','ASC']]});
  platforms.sort((a,b)=>competitorPlatformPriority(a)-competitorPlatformPriority(b)||a.name.localeCompare(b.name));
  const sources:Source[]=[];
  for(const competitor of config.competitors)for(const listing of competitor.listings){
    const platform=platforms.find(p=>p.id===listing.platformId);
    if(platform)sources.push({competitor,listing,platform,key:competitorSourceKey(competitor.id,listing)});
  }
  sources.sort((a,b)=>competitorPlatformPriority(a.platform)-competitorPlatformPriority(b.platform));
  return {config,platforms,sources};
}

export async function competitorOverview(days:number){
  const {config,platforms,sources}=await currentSources();
  const today=competitorDay(new Date(),competitorTimezone());
  const end=new Date(today+'T12:00:00Z');end.setUTCDate(end.getUTCDate()-days+1);const start=end.toISOString().slice(0,10);
  const keys=sources.map(s=>s.key);
  const [history,latest,checks]=keys.length?await Promise.all([
    CompetitorReviewSnapshot.findAll({where:{sourceKey:{[Op.in]:keys},snapshotDate:{[Op.between]:[start,today]}},order:[['snapshotDate','ASC']]}),
    // One latest value per source, including values older than the chart window.
    sequelize.query(`SELECT DISTINCT ON (source_key) source_key,to_char(snapshot_date,'YYYY-MM-DD') AS snapshot_date,review_count,rating,rating_max,method,observed_at FROM competitor_review_snapshots WHERE source_key IN (:keys) ORDER BY source_key,snapshot_date DESC`,{replacements:{keys}}),
    CompetitorReviewCheck.findAll({where:{sourceKey:{[Op.in]:keys}}}),
  ]):[[],[[]],[]];
  const currentRows=(latest[0]??[]) as Array<Record<string,unknown>>;
  const yesterdayDate=new Date(today+'T12:00:00Z');yesterdayDate.setUTCDate(yesterdayDate.getUTCDate()-1);const yesterday=yesterdayDate.toISOString().slice(0,10);
  return {config,today,start,timeZone:competitorTimezone(),schedule:competitorCheckSlot(new Date(),competitorTimezone(),config.checksPerDay,config.hour).times,running:syncRunning,
    platforms:platforms.map(p=>({id:p.id,name:p.name,slug:p.slug,isActive:p.isActive,platformUrl:platformWebsite(p)})),
    sources:sources.map(s=>{
      const recent=currentRows.find(r=>r.source_key===s.key),check=checks.find(c=>c.sourceKey===s.key);
      const current=history.find(h=>h.sourceKey===s.key&&h.snapshotDate===today),previous=history.find(h=>h.sourceKey===s.key&&h.snapshotDate===yesterday);
      return {key:s.key,competitorId:s.competitor.id,platformId:s.platform.id,url:s.listing.url,label:s.listing.label,enabled:s.competitor.enabled&&s.listing.enabled&&s.platform.isActive,
        latest:recent?{date:String(recent.snapshot_date).slice(0,10),reviewCount:Number(recent.review_count),rating:recent.rating==null?null:Number(recent.rating),ratingMax:Number(recent.rating_max),method:recent.method,observedAt:recent.observed_at}:null,
        dailyChange:current&&previous?current.reviewCount-previous.reviewCount:null,
        check:check?{status:check.status,checkedAt:check.checkedAt,error:check.error}:null};
    }),
    snapshots:history.map(h=>({sourceKey:h.sourceKey,date:h.snapshotDate,reviewCount:h.reviewCount,rating:h.rating===null?null:Number(h.rating),ratingMax:Number(h.ratingMax),method:h.method,observedAt:h.observedAt})),
  };
}
async function storeObservation(source:Source,aggregate:ReviewAggregate,method:CompetitorListing['method'],actorId:number|null,reason:string|null,slotKey:string){
  await sequelize.transaction(async transaction=>{
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))',{replacements:{key:'competitor-write:'+source.key},transaction});
    const now=new Date(),date=competitorDay(now,competitorTimezone());
    const previous=await CompetitorReviewSnapshot.findOne({where:{sourceKey:source.key,snapshotDate:date},transaction});
    if(method!=='manual'&&previous?.method==='manual'){
      const check=await CompetitorReviewCheck.findByPk(source.key,{transaction});
      if(check?.slotKey===slotKey)return; // Preserve a manual correction against an already in-flight check in this slot.
    }
    const values={sourceKey:source.key,snapshotDate:date,competitorId:source.competitor.id,platformId:source.platform.id,listingUrl:source.listing.url,reviewCount:aggregate.reviewCount,rating:aggregate.rating,ratingMax:aggregate.ratingMax,method,observedAt:now};
    await CompetitorReviewSnapshot.upsert(values,{transaction});
    await CompetitorReviewCheck.upsert({sourceKey:source.key,checkedAt:now,status:'success',slotKey,error:null},{transaction});
    const collector=method!=='public-page'?{}:competitorPlatformPriority(source.platform)===1
      ?{collector:'tripadvisor-rating-widget',locationId:tripAdvisorListing(source.listing.url).locationId,scope:'overall-listing'}
      :competitorPlatformPriority(source.platform)===2?{collector:'getyourguide-activity-widget',activityId:getYourGuideListing(source.listing.url).activityId,scope:'overall-activity'}:{};
    await AuditLog.create({actorId,action:'competitor-review.observed',entity:'competitor-review',entityId:source.key,metaJson:{date,method,reason,...collector,previous:previous?{reviewCount:previous.reviewCount,rating:previous.rating}:null,reviewCount:aggregate.reviewCount,rating:aggregate.rating,ratingMax:aggregate.ratingMax}},{transaction});
  });
}
export async function recordCompetitorObservation(key:string,value:Record<string,unknown>,actorId:number){
  const {sources,config}=await currentSources(),source=sources.find(s=>s.key===key);
  if(!source)throw new Error('The listing configuration changed. Refresh and try again.');
  if(typeof value.reason!=='string'||value.reason.trim().length<5||value.reason.length>1000)throw new Error('Provide a reason or observation note (5–1000 characters).');
  await storeObservation(source,validateReviewAggregate(value),'manual',actorId,value.reason.trim(),competitorCheckSlot(new Date(),competitorTimezone(),config.checksPerDay,config.hour).key);
}

let syncRunning=false;
export function queueCompetitorChecks(actorId:number|null,scheduled=false,sourceKey?:string):boolean{
  if(syncRunning)return false;
  syncRunning=true;
  void runCompetitorChecks(actorId,scheduled,sourceKey).catch(error=>logger.error('[competitors] Check run failed',{message:error instanceof Error?error.message:'Unknown error'})).finally(()=>{syncRunning=false;});
  return true;
}
export async function runCompetitorChecks(actorId:number|null,scheduled=false,sourceKey?:string):Promise<void>{
  const {config,sources}=await currentSources();
  if(!config.enabled)return;
  const timeout=Number(getConfigValue('COMPETITOR_REVIEW_TIMEOUT_MS')||12000);
  for(const source of sources){
    if(sourceKey&&source.key!==sourceKey)continue;
    if(!source.competitor.enabled||!source.listing.enabled||!source.platform.isActive||source.listing.method==='manual')continue;
    await sequelize.transaction(async transaction=>{
      const [locks]=await sequelize.query('SELECT pg_try_advisory_xact_lock(hashtext(:key)) AS locked',{replacements:{key:'competitor-fetch:'+source.key},transaction});
      if(!(locks as Array<{locked:boolean}>)[0]?.locked)return;
      const last=await CompetitorReviewCheck.findByPk(source.key,{transaction});
      const slot=competitorCheckSlot(new Date(),competitorTimezone(),config.checksPerDay,config.hour).key;
      if(scheduled&&last?.slotKey===slot)return;
      if(!scheduled&&last&&Date.now()-last.checkedAt.getTime()<60000)return;
      try{
        let aggregate:ReviewAggregate;
        if(source.listing.method==='google-maps'){
          if(competitorPlatformPriority(source.platform)!==0)throw new Error('Google Maps collection is available only for the Google review platform.');
          aggregate=await fetchGoogleMapsAggregate(source.listing.url,source.listing.label,String(getConfigValue('SERPAPI_API_KEY')??''),Number(getConfigValue('COMPETITOR_REVIEW_GOOGLE_TIMEOUT_MS')||45000));
        }else if(competitorPlatformPriority(source.platform)===1){
          aggregate=await fetchTripAdvisorAggregate(source.listing.url,source.listing.label,timeout,String(getConfigValue(COMPETITOR_TRIPADVISOR_WIDGET_PATH_KEY)??DEFAULT_TRIPADVISOR_WIDGET_PATH));
        }else if(competitorPlatformPriority(source.platform)===2){
          aggregate=await fetchGetYourGuideAggregate(source.listing.url,source.listing.label,timeout,String(getConfigValue(COMPETITOR_GYG_WIDGET_PATH_KEY)??DEFAULT_GYG_WIDGET_PATH));
        }else{
          const html=await fetchCompetitorListing(source.listing.url,platformWebsite(source.platform),timeout);
          aggregate=parseListingAggregate(html,source.listing.url,source.listing.label);
        }
        // The separate write transaction keeps network work out of snapshot/audit row locks.
        await storeObservation(source,aggregate,source.listing.method,actorId,null,slot);
      }catch(error){
        const message=error instanceof Error?error.message:'The platform could not be checked.';
        await CompetitorReviewCheck.upsert({sourceKey:source.key,checkedAt:new Date(),status:'failed',slotKey:slot,error:message.slice(0,400)},{transaction});
        await AuditLog.create({actorId,action:'competitor-review.failed',entity:'competitor-review',entityId:source.key,metaJson:{slot,competitorId:source.competitor.id,platformId:source.platform.id,url:source.listing.url,error:message.slice(0,400)}},{transaction});
      }
    });
  }
}
