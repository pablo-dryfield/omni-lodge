import {randomBytes,timingSafeEqual} from 'node:crypto';
import {QueryTypes,type Transaction} from 'sequelize';
import sequelize from '../config/database.js';
import SocialMediaContent from '../models/SocialMediaContent.js';
import SocialMediaContentAsset from '../models/SocialMediaContentAsset.js';
import User from '../models/User.js';
import UserType from '../models/UserType.js';
import Page from '../models/Page.js';
import RolePagePermission from '../models/RolePagePermission.js';
import type {AuthenticatedRequest} from '../types/AuthenticatedRequest.js';
import {hasModuleActionPermission} from '../middleware/authorizationMiddleware.js';
import {getAllowedProductTypeIds} from './productScopeService.js';
import {readSocialPublisherConfig} from '../config/socialPublisherConfig.js';
import {readMetaApiConfig,type MetaApiConfig} from '../config/metaApiConfig.js';
import {encryptSecret,decryptSecret} from './configEncryptionService.js';
import {metaAudit} from './metaApiControlService.js';
import {materializePublisherFile,type PublisherFileSnapshot} from './socialPublisherMedia.js';
import {publisherHash,publisherContentHash,parsePublisherSelection,publisherFormat,publisherOrigin,type PublisherBrief,type PublisherSelection,type PublisherPlatform} from './socialPublisherPolicy.js';
import {resolvePublisherTarget} from './socialPublisherTarget.js';
import HttpError from '../errors/HttpError.js';

