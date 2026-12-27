import {randomUUID} from 'node:crypto';
import {Op,type Transaction} from 'sequelize';
import sequelize from '../config/database.js';
import {readSocialGalleryConfig,type SocialGalleryConfig} from '../config/socialGalleryConfig.js';
import {SocialGalleryMedia,SocialGallerySource,type GallerySourceState} from '../models/SocialGallery.js';
import AuditLog from '../models/AuditLog.js';
import {GalleryProviderError,SocialGalleryMetaClient} from './socialGalleryMetaClient.js';
import {SocialGalleryError} from './socialGalleryPolicy.js';

type Client=Pick<SocialGalleryMetaClient,'profile'|'tokenHealth'|'mediaPage'>;
export const isGalleryConfigured=(c:SocialGalleryConfig):boolean=>/^\d{1,40}$/.test(c.accountId)&&/^\d{1,40}$/.test(c.appId)&&c.token.length>=32&&/^[a-fA-F0-9]{32}$/.test(c.appSecret);
export async function galleryAudit(actorId:number|null,action:string,entityId:string,metaJson:Record<string,unknown>,transaction?:Transaction):Promise<void>{
  await AuditLog.create({actorId,action:`social-gallery.${action}`,entity:'social-gallery',entityId,metaJson},{transaction});
}
export async function sourceForGallery(accountId:string):Promise<SocialGallerySource>{
  const [source]=await SocialGallerySource.findOrCreate({where:{id:accountId},defaults:{id:accountId,state:{},leaseOwner:null,leaseUntil:null}});return source;
}
export async function getGalleryStatus(){
  const c=await readSocialGalleryConfig();
  const source=/^\d{1,40}$/.test(c.accountId)?await SocialGallerySource.findByPk(c.accountId):null;
  const state=source?.state??{};
  const counts=source?await SocialGalleryMedia.count({where:{accountId:c.accountId,available:true}}):0;
  return {enabled:c.enabled,configured:isGalleryConfigured(c),accountId:c.accountId||null,profile:state.profile??null,
    lastSuccessAt:state.lastSuccessAt??null,lastAttemptAt:state.lastAttemptAt??null,error:state.error??null,nextAttemptAt:state.nextAttemptAt??null,
    syncing:Boolean(source?.leaseUntil&&source.leaseUntil.getTime()>Date.now()),incomplete:Boolean(state.runId),scannedCount:state.scannedCount??0,
    importedCount:counts,token:state.token??null,embedsEnabled:c.embedsEnabled,intervalMinutes:c.intervalMinutes,
    publicCacheSeconds:c.publicCacheSeconds,maxStaleHours:c.maxStaleHours};
}
export async function checkGalleryConnection(actorId:number|null){
  const c=await readSocialGalleryConfig();if(!isGalleryConfigured(c))throw new SocialGalleryError(409,'Configure the Instagram gallery connection in Control Panel first.');
  const client=new SocialGalleryMetaClient(c);
  try{
    const health=await client.tokenHealth(),profile=await client.profile();const source=await sourceForGallery(c.accountId);
    await sequelize.transaction(async transaction=>{
      const locked=await SocialGallerySource.findByPk(source.id,{transaction,lock:transaction.LOCK.UPDATE});
      if(!locked)throw new SocialGalleryError(409,'Connection changed.');
      await locked.update({state:{...locked.state,profile,token:{isValid:health.isValid,expiresAt:health.expiresAt,dataAccessExpiresAt:health.dataAccessExpiresAt},error:null}},{transaction});
      await galleryAudit(actorId,'connection-checked',c.accountId,{scopes:health.scopes,expiresAt:health.expiresAt,dataAccessExpiresAt:health.dataAccessExpiresAt},transaction);
    });
    return {profile,token:health};
  }catch(error){
    if(error instanceof GalleryProviderError){
      const source=await sourceForGallery(c.accountId);
      await sequelize.transaction(async transaction=>{
        const row=await SocialGallerySource.findByPk(source.id,{transaction,lock:transaction.LOCK.UPDATE});
        if(row)await row.update({state:{...row.state,error:{code:error.code,at:new Date().toISOString()}}},{transaction});
      });
      throw new SocialGalleryError(502,`Instagram connection check failed: ${error.code.replace(/_/g,' ')}.`);
    }
    throw error;
  }
}
export async function runGallerySync(options:{force?:boolean;actorId?:number|null;client?:Client;config?:SocialGalleryConfig}={}):Promise<{status:string;scanned?:number}>{
  const c=options.config??await readSocialGalleryConfig();
  if(!c.enabled||!isGalleryConfigured(c))return {status:'disabled'};
  const source=await sourceForGallery(c.accountId);const now=new Date();const owner=randomUUID();
  const state=source.state;
  const retry=Date.parse(state.nextAttemptAt??'');
  if(Number.isFinite(retry)&&retry>now.getTime()&&(!options.force||state.error?.code==='rate_limit'))return {status:'cooldown'};
  if(!options.force&&!state.runId&&!state.requestedAt&&state.lastSuccessAt&&now.getTime()-Date.parse(state.lastSuccessAt)<c.intervalMinutes*60000)return {status:'not_due'};
  const [claimed]=await SocialGallerySource.update({leaseOwner:owner,leaseUntil:new Date(now.getTime()+120000)},
    {where:{id:c.accountId,[Op.or]:[{leaseUntil:null},{leaseUntil:{[Op.lt]:now}}]}});
  if(!claimed)return {status:'busy'};
  const client=options.client??new SocialGalleryMetaClient(c,fetch,Date.now()+45000);
  const deadline=Date.now()+45000;let scanned=state.scannedCount??0;
  try{
    const current=await SocialGallerySource.findByPk(c.accountId);if(!current||current.leaseOwner!==owner)return {status:'busy'};
    let working:GallerySourceState={...current.state,lastAttemptAt:new Date().toISOString(),requestedAt:null};
    if(!working.runId){
      const token=await client.tokenHealth(),profile=await client.profile();
      working={...working,runId:randomUUID(),cursor:null,scanStartedAt:new Date().toISOString(),scannedCount:0,profile,
        token:{isValid:token.isValid,expiresAt:token.expiresAt,dataAccessExpiresAt:token.dataAccessExpiresAt},error:null};scanned=0;
      await SocialGallerySource.update({state:working},{where:{id:c.accountId,leaseOwner:owner}});
    }
    for(let page=0;page<c.pagesPerTick&&Date.now()<deadline;page++){
      const batch=await client.mediaPage(working.cursor);
      if(batch.after&&batch.after===working.cursor)throw new GalleryProviderError('invalid_response');
      const checkedAt=new Date();scanned+=batch.media.length;
      if((!batch.media.length&&batch.after)||(!batch.after&&scanned===0&&Number(working.profile?.mediaCount)>0))throw new GalleryProviderError('invalid_response');
      // Meta returns at most the newest 10,000 parent posts. A truncated scan
      // must never be treated as evidence that older media was deleted.
      const truncated=scanned>=10000&&Boolean(batch.after);
      const complete=!batch.after;
      await sequelize.transaction(async transaction=>{
        const locked=await SocialGallerySource.findByPk(c.accountId,{transaction,lock:transaction.LOCK.UPDATE});
        if(!locked||locked.leaseOwner!==owner)throw new SocialGalleryError(409,'Gallery worker lease changed.');
        if(batch.media.length)await SocialGalleryMedia.bulkCreate(batch.media.map(m=>({...m,available:true,lastSeenRunId:working.runId,lastCheckedAt:checkedAt})),{
          transaction,updateOnDuplicate:['kind','caption','permalink','publishedAt','mediaUrl','thumbnailUrl','metaAltText','children','available','lastSeenRunId','lastCheckedAt','updatedAt'],
        });
        if(complete){
          await SocialGalleryMedia.update({available:false,caption:'',mediaUrl:null,thumbnailUrl:null,metaAltText:null,children:[],embedHtml:null,embedExpiresAt:null},{where:{accountId:c.accountId,
            [Op.or]:[{lastSeenRunId:{[Op.ne]:working.runId}},{lastSeenRunId:null}]},transaction});
          working={...working,runId:null,cursor:null,lastSuccessAt:checkedAt.toISOString(),nextAttemptAt:null,error:null,scannedCount:scanned};
          await galleryAudit(options.actorId??null,'synchronized',c.accountId,{scanned,complete:true},transaction);
        }else if(truncated){
          working={...working,runId:null,cursor:null,lastSuccessAt:checkedAt.toISOString(),nextAttemptAt:null,error:{code:'provider_window',at:checkedAt.toISOString()},scannedCount:scanned};
          await galleryAudit(options.actorId??null,'synchronized',c.accountId,{scanned,complete:false,providerWindow:true},transaction);
        }else working={...working,cursor:batch.after,scannedCount:scanned,error:null,nextAttemptAt:null};
        await locked.update({state:working,leaseUntil:new Date(Date.now()+120000)},{transaction});
      });
      if(complete||truncated)return {status:complete?'complete':'limited',scanned};
    }
    return {status:'continuing',scanned};
  }catch(error){
    const code=error instanceof GalleryProviderError?error.code:'storage';
    await sequelize.transaction(async transaction=>{
      const locked=await SocialGallerySource.findByPk(c.accountId,{transaction,lock:transaction.LOCK.UPDATE});
      if(locked?.leaseOwner===owner){
        // Expired/invalid provider cursors and malformed page contracts must
        // not poison a durable scan forever. Restart without inferring any
        // removal; only a later complete scan may mark unseen media missing.
        const restart=code==='invalid_response';
        const at=new Date();await locked.update({state:{...locked.state,...(restart?{runId:null,cursor:null,scanStartedAt:null,scannedCount:0}:{}),error:{code,at:at.toISOString()},
          nextAttemptAt:new Date(at.getTime()+(error instanceof GalleryProviderError?error.retryAfterMs:60000)).toISOString()}},{transaction});
        await galleryAudit(options.actorId??null,'sync-failed',c.accountId,{code},transaction);
      }
    });
    return {status:code,scanned};
  }finally{
    await SocialGallerySource.update({leaseOwner:null,leaseUntil:null},{where:{id:c.accountId,leaseOwner:owner}});
  }
}
export async function requestGallerySync(actorId:number|null):Promise<void>{
  const c=await readSocialGalleryConfig();if(!c.enabled||!isGalleryConfigured(c))throw new SocialGalleryError(409,'Enable and configure the gallery connection in Control Panel first.');
  const source=await sourceForGallery(c.accountId);
  await sequelize.transaction(async transaction=>{
    const row=await SocialGallerySource.findByPk(source.id,{transaction,lock:transaction.LOCK.UPDATE});if(!row)return;
    await row.update({state:{...row.state,requestedAt:new Date().toISOString()}},{transaction});
    await galleryAudit(actorId,'sync-requested',c.accountId,{},transaction);
  });
}
