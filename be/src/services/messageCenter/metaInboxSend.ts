import type {AuthenticatedRequest} from '../../types/AuthenticatedRequest.js';
import HttpError from '../../errors/HttpError.js';
import sequelize from '../../config/database.js';
import {MetaApiState} from '../../models/MetaApi.js';
import {prepareMetaOperation,executeMetaOperation,getMetaOperation,reviewUncertainMetaOperation,metaAudit} from '../metaApiControlService.js';
import {conversation,rows} from './store.js';
import {requireUuid,textField,payloadHash,seal,unseal} from './policy.js';
import {metaInboxContext,assertMetaConversation} from './metaInboxRead.js';
import {metaInboxAsset} from './metaInboxStore.js';
import {metaMessageId,metaReplyWindow} from './metaInboxPolicy.js';

type Media={id:string;channel:string;account_key:string;actor_id:number;attachment_id:string;media_type:string;filename:string;content_type:string;bytes:number};
type Draft={text:string;media?:{id:string;type:string;filename:string;contentType:string;bytes:number};replyTo:string|null;humanAgent:boolean};
type Outbox={id:string;actor_id:number;conversation_id:string;operation_id:string|null;content_hash:string;content_encrypted:unknown;status:string;provider_message_id:string|null;reviewed_at:string|null;review_reason:string|null;last_error:string|null};
const reviewer=(req:AuthenticatedRequest)=>['admin','owner'].includes(req.authContext?.roleSlug??'');
async function claimSendBudget(account:string,id:string,limit:number){
  await sequelize.transaction(async transaction=>{
    const key='inbox-send-budget:'+account;
    await MetaApiState.bulkCreate([{id:key,data:{attempts:[]}}],{ignoreDuplicates:true,transaction});
    const state=await MetaApiState.findByPk(key,{transaction,lock:transaction.LOCK.UPDATE});
    if(!state)throw new HttpError(409,'The send budget changed.');
    const now=Date.now(),attempts=(Array.isArray(state.data.attempts)?state.data.attempts:[])
      .filter((a:any)=>typeof a?.id==='string'&&typeof a?.at==='number'&&a.at>now-60000);
    if(attempts.some((a:any)=>a.id===id))return;
    if(attempts.length>=limit)throw new HttpError(429,'The account send limit was reached. Wait a minute before confirming this saved reply.');
    await state.update({data:{attempts:[...attempts,{id,at:now}]}},{transaction});
  });
}
async function ownedOutbox(req:AuthenticatedRequest,id:string){
  const [o]=await rows<Outbox>('SELECT * FROM message_center_meta_outbox WHERE id=:id',{id:requireUuid(id)});
  if(!o||o.actor_id!==req.authContext!.id&&!reviewer(req))throw new HttpError(404,'Reply preview not found.');
  return o;
}
function sendStatus(operation:{status:string;expiresAt?:string},providerId:string|null){
  if(operation.status==='prepared'&&operation.expiresAt&&Date.parse(operation.expiresAt)<=Date.now())return 'expired';
  return operation.status==='completed'?(providerId?'sent':'unknown'):operation.status==='failed'?'failed':operation.status==='uncertain'?'unknown':operation.status==='expired'?'expired':operation.status==='running'?'sending':'prepared';
}
export async function metaInboxReplyResult(req:AuthenticatedRequest,id:string){
  const {api}=await metaInboxContext(req);
  return sequelize.transaction(async transaction=>{
  // Serialize local observations before reading the provider operation. An older
  // concurrent poll must never overwrite a later completed send acknowledgement.
  const [o]=await rows<Outbox>('SELECT * FROM message_center_meta_outbox WHERE id=:id FOR UPDATE',{id:requireUuid(id)},transaction);
  if(!o||o.actor_id!==req.authContext!.id&&!reviewer(req))throw new HttpError(404,'Reply preview not found.');
  const [c]=await rows<import('./types.js').ConversationRow>('SELECT * FROM message_center_conversations WHERE id=:id',{id:o.conversation_id},transaction);
  if(!c)throw new HttpError(404,'Conversation not found.');assertMetaConversation(c,api);
  const draft=unseal<Draft>(o.content_encrypted);
  if(!o.operation_id)return {id:o.id,conversationId:c.id,status:o.status==='prepared'?'expired':o.status,draft,providerId:o.provider_message_id,error:o.last_error,canConfirm:false,canReview:reviewer(req),reviewedAt:o.reviewed_at};
  const operation=await getMetaOperation(o.operation_id,{transaction,config:api}),result=operation.result as {data?:{message_id?:unknown;recipient_id?:unknown};message?:string}|null;
  const providerId=metaMessageId(result?.data?.message_id),recipient=unseal<string>(c.address_encrypted);
  const verified=providerId&&result?.data?.recipient_id===recipient?providerId:null;
  const status=sendStatus(operation,verified);
  const error=result?.message??(operation.status==='completed'&&!verified?'Meta did not return a verifiable send acknowledgement.':null);
  await rows(`UPDATE message_center_meta_outbox SET status=:status,provider_message_id=:provider,last_error=:error,updated_at=now() WHERE id=:id RETURNING id`,{id:o.id,status,provider:verified,error:error?.slice(0,500)??null},transaction);
  // Send API IDs and history/echo IDs can differ on Instagram. Only provider
  // history or signed echoes create transcript rows; never guess an alias or
  // insert a second bubble by matching message text and timestamps.
  return {id:o.id,conversationId:c.id,status,draft,providerId:verified,error,digest:operation.digest,expiresAt:operation.expiresAt,
    canConfirm:o.actor_id===req.authContext!.id,canReview:reviewer(req),reviewedAt:o.reviewed_at??operation.reviewedAt,reviewReason:o.review_reason??operation.reviewReason};
  });
}
export async function prepareMetaInboxReply(req:AuthenticatedRequest,raw:Record<string,unknown>){
  const {api,inbox}=await metaInboxContext(req,'create'),id=requireUuid(raw.id),conversationId=requireUuid(raw.conversationId);
  if(Object.keys(raw).some(k=>!['id','conversationId','text','mediaId','replyTo','humanAgent'].includes(k)))throw new HttpError(400,'Unknown reply field.');
  const c=await conversation(conversationId);assertMetaConversation(c,api);
  const window=metaReplyWindow(c.last_inbound_at,raw.humanAgent===true,inbox.humanAgent),text=textField(raw.text,1000,'Message');
  let media:Media|undefined;
  if(raw.mediaId){
    [media]=await rows<Media>('SELECT * FROM message_center_meta_media WHERE id=:id',{id:requireUuid(raw.mediaId)});
    if(!media||media.channel!==c.channel||media.account_key!==c.account_key||media.actor_id!==req.authContext!.id)throw new HttpError(404,'Choose a media upload from this account.');
  }
  if(!text&&!media)throw new HttpError(400,'Write a message or attach a file.');
  if(text&&media)throw new HttpError(400,'Send the text and attachment as separate replies.');
  const replyTo=raw.replyTo?textField(raw.replyTo,256,'Original message',true):null;
  if(replyTo){
    const [m]=await rows<{content_encrypted:unknown}>('SELECT content_encrypted FROM message_center_messages WHERE conversation_id=:id AND provider_message_id=:provider',{id:c.id,provider:replyTo});
    if(!m||unseal<{revoked?:boolean}>(m.content_encrypted).revoked)throw new HttpError(404,'Choose an available message in this conversation.');
  }
  const draft:Draft={text,replyTo,humanAgent:window.humanAgent,...(media?{media:{id:media.id,type:media.media_type,filename:media.filename,contentType:media.content_type,bytes:media.bytes}}:{})};
  const hash=payloadHash({account:c.account_key,recipient:c.contact_key,draft});
  const [previous]=await rows<Outbox>('SELECT * FROM message_center_meta_outbox WHERE id=:id',{id});
  if(previous){if(previous.actor_id!==req.authContext!.id||previous.content_hash!==hash||previous.conversation_id!==c.id)throw new HttpError(409,'This reply was already prepared with different content.');return metaInboxReplyResult(req,id);}
  const [unresolved]=await rows(`SELECT o.id FROM message_center_meta_outbox o LEFT JOIN meta_api_operations m ON m.id=o.operation_id
    WHERE o.content_hash=:hash AND o.status='unknown' AND o.reviewed_at IS NULL AND m.reviewed_at IS NULL LIMIT 1`,{hash});
  if(unresolved)throw new HttpError(409,'A matching reply has an uncertain outcome. Inspect its saved result before sending again.');
  const recipient=unseal<string>(c.address_encrypted),asset=metaInboxAsset(api,c.channel);
  const message=media?{attachment:{type:media.media_type,payload:{attachment_id:media.attachment_id}}}:{text};
  // Facebook Login uploads attachments through the linked Page. Instagram
  // text may also accept the IG account route, but uploaded attachment IDs
  // require this Page route with an explicit Instagram platform selection.
  const prepared=await prepareMetaOperation({feature:c.channel,credential:'page',method:'POST',assetId:asset,path:`${api.pageId}/messages`,query:{},
    body:{recipient:{id:recipient},message,messaging_type:window.humanAgent?'MESSAGE_TAG':'RESPONSE',...(c.channel==='instagram'?{platform:'instagram'}:{}),
      ...(window.humanAgent?{tag:'HUMAN_AGENT'}:{}),...(replyTo?{reply_to:{mid:replyTo}}:{})},reason:'Staff-confirmed Message Center reply',presetId:null},req.authContext!.id);
  await rows(`INSERT INTO message_center_meta_outbox(id,conversation_id,actor_id,operation_id,content_hash,content_encrypted,reply_to)
    VALUES(:id,:conversation,:actor,:operation,:hash,CAST(:content AS jsonb),:reply) ON CONFLICT(id) DO NOTHING RETURNING id`,
    {id,conversation:c.id,actor:req.authContext!.id,operation:prepared.id,hash,content:seal(draft),reply:replyTo});
  const actual=await ownedOutbox(req,id);
  if(actual.content_hash!==hash||actual.conversation_id!==c.id)throw new HttpError(409,'This reply preview changed.');
  return metaInboxReplyResult(req,id);
}
export async function sendMetaInboxReply(req:AuthenticatedRequest,id:string,digest:unknown,confirmed:unknown){
  const {api,inbox}=await metaInboxContext(req,'create'),o=await ownedOutbox(req,id),c=await conversation(o.conversation_id);assertMetaConversation(c,api);
  if(o.actor_id!==req.authContext!.id)throw new HttpError(403,'Only the staff member who prepared this reply can confirm it.');
  if(confirmed!==true||typeof digest!=='string')throw new HttpError(400,'Confirm the saved reply preview.');
  if(!o.operation_id)throw new HttpError(409,'The saved provider operation is unavailable.');
  const operation=await getMetaOperation(o.operation_id);
  if(operation.digest!==digest)throw new HttpError(409,'The reply differs from its saved preview.');
  if(operation.status!=='prepared')return metaInboxReplyResult(req,id);
  const request=operation.request as {path?:string;body?:{platform?:string}};
  if(c.channel==='instagram'&&(request.path!==`${api.pageId}/messages`||request.body?.platform!=='instagram'))throw new HttpError(409,'Instagram reply routing changed. Prepare a fresh reply preview.');
  if(process.env.DISABLE_OUTBOUND_MESSAGES==='true')throw new HttpError(503,'Outbound messages are disabled in this environment. No message was sent.');
  const draft=unseal<Draft>(o.content_encrypted);
  if(draft.humanAgent&&!inbox.humanAgent)throw new HttpError(409,'Human-agent replies were disabled. Prepare a new reply.');
  metaReplyWindow(c.last_inbound_at,draft.humanAgent,inbox.humanAgent);
  if(Date.parse(operation.expiresAt)<=Date.now())throw new HttpError(409,'This reply preview expired. Prepare a new reply.');
  await claimSendBudget(c.account_key,o.id,inbox.sendRate);
  try{await executeMetaOperation(o.operation_id,digest,req.authContext!.id);}
  catch(error){
    // A competing confirmation can have claimed this exact operation. Inspect
    // its durable outcome; never prepare or submit a replacement automatically.
    const latest=await getMetaOperation(o.operation_id);
    if(latest.status==='prepared')throw error;
  }
  return metaInboxReplyResult(req,id);
}
export async function reviewMetaInboxReply(req:AuthenticatedRequest,id:string,reason:unknown,confirmed:unknown){
  const {api}=await metaInboxContext(req,'update');
  if(!reviewer(req))throw new HttpError(403,'An administrator must reconcile an uncertain reply.');
  const o=await ownedOutbox(req,id),c=await conversation(o.conversation_id);assertMetaConversation(c,api);
  const note=textField(reason,500,'Review reason',true);
  if(confirmed!==true||note.length<10)throw new HttpError(400,'Record your provider checks and explicitly acknowledge that sending again may create a duplicate.');
  const current=await metaInboxReplyResult(req,id);
  if(current.status!=='unknown')throw new HttpError(409,'This reply does not have an uncertain outcome.');
  if(o.operation_id){const operation=await getMetaOperation(o.operation_id);if(operation.status==='uncertain')await reviewUncertainMetaOperation(o.operation_id,note,req.authContext!.id);}
  await sequelize.transaction(async transaction=>{
    await rows('UPDATE message_center_meta_outbox SET reviewed_at=now(),reviewed_by=:actor,review_reason=:reason,updated_at=now() WHERE id=:id RETURNING id',{id,actor:req.authContext!.id,reason:note},transaction);
    await metaAudit(req.authContext!.id,'inbox-uncertain-reviewed',id,{reason:note,duplicateRiskAcknowledged:true},transaction);
  });
  return metaInboxReplyResult(req,id);
}
export async function metaInboxReplyAttempts(req:AuthenticatedRequest,id:string,offset=0){
  const {api}=await metaInboxContext(req),c=await conversation(id);assertMetaConversation(c,api);
  if(!Number.isSafeInteger(offset)||offset<0||offset>100000)throw new HttpError(400,'Invalid page.');
  const found=await rows<{id:string;actor_id:number;status:string;content_encrypted:unknown;created_at:string;reviewed_at:string|null;operation_status:string|null;executed_at:string|null}>(
    `SELECT o.id,o.actor_id,o.status,o.content_encrypted,o.created_at,o.reviewed_at,m.status AS operation_status,m.executed_at
      FROM message_center_meta_outbox o LEFT JOIN meta_api_operations m ON m.id=o.operation_id
      WHERE o.conversation_id=:id AND (m.executed_at IS NOT NULL OR o.status IN('failed','unknown','sending'))
      AND (o.status IN('failed','unknown','sending') OR m.status IN('failed','uncertain','running'))
      ORDER BY o.created_at DESC,o.id DESC LIMIT 26 OFFSET :offset`,{id:c.id,offset});
  return {rows:found.slice(0,25).map(o=>({id:o.id,status:o.operation_status==='uncertain'?'unknown':o.operation_status==='running'?'sending':o.operation_status==='failed'?'failed':o.status,
    draft:unseal<Draft>(o.content_encrypted),createdAt:o.created_at,reviewedAt:o.reviewed_at,canOpen:o.actor_id===req.authContext!.id||reviewer(req)})),hasMore:found.length>25};
}
