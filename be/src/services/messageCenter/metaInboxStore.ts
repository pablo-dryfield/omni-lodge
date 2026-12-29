import {randomUUID} from 'node:crypto';
import type {Transaction} from 'sequelize';
import sequelize from '../../config/database.js';
import {readMetaApiConfig,type MetaApiConfig} from '../../config/metaApiConfig.js';
import {MetaApiResource} from '../../models/MetaApi.js';
import {decryptSecret} from '../configEncryptionService.js';
import {getConfigValue,refreshConfigCacheKeys} from '../configService.js';
import {archiveMessage,rows} from './store.js';
import {contactKey,seal,unseal} from './policy.js';
import {metaAccount,normalizeMetaInboxEntry,type MetaInboxEvent} from './metaInboxPolicy.js';
import type {ConversationRow,MetaInboxChannel,MessageContent,MessageRow} from './types.js';

export const META_INBOX_KEYS=['META_INBOX_ENABLED','META_INBOX_IMPORT_BATCH_SIZE','META_INBOX_SYNC_PAGE_SIZE','META_INBOX_UPLOAD_MB','META_INBOX_MEDIA_TIMEOUT_MS','META_INBOX_HUMAN_AGENT_ENABLED','MESSAGE_CENTER_SENDS_PER_MINUTE'];
export async function metaInboxConfig(){
  await refreshConfigCacheKeys(META_INBOX_KEYS);
  return {enabled:getConfigValue('META_INBOX_ENABLED')===true,batch:Number(getConfigValue('META_INBOX_IMPORT_BATCH_SIZE')??50),
    pageSize:Number(getConfigValue('META_INBOX_SYNC_PAGE_SIZE')??25),uploadMb:Number(getConfigValue('META_INBOX_UPLOAD_MB')??25),
    mediaTimeoutMs:Number(getConfigValue('META_INBOX_MEDIA_TIMEOUT_MS')??60000),humanAgent:getConfigValue('META_INBOX_HUMAN_AGENT_ENABLED')===true,
    sendRate:Number(getConfigValue('MESSAGE_CENTER_SENDS_PER_MINUTE')??12)};
}
export function metaInboxAsset(c:MetaApiConfig,channel:MetaInboxChannel){return channel==='messenger'?c.pageId:c.instagramId;}
async function ensureMetaConversation(channel:MetaInboxChannel,asset:string,contact:string,at:Date,transaction:Transaction){
  const [c]=await rows<ConversationRow>(`INSERT INTO message_center_conversations
    (id,channel,account_key,provider_thread_id,contact_key,address_encrypted,booking_ids,last_message_at)
    VALUES(:id,:channel,:account,:contact,:key,CAST(:address AS jsonb),'{}',:at)
    ON CONFLICT(channel,account_key,provider_thread_id) DO UPDATE SET updated_at=message_center_conversations.updated_at
    RETURNING *`,{id:randomUUID(),channel,account:metaAccount(channel,asset),contact,key:contactKey(channel,contact),address:seal(contact),at},transaction);
  return c;
}
type State={readWatermark?:number;deliveredWatermark?:number;pendingReadIds?:string[];pendingDeliveredIds?:string[]};
const strings=(value:unknown)=>Array.isArray(value)?value.filter((v):v is string=>typeof v==='string').slice(-200):[];
async function applyMetaReceipts(c:ConversationRow,transaction:Transaction,receipt?:Extract<MetaInboxEvent,{kind:'receipt'}>){
  const old=c.provider_state??{},state:State={
    readWatermark:typeof old.readWatermark==='number'?old.readWatermark:0,
    deliveredWatermark:typeof old.deliveredWatermark==='number'?old.deliveredWatermark:0,
    pendingReadIds:strings(old.pendingReadIds),pendingDeliveredIds:strings(old.pendingDeliveredIds)};
  if(receipt){
    const key=receipt.status==='read'?'readWatermark':'deliveredWatermark';
    state[key]=Math.max(state[key]??0,receipt.watermark??0);
    const list=receipt.status==='read'?'pendingReadIds':'pendingDeliveredIds';
    state[list]=[...new Set([...(state[list]??[]),...receipt.ids])].slice(-200);
  }
  for(const [list,wm,status] of [['pendingDeliveredIds','deliveredWatermark','delivered'],['pendingReadIds','readWatermark','read']] as const){
    const ids=state[list]??[];
    if(ids.length){
      const matched=await rows<{provider_message_id:string;occurred_at:string}>(`SELECT provider_message_id,occurred_at FROM message_center_messages
        WHERE conversation_id=:id AND direction='outbound' AND provider_message_id IN(:ids)`,{id:c.id,ids},transaction);
      const found=new Set(matched.map(m=>m.provider_message_id));
      state[list]=ids.filter(id=>!found.has(id));
      state[wm]=Math.max(state[wm]??0,...matched.map(m=>new Date(m.occurred_at).getTime()));
    }
    if((state[wm]??0)>0)await rows(`UPDATE message_center_messages SET delivery_status=:status,updated_at=now()
      WHERE conversation_id=:id AND direction='outbound' AND occurred_at<=:at
      AND (delivery_status IS NULL OR delivery_status NOT IN(${status==='read'?"'read'":"'read','delivered'"})) RETURNING id`,
      {id:c.id,status,at:new Date(state[wm]!)},transaction);
  }
  await rows('UPDATE message_center_conversations SET provider_state=CAST(:state AS jsonb) WHERE id=:id RETURNING id',
    {id:c.id,state:JSON.stringify({...old,...state})},transaction);
}
export async function archiveMetaInboxEvent(channel:MetaInboxChannel,asset:string,event:MetaInboxEvent,transaction:Transaction){
  const c=await ensureMetaConversation(channel,asset,event.contactId,event.at,transaction);
  // Receipt-only activity never updates last_inbound_at or opens a reply window.
  if(event.kind==='receipt'){await applyMetaReceipts(c,transaction,event);return c;}
  if(event.kind==='revoke'){
    // Keep an empty tombstone even if the deletion arrives before the message.
    // Do not update last_inbound_at: removing a message is not a new conversation.
    await rows(`INSERT INTO message_center_messages(id,conversation_id,provider_message_id,direction,content_encrypted,occurred_at)
      VALUES(:message,:id,:provider,:direction,CAST(:content AS jsonb),:at)
      ON CONFLICT(conversation_id,provider_message_id) DO UPDATE SET content_encrypted=EXCLUDED.content_encrypted,updated_at=now() RETURNING id`,
      {message:randomUUID(),id:c.id,provider:event.providerId,direction:event.direction,at:event.at,
        content:seal({text:'',revoked:true,meta:{attachments:[],deleted:true,providerEventAt:event.at.toISOString()}})},transaction);
    return c;
  }
  const [existing]=await rows<MessageRow>('SELECT * FROM message_center_messages WHERE conversation_id=:id AND provider_message_id=:provider',
    {id:c.id,provider:event.providerId},transaction);
  const previous=existing?unseal<MessageContent>(existing.content_encrypted):null;
  if(previous?.revoked)return c;
  const observed=Date.parse(event.content.meta?.providerEventAt??event.at.toISOString());
  if(previous?.meta?.providerEventAt&&Date.parse(previous.meta.providerEventAt)>observed)return c;
  await archiveMessage({channel,account:metaAccount(channel,asset),threadId:event.contactId,address:event.contactId,
    providerId:event.providerId,direction:event.direction,content:event.content,
    // Echoes, edits and retries retain the original date and cannot reopen the window.
    at:existing?new Date(existing.occurred_at):event.at,contextId:event.contextId,
    status:event.direction==='outbound'?'sent':'received',transaction});
  await MetaApiResource.upsert({host:'facebook',assetId:asset,resourceId:event.contactId,seenAt:new Date()},{transaction});
  const [updated]=await rows<ConversationRow>('SELECT * FROM message_center_conversations WHERE id=:id FOR UPDATE',{id:c.id},transaction);
  await applyMetaReceipts(updated,transaction);
  return updated;
}
/** Durable, bounded normalization of already authenticated webhook envelopes.
 * No provider calls or external sends occur in this transaction. */
