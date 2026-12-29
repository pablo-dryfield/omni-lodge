import {randomUUID} from 'node:crypto';
import type {Transaction} from 'sequelize';
import sequelize from '../config/database.js';
import {MetaApiOperation,MetaApiResource} from '../models/MetaApi.js';
import {readMetaApiConfig,type MetaApiConfig} from '../config/metaApiConfig.js';
import {readSocialPublisherConfig} from '../config/socialPublisherConfig.js';
import {assertMetaScope,executeMetaOperation,getMetaOperation,prepareMetaOperation,metaAudit} from './metaApiControlService.js';
import {performMetaGraphRequest} from './metaApiTransport.js';
import {requestForActor} from './messageCenter/access.js';
import {publisherContentHash,publisherHash,publisherOrigin} from './socialPublisherPolicy.js';
import {assertPublisherAccess,loadPublisherContent,loadPublication,publisherConnectionHash,publisherRows,publisherSnapshot,type Publication,type PublisherSnapshot} from './socialPublisherService.js';
import type {MetaApiRequest} from './metaApiPolicy.js';
import HttpError from '../errors/HttpError.js';
import logger from '../utils/logger.js';
import {resolvePublisherTarget} from './socialPublisherTarget.js';
import {publicationAssetStep,publicationPublishStep,validPublicationId,publicationPermalink,type PublisherStep} from './socialPublisherPlan.js';
import type {PublisherPlatform} from './socialPublisherPolicy.js';
import {encryptSecret} from './configEncryptionService.js';
import {materializePublisherFile} from './socialPublisherMedia.js';
import {facebookReelPostId,facebookReelPostFromList,facebookReelStatus} from './facebookReelLifecycle.js';

