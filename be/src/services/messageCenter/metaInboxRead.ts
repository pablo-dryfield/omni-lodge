import type {AuthenticatedRequest} from '../../types/AuthenticatedRequest.js';
import HttpError from '../../errors/HttpError.js';
import sequelize from '../../config/database.js';
import {createHash} from 'node:crypto';
import {MetaApiState} from '../../models/MetaApi.js';
import {readMetaApiConfig,type MetaApiConfig} from '../../config/metaApiConfig.js';
import {performMetaGraphRequest} from '../metaApiTransport.js';
import {assertMessageAccess} from './access.js';
import {conversation,rows} from './store.js';
import {unseal} from './policy.js';
import {archiveMetaInboxEvent,metaInboxAsset,metaInboxConfig} from './metaInboxStore.js';
import {isMetaInboxChannel,metaAccount,metaMediaUrl,metaSocialUrl,metaScopedId,metaMessageId} from './metaInboxPolicy.js';
import type {ConversationRow,MetaInboxChannel,MetaInboxAttachment} from './types.js';

export async function metaInboxContext(req:AuthenticatedRequest,action='view'){
  await assertMessageAccess(req,action);
  const inbox=await metaInboxConfig();
  if(!inbox.enabled)throw new HttpError(503,'Messenger and Instagram inbox is disabled in Control Panel.');
  const api=await readMetaApiConfig();
  if(!api.tokens.page)throw new HttpError(409,'Connect the business Facebook account before using its inbox.');
  if((await metaInboxConnectionHealth(api)).valid===false)throw new HttpError(409,'The business connection expired or was revoked. Reconnect it in Social Media → Meta.');
  return {inbox,api};
}
export async function metaInboxConnectionHealth(api:MetaApiConfig){
  const saved=(await MetaApiState.findByPk('credential:page'))?.data;
  const current=saved?.fingerprint===createHash('sha256').update(api.tokens.page).digest('hex')?saved:null;
  const expired=[current?.expiresAt,current?.dataAccessExpiresAt].some(v=>typeof v==='string'&&Date.parse(v)<=Date.now());
  return {valid:expired?false:typeof current?.valid==='boolean'?current.valid:null,checkedAt:current?.checkedAt??null};
}
export function assertMetaConversation(c:ConversationRow,api:MetaApiConfig):asserts c is ConversationRow&{channel:MetaInboxChannel}{
  if(!isMetaInboxChannel(c.channel)||c.account_key!==metaAccount(c.channel,metaInboxAsset(api,c.channel)))
    throw new HttpError(409,'This conversation belongs to a different business connection.');
}
function pageCursor(value:unknown){
  if(value===undefined||value===null||value==='')return undefined;
  if(typeof value!=='string'||value.length>4000||/[\r\n\0]/.test(value))throw new HttpError(400,'Invalid conversation cursor.');
  return value;
}
export async function readMetaInboxGraph(api:MetaApiConfig,channel:MetaInboxChannel,path:string,query:Record<string,string>){
  const asset=metaInboxAsset(api,channel);
  if(!metaScopedId(asset))throw new HttpError(409,'Select the business account for this channel first.');
  const r=await performMetaGraphRequest(api,{feature:channel,credential:'page',method:'GET',path,assetId:asset,query,body:{},reason:'Message Center provider refresh',presetId:null});
  if(r.errorCode||r.httpStatus!==200)throw new HttpError(r.httpStatus===401||r.httpStatus===403?409:502,r.message||'The provider history could not be refreshed.');
  return r.data as Record<string,any>;
}
function nextCursor(data:Record<string,any>){
  return data.paging?.next&&typeof data.paging?.cursors?.after==='string'?pageCursor(data.paging.cursors.after)??null:null;
}
function peer(participants:unknown,asset:string){
  if(!Array.isArray(participants)||participants.length!==2)return null;
  if(!participants.some(p=>p?.id===asset))return null;
  const other=participants.find(p=>p?.id!==asset);
  return metaScopedId(other?.id)?{id:String(other.id),name:typeof other.name==='string'?other.name.slice(0,256):typeof other.username==='string'?other.username.slice(0,256):null}:null;
}
export async function syncMetaInboxConversations(req:AuthenticatedRequest,channel:MetaInboxChannel,rawCursor?:unknown){
  const {inbox,api}=await metaInboxContext(req),asset=metaInboxAsset(api,channel),cursor=pageCursor(rawCursor);
  // Facebook Login discovers Instagram conversations through its linked Page;
  // participants and local storage remain scoped to the Instagram business ID.
  const data=await readMetaInboxGraph(api,channel,`${api.pageId}/conversations`,{fields:'id,updated_time,participants',platform:channel,limit:String(inbox.pageSize),...(cursor?{after:cursor}:{})});
  let imported=0;
  for(const thread of (Array.isArray(data.data)?data.data:[]).slice(0,inbox.pageSize)){
    const contact=peer(thread?.participants?.data,asset),id=metaMessageId(thread?.id),at=new Date(thread?.updated_time);
    if(!contact||!id||!Number.isFinite(at.getTime())||at.getTime()>Date.now()+300000)continue;
    await sequelize.transaction(async transaction=>{
      // Reuse stable recipient-scoped threads, so webhooks and provider reads cannot fork a chat.
      const {randomUUID}=await import('node:crypto');
      const {contactKey,seal}=await import('./policy.js');
      await rows(`INSERT INTO message_center_conversations(id,channel,account_key,provider_thread_id,contact_key,address_encrypted,display_name,booking_ids,last_message_at,provider_state)
        VALUES(:id,:channel,:account,:contact,:key,CAST(:address AS jsonb),:name,'{}',:at,CAST(:state AS jsonb))
        ON CONFLICT(channel,account_key,provider_thread_id) DO UPDATE SET
          display_name=COALESCE(EXCLUDED.display_name,message_center_conversations.display_name),
          provider_state=message_center_conversations.provider_state||EXCLUDED.provider_state,updated_at=now() RETURNING id`,
        {id:randomUUID(),channel,account:metaAccount(channel,asset),contact:contact.id,key:contactKey(channel,contact.id),address:seal(contact.id),name:contact.name,at,state:JSON.stringify({graphThreadId:id})},transaction);
    });
    imported++;
  }
  return {imported,nextCursor:nextCursor(data)};
}
function graphAttachments(message:Record<string,any>):MetaInboxAttachment[]{
  const result:MetaInboxAttachment[]=[];
  for(const a of (Array.isArray(message.attachments?.data)?message.attachments.data:[]).slice(0,20)){
    const type=a.image_data?'image':a.video_data?'video':a.mime_type?.startsWith('audio/')?'audio':'file';
    const url=metaMediaUrl(a.image_data?.url??a.video_data?.url??a.file_url);
    result.push({type,...(url?{url}:{}),...(metaMessageId(a.id)?{id:a.id}:{}),
      ...(typeof a.name==='string'?{name:a.name.slice(0,256)}:{}),...(typeof a.mime_type==='string'?{contentType:a.mime_type.slice(0,120)}:{}),
      ...(Number.isSafeInteger(a.size)&&a.size>=0?{size:a.size}:{})});
  }
  for(const a of (Array.isArray(message.shares?.data)?message.shares.data:[]).slice(0,20)){
    const url=metaSocialUrl(a.url);result.push({type:typeof a.type==='string'?a.type:'share',...(url?{url}:{}),...(typeof a.name==='string'?{name:a.name.slice(0,256)}:{})});
  }
  return result;
}
export async function syncMetaInboxConversation(req:AuthenticatedRequest,id:string,rawCursor?:unknown){
  const {inbox,api}=await metaInboxContext(req),c=await conversation(id);assertMetaConversation(c,api);
  const contact=unseal<string>(c.address_encrypted),asset=metaInboxAsset(api,c.channel),cursor=pageCursor(rawCursor);
  let threadId=metaMessageId(c.provider_state?.graphThreadId);
  if(!threadId){
    const found=await readMetaInboxGraph(api,c.channel,`${api.pageId}/conversations`,{fields:'id,participants',platform:c.channel,user_id:contact,limit:'25'});
    const exact=(Array.isArray(found.data)?found.data:[]).filter((t:any)=>peer(t?.participants?.data,asset)?.id===contact);
    if(exact.length!==1||!metaMessageId(exact[0].id))throw new HttpError(409,'The provider did not return one verified conversation for this contact.');
    threadId=exact[0].id;
    await rows(`UPDATE message_center_conversations SET provider_state=provider_state||CAST(:state AS jsonb),display_name=COALESCE(:name,display_name) WHERE id=:id RETURNING id`,{id,name:peer(exact[0].participants.data,asset)?.name??null,state:JSON.stringify({graphThreadId:threadId})});
  }
  const fields='id,created_time,from,to,message,attachments,shares{name,type,url,id}'+(c.channel==='instagram'?',reply_to,is_unsupported':'');
  const data=await readMetaInboxGraph(api,c.channel,`${threadId}/messages`,{fields,limit:String(inbox.pageSize),...(cursor?{after:cursor}:{})});
  let imported=0;
  await sequelize.transaction(async transaction=>{
    for(const m of (Array.isArray(data.data)?data.data:[]).slice(0,inbox.pageSize)){
      const mid=metaMessageId(m?.id),from=metaScopedId(m?.from?.id),to=Array.isArray(m?.to?.data)?m.to.data:[];
      const inbound=from===contact&&to.length===1&&to[0]?.id===asset;
      const outbound=from===asset&&to.length===1&&to[0]?.id===contact;
      const at=new Date(m?.created_time);
      if(!mid||!inbound&&!outbound||!Number.isFinite(at.getTime())||at.getTime()>Date.now()+300000)continue;
      await archiveMetaInboxEvent(c.channel,asset,{kind:'message',contactId:contact,providerId:mid,direction:inbound?'inbound':'outbound',at,
        content:{text:typeof m.message==='string'?m.message.slice(0,20000):'',meta:{attachments:graphAttachments(m),unsupported:m.is_unsupported===true,providerEventAt:new Date().toISOString()}},
        contextId:metaMessageId(m.reply_to?.mid)},transaction);
      imported++;
    }
  });
  return {imported,nextCursor:nextCursor(data),historyLimited:c.channel==='instagram'};
}