export async function processMetaInboxWebhooks(){
  const config=await metaInboxConfig();
  if(!config.enabled)return {processed:0};
  const c=await readMetaApiConfig();
  if(!c.tokens.page||!c.pageId&&!c.instagramId)return {processed:0};
  return sequelize.transaction(async transaction=>{
    const events=await rows<{id:string;asset_id:string;object_type:string;payload_cipher:Parameters<typeof decryptSecret>[0]}>(
      `SELECT e.id,e.asset_id,e.object_type,e.payload_cipher FROM meta_api_webhook_events e
       LEFT JOIN message_center_meta_receipts r ON r.event_id=e.id
       WHERE r.event_id IS NULL AND e.object_type IN('page','instagram')
       ORDER BY e.created_at,e.id LIMIT :batch FOR UPDATE OF e SKIP LOCKED`,{batch:config.batch},transaction);
    let processed=0;
    const work:Array<{channel:MetaInboxChannel;asset:string;event:MetaInboxEvent}>=[];
    for(const entry of events){
      const channel:MetaInboxChannel=entry.object_type==='instagram'?'instagram':'messenger';
      const asset=metaInboxAsset(c,channel);
      const normalized=asset&&entry.asset_id===asset?normalizeMetaInboxEntry(channel,asset,JSON.parse(decryptSecret(entry.payload_cipher))):[];
      for(const event of normalized)work.push({channel,asset,event});
      await rows(`INSERT INTO message_center_meta_receipts(event_id,disposition) VALUES(:id,:state)
        ON CONFLICT(event_id) DO NOTHING RETURNING event_id`,{id:entry.id,state:normalized.length?'processed':'ignored'},transaction);
      processed+=normalized.length;
    }
    // Deterministic contact lock order also works across concurrent workers.
    work.sort((a,b)=>(a.channel+':'+a.asset+':'+a.event.contactId).localeCompare(b.channel+':'+b.asset+':'+b.event.contactId)||a.event.at.getTime()-b.event.at.getTime());
    for(const item of work)await archiveMetaInboxEvent(item.channel,item.asset,item.event,transaction);
    return {processed};
  });
}