type StepResult={id:string};
type State={requestHash?:string;operations:Record<string,string>;results:Record<string,StepResult>;lastOutcomeEvidence?:ReturnType<typeof encryptSecret>;reelPublished?:{videoId:string;postId:string;operationId:string;confirmedAt:string}};
type Options={fetchImpl?:typeof fetch;now?:()=>number;materializeUpload?:typeof materializePublisherFile};
class PublicationOutcomeUnknown extends Error {}
class PublicationBlocked extends Error {}
export async function publisherRead(api:MetaApiConfig,path:string,query:Record<string,string>,presetId:string|null,fetchImpl?:typeof fetch,platform:PublisherPlatform='instagram'){
  const target=await resolvePublisherTarget(api,platform);
  const request:MetaApiRequest={feature:target.feature,credential:target.credential,assetId:target.assetId,method:'GET',path,query,body:{},reason:'Planner publication verification',presetId};
  await assertMetaScope(api,request);
  const result=await performMetaGraphRequest(api,request,fetchImpl);
  if(result.errorCode||result.httpStatus!==200)throw new HttpError(502,result.message||'Instagram could not be refreshed.');
  return result.data as Record<string,any>;
}
function savedState(job:Publication):State{
  return {...job.provider_state,operations:job.provider_state.operations??{},results:job.provider_state.results??{}};
}
async function saveState(id:string,lease:string,state:State){
  const updated=await publisherRows(`UPDATE social_media_publications SET provider_state=CAST(:state AS jsonb),lease_until=now()+interval '5 minutes',updated_at=now()
    WHERE id=:id AND lease_key=:lease AND status='processing' RETURNING id`,{id,lease,state:JSON.stringify(state)});
  if(!updated.length)throw new PublicationBlocked('The publication lease or approval changed.');
}
async function assertExecution(job:Publication,snapshot:PublisherSnapshot,api:MetaApiConfig){
  const cfg=await readSocialPublisherConfig();
  if(!cfg.enabled||!api.writesEnabled||process.env.DISABLE_OUTBOUND_MESSAGES==='true')throw new PublicationBlocked('API publishing is disabled. No further action was submitted.');
  if(!job.approved_by||job.reviewed_at)throw new PublicationBlocked('A current publishing approval is required.');
  if(job.media_expires_at&&Date.parse(job.media_expires_at)<=Date.now())throw new PublicationBlocked('This media-processing window expired. A new approval is required.');
  await assertPublisherAccess(await requestForActor(job.approved_by),'update',true);
  if(job.connection_hash!==publisherConnectionHash(api,job.platform)||snapshot.origin!==publisherOrigin(cfg.origin)||(await resolvePublisherTarget(api,job.platform)).accountId!==snapshot.accountId||publisherHash(snapshot)!==job.snapshot_hash)throw new PublicationBlocked('The Meta connection or approved snapshot changed. Prepare a new approval.');
  const {brief}=await loadPublisherContent(job.content_id);
  if(publisherContentHash(brief)!==job.content_hash)throw new PublicationBlocked('The idea or its production files changed after approval. Prepare a new approval.');
  const current=await loadPublication(job.id);
  if(current.status!=='processing'||current.lease_key!==job.lease_key)throw new PublicationBlocked('The publication was cancelled or its lease changed.');
}
async function executeStep(job:Publication,snapshot:PublisherSnapshot,api:MetaApiConfig,state:State,key:string,step:PublisherStep,options:Options):Promise<StepResult>{
  if(state.results[key])return state.results[key];
  await assertExecution(job,snapshot,api);
  let operation;
  const previous=state.operations[key];
  if(previous){
    operation=await getMetaOperation(previous);
  }else{
    const target=await resolvePublisherTarget(api,job.platform);
    const prepared=await prepareMetaOperation({feature:target.feature,credential:target.credential,method:'POST',assetId:target.assetId,path:step.path,query:{},body:step.body,presetId:step.presetId,reason:`Approved Planner publication ${job.id}`},job.approved_by!);
    operation=await getMetaOperation(prepared.id);
    state.operations[key]=operation.id;
    await saveState(job.id,job.lease_key!,state);
  }
  if(operation.status==='prepared'){
    // The operation ID is durable before dispatch. A restart can inspect it;
    // running/uncertain operations are never submitted for a second attempt.
    await assertExecution(job,snapshot,await readMetaApiConfig());
    let privateFile:Awaited<ReturnType<typeof materializePublisherFile>>|undefined;
    try{
      if((operation.request as MetaApiRequest)?.body?.upload_mode==='binary'){
        const expected=snapshot.files[0],{brief}=await loadPublisherContent(job.content_id),asset=brief.assets.find(a=>a.id===expected.assetId);
        if(job.platform!=='facebook'||snapshot.format!=='reel'||!asset||asset.kind!=='final_video')throw new PublicationBlocked('Only the approved final Reel video can be uploaded.');
        privateFile=await (options.materializeUpload??materializePublisherFile)(asset,expected,'facebook');
        await saveState(job.id,job.lease_key!,state);
        await assertExecution(job,snapshot,await readMetaApiConfig());
      }
      operation=await executeMetaOperation(operation.id,operation.digest,job.approved_by!,{fetchImpl:options.fetchImpl,...(privateFile?{reelFile:{path:privateFile.path,bytes:privateFile.snapshot.bytes,sha256:privateFile.snapshot.sha256}}:{})});
    }
    catch(error){
      const observed=await getMetaOperation(operation.id).catch(()=>null);
      if(!observed||['running','uncertain'].includes(observed.status))throw new PublicationOutcomeUnknown('Meta may have received this action. Inspect the saved provider operation before any new publication.');
      if(observed.status!=='completed')throw new PublicationBlocked(error instanceof Error?error.message:'This action could not be submitted.');
      operation=observed;
    }finally{await privateFile?.dispose().catch(()=>logger.warn('[social-publisher] Private upload cleanup needs attention.'));}
  }
  state.lastOutcomeEvidence=encryptSecret(JSON.stringify({id:operation.id,status:operation.status,httpStatus:operation.httpStatus,errorCode:operation.errorCode,completedAt:operation.completedAt,result:JSON.stringify(operation.result).slice(0,20000)}));
  if(['running','uncertain'].includes(operation.status)){
    await saveState(job.id,job.lease_key!,state);
    throw new PublicationOutcomeUnknown('A saved provider action has an uncertain outcome. It will not be sent again automatically.');
  }
  if(operation.status==='prepared'||operation.status==='expired')throw new PublicationBlocked('A provider preview expired before dispatch. Prepare a new approval.');
  if(operation.status!=='completed'){await saveState(job.id,job.lease_key!,state);throw new Error((operation.result as any)?.message||'Instagram rejected this publication step.');}
  const data=(operation.result as any)?.data;
  const id=validPublicationId(job.platform,data?.id??(step.presetId==='start-reel'?data?.video_id:step.knownId&&data?.success===true?step.knownId:null));
  if(!id){await saveState(job.id,job.lease_key!,state);throw new PublicationOutcomeUnknown('Meta did not return a verifiable resource acknowledgement. No automatic retry will be made.');}
  const result={id};state.results[key]=result;
  try{await saveState(job.id,job.lease_key!,state);}
  catch{throw new PublicationOutcomeUnknown('Meta acknowledged the action, but the Planner result could not be saved. Inspect the saved provider operation; do not publish again.');}
  return result;
}
async function containerReady(api:MetaApiConfig,id:string,options:Options,platform:PublisherPlatform){
  const data=await publisherRead(api,id,{fields:platform==='threads'?'id,status,error_message':'id,status_code,status'},'container-status',options.fetchImpl,platform);
  const status=platform==='threads'?data.status:data.status_code;
  if(status==='FINISHED')return true;
  if(status==='IN_PROGRESS')return false;
  if(status==='PUBLISHED')throw new PublicationOutcomeUnknown('This container is already published. Verify its saved publish operation before taking any action.');
  throw new Error(typeof data.error_message==='string'?data.error_message:typeof data.status==='string'?data.status:'Meta rejected or expired the prepared media.');
}
export const instagramPermalink=(value:unknown)=>publicationPermalink('instagram',value);
async function finalizePublication(job:Publication,mediaId:string,api:MetaApiConfig,options:Options){
  // Persist the provider acknowledgement before a separate read for its link.
  // A failed permalink read must never make a successful publish retryable.
  const updated=await publisherRows(`UPDATE social_media_publications SET status='published',provider_media_id=:media,published_at=now(),lease_until=NULL,lease_key=NULL,last_error=NULL,updated_at=now()
    WHERE id=:id AND status='processing' AND lease_key=:lease RETURNING id`,{id:job.id,lease:job.lease_key,media:mediaId});
  if(!updated.length)throw new PublicationOutcomeUnknown('Instagram published the post, but its local processing lease changed. Refresh the saved provider result.');
  await metaAudit(job.approved_by,'planner-published',job.id,{mediaId,contentId:job.content_id,platform:job.platform});
  try{
    const data=await publisherRead(api,mediaId,{fields:job.platform==='facebook'?'id,permalink_url,created_time':'id,permalink,timestamp'},job.platform==='facebook'?'post-details':'media-details',options.fetchImpl,job.platform),permalink=publicationPermalink(job.platform,data.permalink??data.permalink_url);
    if(!permalink||data.id!==mediaId)throw new Error('Instagram has not returned the published post link yet.');
    await attachPublishedLink(job.id,permalink);
  }catch{await publisherRows(`UPDATE social_media_publications SET last_error='Published successfully; the provider link is pending a refresh.' WHERE id=:id AND status='published' RETURNING id`,{id:job.id});}
}
export async function attachPublishedLink(id:string,permalink:string){
  const previous=await loadPublication(id);
  await sequelize.transaction(async transaction=>{
    const {content}=await loadPublisherContent(previous.content_id,transaction),job=await loadPublication(id,transaction);
    if(job.status!=='published'||!publicationPermalink(job.platform,permalink))throw new PublicationBlocked('The published result is not available.');
    await publisherRows('UPDATE social_media_publications SET permalink=:permalink,last_error=NULL,updated_at=now() WHERE id=:id RETURNING id',{id,permalink},transaction);
    // Recording a platform link does not award task points or bypass the
    // existing TikTok/manual publication and replacement workflow.
    if(job.platform==='instagram'&&content.status==='ready'&&(!content.platformLinks.instagram||content.platformLinks.instagram===permalink))await content.update({platformLinks:{...content.platformLinks,instagram:permalink}},{transaction});
  });
}
export async function processPublication(id:string,lease:string,options:Options={}){
  let job=await loadPublication(id);if(job.status!=='processing'||job.lease_key!==lease)return;
  job=await reconcilePublicationAcknowledgement(id,job.approved_by);if(job.status==='published')return;
  const snapshot=publisherSnapshot(job),state=savedState(job);let readsPending=false;
  try{
    // Observe possibly submitted writes before account/configuration gates. A
    // revoked approver must not make an orphaned external action retryable.
    for(const [key,operationId] of Object.entries(state.operations)){
      if(state.results[key])continue;
      const op=await getMetaOperation(operationId).catch(()=>null);
      if(!op||['running','uncertain'].includes(op.status)){
        state.lastOutcomeEvidence=encryptSecret(JSON.stringify({id:operationId,status:op?.status??'unavailable',httpStatus:op?.httpStatus,result:op?.result??null}));
        await saveState(job.id,job.lease_key!,state);
        throw new PublicationOutcomeUnknown('A previous provider action may have been submitted. Inspect its saved outcome before any new publication.');
      }
    }
    const api=await readMetaApiConfig();
    if(job.platform==='facebook'&&snapshot.format==='reel'){
      const accepted=await publicationAcknowledgement(job,state);
      if(accepted){await observeReelPublication(job,snapshot,api,state,accepted,options);return;}
    }
    await assertExecution(job,snapshot,api);
    const target=await resolvePublisherTarget(api,job.platform),assetKeys=snapshot.files.map((_f,index)=>`asset:${index}`);let writes=0;
    if(job.platform==='facebook'&&snapshot.format==='reel'){
      const start=await executeStep(job,snapshot,api,state,'reel-start',{path:`${target.assetId}/video_reels`,presetId:'start-reel',body:{upload_phase:'start'}},options);
      await executeStep(job,snapshot,api,state,'reel-upload',{path:`${start.id}/upload`,presetId:'upload-reel-file',body:{upload_mode:'binary',file_size:snapshot.files[0].bytes,file_sha256:snapshot.files[0].sha256},knownId:start.id},options);
      const data=await publisherRead(api,start.id,{fields:'id,status'},'reel-status',options.fetchImpl,job.platform),status=facebookReelStatus(data.status);
      if(data.id!==start.id||!data.status)throw new PublicationOutcomeUnknown('Facebook returned an unverified Reel status. No publish action was submitted.');
      if(status.failed)throw new Error('Facebook rejected the uploaded Reel. Check its saved processing status.');
      if(status.published)throw new PublicationOutcomeUnknown('Facebook already published this Reel without a saved Planner acknowledgement. Inspect Meta before taking another action.');
      if(status.uploadReady){
        await executeStep(job,snapshot,api,state,'publish',publicationPublishStep(job,snapshot,target,start.id),options);
        const accepted=await publicationAcknowledgement(job,state);
        if(!accepted)throw new PublicationOutcomeUnknown('Facebook accepted finalization without a verifiable saved acknowledgement. Inspect the provider operation.');
        await observeReelPublication(job,snapshot,api,state,accepted,options);return;
      }
      readsPending=true;
    }else{
      for(let index=0;index<snapshot.files.length;index++){
        const key=assetKeys[index];
        if(!state.results[key]&&writes>=4){readsPending=true;break;}
        const existed=Boolean(state.results[key]);
        const child=await executeStep(job,snapshot,api,state,key,publicationAssetStep(job,snapshot,target,index),options);
        if(!existed)writes++;
        if(job.platform!=='facebook'&&!await containerReady(api,child.id,options,job.platform)){readsPending=true;break;}
      }
      if(!readsPending){
        let root=state.results[assetKeys[0]];
        if(job.platform!=='facebook'&&snapshot.format==='carousel'){
          root=await executeStep(job,snapshot,api,state,'carousel',{path:`${target.assetId}/${job.platform==='threads'?'threads':'media'}`,presetId:'prepare-carousel',body:{media_type:'CAROUSEL',children:assetKeys.map(key=>state.results[key].id),[job.platform==='threads'?'text':'caption']:snapshot.selection.caption}},options);
          if(!await containerReady(api,root.id,options,job.platform))readsPending=true;
        }
        if(!readsPending){
          if(job.platform!=='facebook'){
            const quota=await publisherRead(api,`${target.assetId}/${job.platform==='threads'?'threads_publishing_limit':'content_publishing_limit'}`,{fields:'config,quota_usage'},'publishing-limit',options.fetchImpl,job.platform);
            const limit=quota.data?.[0]??quota,total=Number(limit?.config?.quota_total??limit?.config?.quota),usage=Number(limit?.quota_usage);
            if(!Number.isFinite(total)||total<=0||!Number.isFinite(usage))throw new PublicationBlocked('Meta did not return a usable publishing quota. Check the connection before publishing.');
            if(usage>=total){await publisherRows(`UPDATE social_media_publications SET lease_key=NULL,lease_until=NULL,next_check_at=now()+interval '15 minutes',last_error='Publishing quota reached; waiting for capacity.',updated_at=now() WHERE id=:id AND lease_key=:lease RETURNING id`,{id,lease});return;}
          }
          const step=job.platform==='facebook'?{path:`${target.assetId}/feed`,presetId:'publish-post',body:{message:snapshot.selection.caption,attached_media:assetKeys.map(key=>({media_fbid:state.results[key].id}))}}:publicationPublishStep(job,snapshot,target,root.id);
          const published=await executeStep(job,snapshot,api,state,'publish',step,options);
          try{await finalizePublication(job,published.id,api,options);}
          catch{throw new PublicationOutcomeUnknown('Meta acknowledged publication. Reconcile the saved result before attempting another publication.');}
          return;
        }
      }
    }
    await publisherRows(`UPDATE social_media_publications SET lease_until=NULL,lease_key=NULL,next_check_at=now()+interval '1 minute',last_error=NULL,updated_at=now() WHERE id=:id AND lease_key=:lease RETURNING id`,{id,lease});
  }catch(error){
    const status=error instanceof PublicationOutcomeUnknown?'unknown':error instanceof PublicationBlocked?'blocked':error instanceof HttpError?(error.status===502?'processing':'blocked'):'failed';
    const message=(error instanceof Error?error.message:'Publication processing failed.').slice(0,1000);
    const changed=await publisherRows(`UPDATE social_media_publications SET status=:status,last_error=:message,lease_until=NULL,lease_key=NULL,next_check_at=now()+interval '1 minute',updated_at=now()
      WHERE id=:id AND lease_key=:lease AND status='processing' RETURNING id`,{id,lease,status,message});
    if(changed.length)await metaAudit(job.approved_by,'planner-'+status,id,{contentId:job.content_id});
  }
}
export async function processApprovedPublications(options:Options={}){
  const cfg=await readSocialPublisherConfig();if(!cfg.enabled||process.env.DISABLE_OUTBOUND_MESSAGES==='true'||process.env.DISABLE_BACKGROUND_JOBS==='true')return;
  const jobs=await sequelize.transaction(async transaction=>{
    const selected=await publisherRows<Publication>(`SELECT * FROM social_media_publications WHERE status IN('approved','processing') AND publish_at<=now() AND next_check_at<=now()
      AND (lease_until IS NULL OR lease_until<now()) ORDER BY next_check_at,publish_at,id LIMIT :batch FOR UPDATE SKIP LOCKED`,{batch:cfg.batch},transaction),claimed:{id:string;lease:string}[]=[];
    for(const job of selected){
      if(!job.started_at&&Date.parse(job.publish_at)+cfg.lateMinutes*60000<(options.now?.()??Date.now())){
        await publisherRows(`UPDATE social_media_publications SET status='missed',last_error='The approved publishing time passed. Prepare a new approval.',updated_at=now() WHERE id=:id RETURNING id`,{id:job.id},transaction);continue;
      }
      const lease=randomUUID();
      await publisherRows(`UPDATE social_media_publications SET status='processing',started_at=COALESCE(started_at,now()),lease_key=:lease,lease_until=now()+interval '5 minutes',media_expires_at=COALESCE(media_expires_at,now()+interval '24 hours'),updated_at=now() WHERE id=:id RETURNING id`,{id:job.id,lease},transaction);
      claimed.push({id:job.id,lease});
    }return claimed;
  });
  for(const job of jobs)await processPublication(job.id,job.lease,options).catch(()=>logger.warn('[social-publisher] Publication state needs review; no provider action was repeated.'));
}