export type PublisherSnapshot={selection:PublisherSelection;files:PublisherFileSnapshot[];title:string;format:'image'|'reel'|'carousel';origin:string;accountId:string;mediaKey:string};
export type Publication={id:string;content_id:number;platform:PublisherPlatform;account_id:string;title:string;actor_id:number;approved_by:number|null;status:string;snapshot_cipher:ReturnType<typeof encryptSecret>;snapshot_hash:string;content_hash:string;connection_hash:string;media_token_hash:string;publish_at:string;approved_at:string|null;started_at:string|null;published_at:string|null;media_expires_at:string|null;lease_until:string|null;lease_key:string|null;insights_after:string|null;provider_state:Record<string,any>;provider_media_id:string|null;permalink:string|null;last_error:string|null;reviewed_at:string|null;reviewed_by:number|null;review_reason:string|null;created_at:string;updated_at:string};
export const publisherRows=<T extends object=Record<string,unknown>>(sql:string,replacements:Record<string,unknown>={},transaction?:Transaction)=>sequelize.query<T>('/* social_publisher_query */ '+sql,{replacements,type:QueryTypes.SELECT,transaction});
export const publisherUuid=(value:unknown)=>{if(typeof value!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value))throw new HttpError(400,'Invalid publication identifier.');return value;};
export const publisherConnectionHash=(api:MetaApiConfig,platform:PublisherPlatform)=>publisherHash(platform==='threads'?{version:api.threadsVersion,app:api.threadsAppId,token:api.tokens.threads}:{page:api.pageId,instagram:api.instagramId,version:api.version,app:api.appId,secret:api.appSecret,token:api.tokens.page});
export const publisherSnapshot=(job:Publication):PublisherSnapshot=>JSON.parse(decryptSecret(job.snapshot_cipher));
const roleKey=(value:string)=>value.toLowerCase().replace(/[\s_-]/g,'');
function verifiedPublishingOrigin(req:AuthenticatedRequest,configured:string){
  const origin=publisherOrigin(configured);
  if(req.headers?.origin!==origin)throw new HttpError(409,'Set the publishing media origin to this OmniLodge website before preparing or approving a post.');
  return origin;
}
export async function assertPublisherAccess(req:AuthenticatedRequest,action='view',approve=false){
  const actor=req.authContext;
  if(!actor?.id||!actor.userTypeId||(await getAllowedProductTypeIds(req))!==null)throw new HttpError(403,'Publishing requires company-wide Social Media access.');
  const user=await User.findByPk(actor.id,{attributes:['id','status','approved','userTypeId']});
  const role=await UserType.findByPk(actor.userTypeId,{attributes:['status','slug']});
  if(!user?.status||!user.approved||user.userTypeId!==actor.userTypeId||!role?.status||['affiliate','partner','metareviewer'].includes(roleKey(role.slug)))throw new HttpError(403,'Your account cannot use Planner publishing.');
  const page=await Page.findOne({where:{slug:'social-media',status:true}});
  if(!page||!await RolePagePermission.findOne({where:{userTypeId:actor.userTypeId,pageId:page.id,status:true,canView:true}})||!await hasModuleActionPermission(req,'social-media-content',action))throw new HttpError(403,'Social Media permission is required.');
  const canApprove=roleKey(role.slug)!=='socialmedia'&&await hasModuleActionPermission(req,'social-media-content','update');
  if(approve&&!canApprove)throw new HttpError(403,'The Social Media role can prepare ideas but cannot approve public publishing.');
  return {actorId:actor.id,canApprove,role:role.slug};
}
export async function loadPublisherContent(id:number,transaction?:Transaction){
  if(!Number.isSafeInteger(id)||id<1)throw new HttpError(400,'Invalid idea identifier.');
  const content=await SocialMediaContent.findByPk(id,{transaction,...(transaction?{lock:transaction.LOCK.UPDATE}:{})});
  if(!content)throw new HttpError(404,'The Social Media idea was not found.');
  const assets=await SocialMediaContentAsset.findAll({where:{contentId:id},order:[['id','ASC']],transaction,...(transaction?{lock:transaction.LOCK.SHARE}:{})});
  const brief:PublisherBrief={id:content.id,title:content.title,status:content.status,platformCaption:content.platformCaption,hashtags:content.hashtags,readyAt:content.readyAt,updatedAt:content.updatedAt,
    assets:assets.map(a=>({id:a.id,kind:a.kind,originalName:a.originalName,mimeType:a.mimeType,sizeBytes:Number(a.sizeBytes),driveFileId:a.driveFileId,updatedAt:a.updatedAt}))};
  return {content,brief};
}
export async function loadPublication(id:string,transaction?:Transaction){
  const [job]=await publisherRows<Publication>('SELECT * FROM social_media_publications WHERE id=:id'+(transaction?' FOR UPDATE':''),{id:publisherUuid(id)},transaction);
  if(!job)throw new HttpError(404,'The publication was not found.');return job;
}
export function publicPublication(job:Publication){
  const snapshot=publisherSnapshot(job);
  return {id:job.id,contentId:job.content_id,platform:job.platform,status:job.status,actorId:job.actor_id,approvedBy:job.approved_by,
    title:snapshot.title,format:snapshot.format,selection:snapshot.selection,digest:job.snapshot_hash,
    files:snapshot.files.map(f=>({assetId:f.assetId,name:f.name,kind:f.kind,mime:f.mime,bytes:f.bytes,width:f.width,height:f.height})),
    publishAt:job.publish_at,approvedAt:job.approved_at,startedAt:job.started_at,publishedAt:job.published_at,createdAt:job.created_at,
    mediaId:job.provider_media_id,permalink:job.permalink,error:job.last_error,reviewedAt:job.reviewed_at,reviewReason:job.review_reason};
}
export async function publisherStatus(req:AuthenticatedRequest){
  const {actorId,canApprove,role}=await assertPublisherAccess(req),cfg=await readSocialPublisherConfig(),api=await readMetaApiConfig();
  const platforms=await Promise.all((['instagram','facebook','threads'] as const).map(async platform=>{try{const target=await resolvePublisherTarget(api,platform);return {platform,connected:true,accountId:target.accountId,error:null};}catch(error){return {platform,connected:false,accountId:null,error:error instanceof Error?error.message:'Connection unavailable.'};}}));
  return {enabled:cfg.enabled,originConfigured:Boolean(cfg.origin),platforms,connected:platforms.some(p=>p.connected),writesEnabled:api.writesEnabled,canApprove,actorId,canReview:['admin','administrator','owner'].includes(role),maxDays:cfg.maxDays,maxCaption:cfg.maxCaption,maxBytes:cfg.maxBytes,previewHours:cfg.previewHours,timezone:cfg.timezone};
}
export async function getPublication(req:AuthenticatedRequest,id:string){const {actorId}=await assertPublisherAccess(req);const {reconcilePublicationAcknowledgement}=await import('./socialPublisherWorker.js');return publicPublication(await reconcilePublicationAcknowledgement(id,actorId));}
export async function listPublications(req:AuthenticatedRequest,contentId:number){await assertPublisherAccess(req);await loadPublisherContent(contentId);return {rows:(await publisherRows<Publication>('SELECT * FROM social_media_publications WHERE content_id=:id ORDER BY created_at DESC,id DESC LIMIT 50',{id:contentId})).map(publicPublication)};}
export async function listPublicationQueue(req:AuthenticatedRequest,query:Record<string,unknown>){
  await assertPublisherAccess(req);
  const q=typeof query.q==='string'?query.q.trim():'';
  const offset=query.offset===undefined?0:Number(query.offset),limit=query.limit===undefined?25:Number(query.limit);
  if(q.length>100||!Number.isSafeInteger(offset)||offset<0||offset>100000||!Number.isSafeInteger(limit)||limit<1||limit>100)throw new HttpError(400,'Invalid publication search or pagination.');
  const status=typeof query.status==='string'?query.status:'';
  if(status&&!['preview','approved','processing','published','failed','unknown','cancelled','blocked','missed'].includes(status))throw new HttpError(400,'Choose an available publication status.');
  const sorts:Record<string,string>={publishAt:'p.publish_at',createdAt:'p.created_at',title:'p.title',status:'p.status'};
  const sort=query.sort===undefined?'publishAt':String(query.sort),direction=query.direction===undefined?'desc':String(query.direction);
  if(!sorts[sort]||!['asc','desc'].includes(direction))throw new HttpError(400,'Choose an available publication sort.');
  const filters:string[]=['true'],params:Record<string,unknown>={offset,limit};
  if(q){filters.push("(p.title ILIKE :q OR CAST(p.content_id AS text)=:exact)");params.q='%'+q.replace(/[\\%_]/g,'\\$&')+'%';params.exact=q.replace(/^#/,'');}
  if(status){filters.push('p.status=:status');params.status=status;}
  const where=filters.join(' AND '),[total]=await publisherRows<{count:number}>(`SELECT count(*)::int count FROM social_media_publications p JOIN social_media_contents c ON c.id=p.content_id WHERE ${where}`,params);
  const jobs=await publisherRows<Publication>(`SELECT p.* FROM social_media_publications p JOIN social_media_contents c ON c.id=p.content_id WHERE ${where}
    ORDER BY ${sorts[sort]} ${direction.toUpperCase()},p.id DESC LIMIT :limit OFFSET :offset`,params);
  return {rows:jobs.map(publicPublication),total:total.count};
}
export async function preparePublication(req:AuthenticatedRequest,contentId:number,input:{id:unknown;selection:Record<string,unknown>},options:{materialize?:typeof materializePublisherFile}={}){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['id','selection'].includes(k))||!input.selection||typeof input.selection!=='object'||Array.isArray(input.selection))throw new HttpError(400,'Choose the publication files, caption and time.');
  const {actorId}=await assertPublisherAccess(req,'update'),cfg=await readSocialPublisherConfig(),api=await readMetaApiConfig(),id=publisherUuid(input.id),origin=verifiedPublishingOrigin(req,cfg.origin);
  if(!cfg.enabled||!api.writesEnabled)throw new HttpError(409,'Enable Planner publishing and Meta writes before preparing a publication.');
  const existing=await publisherRows<Publication>('SELECT * FROM social_media_publications WHERE id=:id',{id});
  if(existing.length){if(existing[0].actor_id!==actorId||existing[0].content_id!==contentId||existing[0].provider_state.requestHash!==publisherHash(input.selection))throw new HttpError(409,'This draft identifier already belongs to a different publication.');return publicPublication(existing[0]);}
  const {brief}=await loadPublisherContent(contentId),selection=parsePublisherSelection(input.selection,brief,cfg.maxDays,Date.now(),cfg.maxCaption),contentHash=publisherContentHash(brief),files:PublisherFileSnapshot[]=[],target=await resolvePublisherTarget(api,selection.platform);
  for(const assetId of selection.assetIds){const asset=brief.assets.find(a=>a.id===assetId)!;const prepared=await (options.materialize??materializePublisherFile)(asset,undefined,selection.platform);try{files.push(prepared.snapshot);}finally{await prepared.dispose();}}
  const snapshot:PublisherSnapshot={selection,files,title:brief.title,format:publisherFormat(files.map(f=>({kind:f.kind}))),origin,accountId:target.accountId,mediaKey:randomBytes(32).toString('hex')};
  const digest=publisherHash(snapshot);
  await sequelize.transaction(async transaction=>{
    const current=await loadPublisherContent(contentId,transaction);
    if(publisherContentHash(current.brief)!==contentHash)throw new HttpError(409,'The idea changed while its files were checked. Prepare it again.');
    await publisherRows(`INSERT INTO social_media_publications(id,content_id,platform,account_id,title,actor_id,snapshot_cipher,snapshot_hash,content_hash,connection_hash,media_token_hash,publish_at,provider_state)
      VALUES(:id,:content,:platform,:account,:title,:actor,CAST(:snapshot AS jsonb),:digest,:hash,:connection,:media,:at,CAST(:state AS jsonb)) RETURNING id`,
      {id,content:contentId,platform:selection.platform,account:target.accountId,title:brief.title,actor:actorId,snapshot:JSON.stringify(encryptSecret(JSON.stringify(snapshot))),digest,hash:contentHash,connection:publisherConnectionHash(api,selection.platform),media:publisherHash(snapshot.mediaKey),at:selection.publishAt,state:JSON.stringify({requestHash:publisherHash(input.selection)})},transaction);
    await metaAudit(actorId,'planner-preview',id,{contentId,platform:selection.platform,digest,assetIds:selection.assetIds,publishAt:selection.publishAt},transaction);
  });
  return publicPublication(await loadPublication(id));
}
export async function approvePublication(req:AuthenticatedRequest,id:string,digest:unknown,confirmed:unknown){
  const {actorId}=await assertPublisherAccess(req,'update',true),cfg=await readSocialPublisherConfig(),api=await readMetaApiConfig();
  verifiedPublishingOrigin(req,cfg.origin);
  if(!cfg.enabled||!api.writesEnabled)throw new HttpError(409,'Planner publishing is disabled.');
  if(confirmed!==true||typeof digest!=='string')throw new HttpError(400,'Confirm the exact publication preview.');
  const before=await loadPublication(id),target=await resolvePublisherTarget(api,before.platform);
  await sequelize.transaction(async transaction=>{
    const {brief}=await loadPublisherContent(before.content_id,transaction),job=await loadPublication(id,transaction),snapshot=publisherSnapshot(job);
    if(job.snapshot_hash!==digest||publisherHash(snapshot)!==digest)throw new HttpError(409,'The preview changed. Open it again.');
    if(job.status==='approved'||job.status==='processing'||job.status==='published')return;
    if(job.status!=='preview'||Date.parse(job.created_at)<Date.now()-cfg.previewHours*3600000)throw new HttpError(409,'This preview is no longer available. Create a fresh preview.');
    if(publisherContentHash(brief)!==job.content_hash||publisherConnectionHash(api,job.platform)!==job.connection_hash||target.accountId!==snapshot.accountId||snapshot.origin!==publisherOrigin(cfg.origin))throw new HttpError(409,'The idea or Meta connection changed. A fresh preview is required.');
    if(!snapshot.selection.immediate&&Date.parse(job.publish_at)<Date.now()-60000)throw new HttpError(409,'The selected publication time has passed. Prepare a new preview.');
    await publisherRows(`UPDATE social_media_publications SET status='approved',approved_by=:actor,approved_at=now(),publish_at=CASE WHEN :immediate THEN now() ELSE publish_at END,updated_at=now() WHERE id=:id RETURNING id`,{id,actor:actorId,immediate:snapshot.selection.immediate},transaction);
    await metaAudit(actorId,'planner-approved',id,{digest,publishAt:job.publish_at,platform:job.platform},transaction);
  });
  return publicPublication(await loadPublication(id));
}
export async function publicationMedia(id:string,index:number,key?:string){
  const cfg=await readSocialPublisherConfig(),job=await loadPublication(id),snapshot=publisherSnapshot(job);
  if(key!==undefined){
    if(!cfg.enabled||!['approved','processing'].includes(job.status)||!job.media_expires_at||Date.parse(job.media_expires_at)<=Date.now()||!/^[a-f0-9]{64}$/.test(key)||!timingSafeEqual(Buffer.from(publisherHash(key)),Buffer.from(job.media_token_hash)))throw new HttpError(404,'Publication media is unavailable.');
  }
  if(!Number.isSafeInteger(index)||index<0||index>=snapshot.files.length)throw new HttpError(404,'Publication file not found.');
  const expected=snapshot.files[index],{brief}=await loadPublisherContent(job.content_id),asset=brief.assets.find(a=>a.id===expected.assetId);
  if(!asset||!['final_image','final_video'].includes(asset.kind))throw new HttpError(404,'The approved final file is no longer available.');
  return materializePublisherFile(asset,expected,job.platform);
}

