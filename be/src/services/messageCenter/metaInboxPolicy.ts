import {createHash} from 'node:crypto';
import HttpError from '../../errors/HttpError.js';
import type {MetaInboxChannel,MetaInboxAttachment,MessageContent} from './types.js';

export const isMetaInboxChannel=(value:unknown):value is MetaInboxChannel=>value==='messenger'||value==='instagram';
export const metaScopedId=(value:unknown):string|null=>typeof value==='string'&&/^[1-9]\d{0,39}$/.test(value)?value:null;
export const metaMessageId=(value:unknown):string|null=>typeof value==='string'&&/^[A-Za-z0-9_][A-Za-z0-9_:.=-]{0,255}$/.test(value)?value:null;
export const metaAccount=(channel:MetaInboxChannel,assetId:string)=>`meta:${channel}:${assetId}`;
const object=(value:unknown):Record<string,any>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,any>:{};

/** These fixed CDN boundaries protect credential-free attachment downloads.
 * Social post links are displayed as links, never fetched as media. */
export function metaMediaUrl(value:unknown):string|null{
  if(typeof value!=='string'||value.length>8000)return null;
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443')return null;
    const domains=['fbcdn.net','fbsbx.com','cdninstagram.com'];
    if(!domains.some(d=>u.hostname===d||u.hostname.endsWith('.'+d)))return null;
    return u.href;
  }catch{return null;}
}
export function metaSocialUrl(value:unknown):string|null{
  if(typeof value!=='string'||value.length>3000)return null;
  try{
    const u=new URL(value);
    if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443')return null;
    if(!['facebook.com','instagram.com','threads.com','threads.net'].some(d=>u.hostname===d||u.hostname.endsWith('.'+d)))return null;
    return u.href;
  }catch{return null;}
}
function attachments(value:unknown):MetaInboxAttachment[]{
  if(!Array.isArray(value))return [];
  return value.slice(0,20).map(raw=>{
    const a=object(raw),p=object(a.payload),type=typeof a.type==='string'?a.type.slice(0,40):'unknown';
    const social=['share','ig_post','post','ig_reel','reel','story_mention'].includes(type);
    const url=(social?metaSocialUrl(p.url):metaMediaUrl(p.url))??undefined;
    return {type,url,...(metaMessageId(p.attachment_id)?{id:p.attachment_id}:{}),
      ...(typeof p.title==='string'?{name:p.title.slice(0,256)}:{})};
  });
}
export type MetaInboxEvent=
  |{kind:'message';contactId:string;providerId:string;direction:'inbound'|'outbound';at:Date;content:MessageContent;contextId:string|null}
  |{kind:'receipt';contactId:string;status:'delivered'|'read';at:Date;ids:string[];watermark:number|null}
  |{kind:'revoke';contactId:string;providerId:string;direction:'inbound'|'outbound';at:Date};

function eventDate(value:unknown,now:number):Date|null{
  let time=typeof value==='number'?value:NaN;
  if(time>0&&time<1e12)time*=1000;
  return Number.isSafeInteger(time)&&time>=946684800000&&time<=now+300000?new Date(time):null;
}
export function normalizeMetaInboxEntry(channel:MetaInboxChannel,assetId:string,input:unknown,now=Date.now()):MetaInboxEvent[]{
  if(!isMetaInboxChannel(channel))return [];
  const entry=object(input);
  if(entry.id!==assetId||!Array.isArray(entry.messaging))return [];
  const result:MetaInboxEvent[]=[];
  for(const raw of entry.messaging.slice(0,100)){
    const e=object(raw),sender=metaScopedId(object(e.sender).id),recipient=metaScopedId(object(e.recipient).id);
    if(!sender||!recipient||sender===recipient)continue;
    const message=object(e.message),echo=message.is_echo===true;
    const inbound=recipient===assetId&&sender!==assetId;
    const outbound=echo&&sender===assetId&&recipient!==assetId;
    if(!inbound&&!outbound)continue;
    const contactId=inbound?sender:recipient;
    const at=eventDate(e.timestamp??entry.time,now);
    if(!at)continue;
    const mid=metaMessageId(message.mid);
    if(mid){
      if(message.is_deleted===true||message.is_unsent===true){result.push({kind:'revoke',contactId,providerId:mid,direction:inbound?'inbound':'outbound',at});continue;}
      const media=attachments(message.attachments);
      const text=typeof message.text==='string'?message.text.slice(0,20000):'';
      result.push({kind:'message',contactId,providerId:mid,direction:inbound?'inbound':'outbound',at,
        content:{text,meta:{attachments:media,providerEventAt:at.toISOString(),unsupported:message.is_unsupported===true||(!text&&!media.length)}},
        contextId:metaMessageId(object(message.reply_to).mid)});
      continue;
    }
    if(!inbound)continue;
    const read=object(e.read),delivery=object(e.delivery);
    if(Object.keys(read).length||Object.keys(delivery).length){
      const receipt=Object.keys(read).length?read:delivery;
      const ids=(Array.isArray(receipt.mids)?receipt.mids:[receipt.mid]).filter((v:unknown)=>metaMessageId(v)).slice(0,100) as string[];
      const wm=eventDate(receipt.watermark,now)?.getTime()??null;
      if(ids.length||wm)result.push({kind:'receipt',contactId,status:Object.keys(read).length?'read':'delivered',at,ids,watermark:wm});
      continue;
    }
    const postback=object(e.postback);
    if(typeof postback.title==='string'){
      const id=metaMessageId(postback.mid)??'postback:'+createHash('sha256').update(JSON.stringify(e)).digest('hex');
      result.push({kind:'message',contactId,providerId:id,direction:'inbound',at,content:{text:postback.title.slice(0,2000),type:'postback'},contextId:null});
    }
  }
  return result;
}
export function nextMetaDeliveryStatus(previous:string|null,next:string):string{
  const rank:Record<string,number>={accepted:1,sent:2,delivered:3,read:4};
  if(next==='failed')return ['delivered','read'].includes(previous??'')?previous!:'failed';
  return (rank[next]??0)>(rank[previous??'']??0)?next:previous??next;
}
export function metaReplyWindow(lastInboundAt:string|Date|null,humanAgent:boolean,allowHumanAgent:boolean,now=Date.now()){
  const at=lastInboundAt?new Date(lastInboundAt).getTime():NaN;
  if(!Number.isFinite(at)||at>now+60000)throw new HttpError(409,'Wait for a customer message before replying.');
  const age=now-at;
  if(age<86400000)return {humanAgent:false,expiresAt:new Date(at+86400000).toISOString()};
  if(humanAgent&&allowHumanAgent&&age<7*86400000)return {humanAgent:true,expiresAt:new Date(at+7*86400000).toISOString()};
  throw new HttpError(409,allowHumanAgent&&age<7*86400000?'The standard reply window closed. Choose a manual human-agent support reply.':'The reply window closed. Ask the customer to send a new message.');
}
export function messageContainsBookingReference(text:string,reference:string){
  if(reference.length<2||reference.length>120)return false;
  const escaped=reference.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
  return new RegExp('(^|[^A-Z0-9])'+escaped+'(?=$|[^A-Z0-9])','i').test(text);
}