export async function expirePreparedPublicationOperations(job:Publication,transaction:Transaction){
  const ids=Object.values(savedState(job).operations);
  for(const id of ids){
    const operation=await MetaApiOperation.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
    if(operation?.status==='running'||operation?.status==='uncertain')throw new HttpError(409,'A provider action may be in progress. Inspect its saved outcome before cancelling.');
    if(id===savedState(job).operations.publish&&operation?.status==='completed')throw new HttpError(409,'Instagram has already accepted the publication. Refresh its saved result.');
    if(operation?.status==='prepared')await operation.update({status:'expired'},{transaction});
  }
}

async function publicationAcknowledgement(before:Publication,state:State){
  const operationId=state.operations.publish;if(!operationId)return null;
  const operation=await getMetaOperation(operationId).catch(()=>null),snapshot=publisherSnapshot(before),request=operation?.request as MetaApiRequest|undefined,reel=before.platform==='facebook'&&snapshot.format==='reel';
  const data=(operation?.result as any)?.data;
  const mediaId=validPublicationId(before.platform,reel?(data?.success===true?state.results['reel-start']?.id:null):data?.id);
  const expectedRoot=before.platform==='threads'?'me':snapshot.accountId;
  const expectedPath=`${expectedRoot}/${before.platform==='facebook'?(snapshot.format==='reel'?'video_reels':'feed'):before.platform==='threads'?'threads_publish':'media_publish'}`;
  if(!operation||operation.status!=='completed'||!mediaId||operation.actorId!==before.approved_by||request?.method!=='POST'||request.assetId!==expectedRoot||request.path!==expectedPath||request.feature!==(before.platform==='facebook'?'pages':before.platform)||reel&&(request.body.video_id!==mediaId||request.body.upload_phase!=='finish'||request.body.video_state!=='PUBLISHED'))return null;
  return {operation,mediaId,postId:reel?facebookReelPostId(expectedRoot,data?.post_id):null};
}
async function observeReelPublication(job:Publication,snapshot:PublisherSnapshot,api:MetaApiConfig,state:State,accepted:NonNullable<Awaited<ReturnType<typeof publicationAcknowledgement>>>,options:Options){
  if((await resolvePublisherTarget(api,'facebook')).accountId!==snapshot.accountId)throw new PublicationOutcomeUnknown('Reconnect the Page that accepted this Reel before checking its outcome.');
  const data=await publisherRead(api,accepted.mediaId,{fields:'id,status'},'reel-status',options.fetchImpl,'facebook'),status=facebookReelStatus(data.status);
  if(data.id!==accepted.mediaId||!data.status)throw new PublicationOutcomeUnknown('Facebook did not return this Reel\'s publication status. Its finalization will not be repeated.');
  if(status.failed)throw new Error('Facebook rejected the finalized Reel. Inspect its saved provider status before preparing another post.');
  if(status.published){
    let postId=accepted.postId;
    if(!postId){const cfg=await readSocialPublisherConfig(),posts=await publisherRead(api,`${snapshot.accountId}/posts`,{fields:'id,permalink_url',limit:String(cfg.reelPostLookupLimit)},'posts',options.fetchImpl,'facebook');postId=facebookReelPostFromList(snapshot.accountId,accepted.mediaId,posts.data);}
    if(postId){
      await MetaApiResource.upsert({host:'facebook',assetId:snapshot.accountId,resourceId:postId,seenAt:new Date()});
      state.reelPublished={videoId:accepted.mediaId,postId,operationId:accepted.operation.id,confirmedAt:new Date().toISOString()};
      await saveState(job.id,job.lease_key!,state);
      try{await finalizePublication(job,postId,api,options);}catch{throw new PublicationOutcomeUnknown('Facebook published the Reel. Reconcile its saved confirmation before attempting another publication.');}
      return;
    }
  }
  if(job.media_expires_at&&Date.parse(job.media_expires_at)<=Date.now())throw new PublicationOutcomeUnknown('Facebook accepted finalization, but publication could not be fully verified within its processing window. No retry will be made.');
  await publisherRows(`UPDATE social_media_publications SET lease_until=NULL,lease_key=NULL,next_check_at=now()+interval '1 minute',last_error=NULL,updated_at=now() WHERE id=:id AND lease_key=:lease RETURNING id`,{id:job.id,lease:job.lease_key});
}
/** Local observation only: accepted Reel finalization needs a saved provider
 * publication confirmation. No Meta HTTP request is made from this read path. */