export async function cancelPublication(req:AuthenticatedRequest,id:string,reason:unknown){
  const {actorId,canApprove}=await assertPublisherAccess(req,'update');
  if(typeof reason!=='string'||!reason.trim()||reason.length>1000)throw new HttpError(400,'Enter a cancellation reason.');
  const {reconcilePublicationAcknowledgement,expirePreparedPublicationOperations}=await import('./socialPublisherWorker.js');
  await reconcilePublicationAcknowledgement(id,actorId);
  await sequelize.transaction(async transaction=>{
    const job=await loadPublication(id,transaction);
    if(!canApprove&&(job.status!=='preview'||job.actor_id!==actorId))throw new HttpError(403,'Only a publishing manager can cancel an approved publication.');
    if(job.status==='cancelled')return;
    if(job.status==='published')throw new HttpError(409,'This post has already been published. Cancellation cannot remove a public post.');
    if(job.status==='unknown')throw new HttpError(409,'An uncertain outcome remains unknown after review. An administrator can record the provider checks and acknowledge the risk before a new preview is prepared.');
    await expirePreparedPublicationOperations(job,transaction);
    await publisherRows(`UPDATE social_media_publications SET status='cancelled',lease_key=NULL,lease_until=NULL,last_error=:reason,updated_at=now() WHERE id=:id RETURNING id`,{id,reason:reason.trim()},transaction);
    await metaAudit(actorId,'planner-cancelled',id,{reason:reason.trim()},transaction);
  });
  return publicPublication(await loadPublication(id));
}
export async function reviewUncertainPublication(req:AuthenticatedRequest,id:string,reason:unknown,confirmed:unknown){
  const {actorId,role}=await assertPublisherAccess(req,'update',true);
  if(!['admin','administrator','owner'].includes(role)||confirmed!==true||typeof reason!=='string'||!reason.trim()||reason.length>1000)throw new HttpError(403,'An administrator must record the provider checks and acknowledge duplicate-publication risk.');
  const worker=await import('./socialPublisherWorker.js');
  const current=await worker.reconcilePublicationAcknowledgement(id,actorId);
  if(current.status!=='unknown')throw new HttpError(409,'Only an uncertain publication needs this review.');
  const {getMetaOperation,reviewUncertainMetaOperation}=await import('./metaApiControlService.js');
  for(const operationId of Object.values(current.provider_state.operations??{}) as string[]){
    const operation=await getMetaOperation(operationId).catch(()=>null);
    if(operation&&['uncertain','running'].includes(operation.status)&&!operation.reviewedAt)await reviewUncertainMetaOperation(operationId,reason.trim().slice(0,500),actorId);
  }
  await sequelize.transaction(async transaction=>{
    const job=await loadPublication(id,transaction);
    if(job.status!=='unknown')throw new HttpError(409,'The publication outcome changed. Refresh its saved result.');
    await publisherRows('UPDATE social_media_publications SET reviewed_at=now(),reviewed_by=:actor,review_reason=:reason,updated_at=now() WHERE id=:id RETURNING id',{id,actor:actorId,reason:reason.trim()},transaction);
    await metaAudit(actorId,'planner-uncertain-reviewed',id,{reason:reason.trim(),duplicateRiskAcknowledged:true},transaction);
  });
  return publicPublication(await loadPublication(id));
}