export async function reconcilePublicationAcknowledgement(id:string,observerId:number|null=null){
  const before=await loadPublication(id),state=savedState(before);
  if(!['processing','unknown','blocked'].includes(before.status))return before;
  const accepted=await publicationAcknowledgement(before,state);if(!accepted)return before;
  const {operation}=accepted,operationId=operation.id,snapshot=publisherSnapshot(before),reel=before.platform==='facebook'&&snapshot.format==='reel',confirmation=state.reelPublished;
  if(reel&&(!confirmation||confirmation.videoId!==accepted.mediaId||confirmation.operationId!==operationId||!facebookReelPostId(snapshot.accountId,confirmation.postId)||accepted.postId&&confirmation.postId!==accepted.postId||!Number.isFinite(Date.parse(confirmation.confirmedAt))))return before;
  const mediaId=reel?confirmation!.postId:accepted.mediaId;
  state.results.publish={id:accepted.mediaId};
  state.lastOutcomeEvidence=encryptSecret(JSON.stringify({id:operation.id,status:operation.status,httpStatus:operation.httpStatus,completedAt:operation.completedAt,result:JSON.stringify(operation.result).slice(0,20000)}));
  await sequelize.transaction(async transaction=>{
    const job=await loadPublication(id,transaction);
    if(!['processing','unknown','blocked'].includes(job.status)||job.provider_state.operations?.publish!==operationId)return;
    await publisherRows(`UPDATE social_media_publications SET status='published',provider_media_id=:media,published_at=COALESCE(published_at,:at),provider_state=CAST(:state AS jsonb),
      lease_key=NULL,lease_until=NULL,last_error='Published successfully; the provider link is pending a refresh.',updated_at=now() WHERE id=:id RETURNING id`,
      {id,media:mediaId,at:reel?confirmation!.confirmedAt:operation.completedAt??new Date().toISOString(),state:JSON.stringify(state)},transaction);
    await metaAudit(observerId,'planner-acknowledgement-reconciled',id,{operationId,mediaId},transaction);
  });
  return loadPublication(id);
}
