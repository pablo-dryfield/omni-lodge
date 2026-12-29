import {randomUUID,createHash,createHmac} from 'node:crypto';
import sharp from 'sharp';
import type {AuthenticatedRequest} from '../../types/AuthenticatedRequest.js';
import HttpError from '../../errors/HttpError.js';
import {boundedMetaJson,metaSecrets} from '../metaApiTransport.js';
import {sanitizeMetaValue} from '../metaApiPolicy.js';
import {metaAudit} from '../metaApiControlService.js';
import {metaInboxContext,assertMetaConversation} from './metaInboxRead.js';
import {metaInboxAsset} from './metaInboxStore.js';
import {metaAccount,metaMediaUrl,isMetaInboxChannel} from './metaInboxPolicy.js';
import {rows,conversation} from './store.js';
import {unseal,requireUuid} from './policy.js';
import {withMediaCapacity} from './mediaCapacity.js';
import type {MessageContent,MetaInboxChannel} from './types.js';

export function sniffMetaFile(bytes:Buffer):{type:'image'|'video'|'audio'|'file';mime:string;extension:string}|null{
  if(bytes.subarray(0,3).equals(Buffer.from([0xff,0xd8,0xff])))return {type:'image',mime:'image/jpeg',extension:'jpg'};
  if(bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10])))return {type:'image',mime:'image/png',extension:'png'};
  if(/^GIF8[79]a$/.test(bytes.subarray(0,6).toString('ascii')))return {type:'image',mime:'image/gif',extension:'gif'};
  if(bytes.subarray(0,5).toString('ascii')==='%PDF-')return {type:'file',mime:'application/pdf',extension:'pdf'};
  if(bytes.length>=12&&bytes.subarray(4,8).toString('ascii')==='ftyp')return {type:'video',mime:'video/mp4',extension:'mp4'};
  if(bytes.subarray(0,3).toString('ascii')==='ID3'||bytes[0]===0xff&&(bytes[1]&0xe0)===0xe0)return {type:'audio',mime:'audio/mpeg',extension:'mp3'};
  if(bytes.subarray(0,4).toString('ascii')==='OggS')return {type:'audio',mime:'audio/ogg',extension:'ogg'};
  return null;
}
export async function uploadMetaInboxMedia(req:AuthenticatedRequest,rawChannel:unknown,file:Express.Multer.File){
    const {api,inbox}=await metaInboxContext(req,'create');
    if(!isMetaInboxChannel(rawChannel))throw new HttpError(400,'Choose Messenger or Instagram.');
    const channel:MetaInboxChannel=rawChannel,asset=metaInboxAsset(api,channel);
    if(!asset||!api.pageId||!api.writesEnabled)throw new HttpError(409,'Connect the business account and enable confirmed Meta writes first.');
    if(!file?.buffer?.length||file.buffer.length>inbox.uploadMb*1024**2)throw new HttpError(413,'The attachment exceeds the upload limit.');
    const detected=sniffMetaFile(file.buffer);
    if(!detected)throw new HttpError(400,'Choose a JPEG, PNG, GIF, MP4, MP3, OGG or PDF file.');
    const media={...detected};
    if(media.type==='video'&&file.mimetype==='audio/mp4'){media.type='audio';media.mime='audio/mp4';media.extension='m4a';}
    if(media.type==='image'){
      if(channel==='instagram'&&file.size>8*1024**2)throw new HttpError(413,'Instagram images must be no larger than 8 MiB.');
      try{const m=await sharp(file.buffer,{limitInputPixels:40000000}).metadata();if(!m.width||!m.height||m.width*m.height>40000000)throw new Error();}
      catch{throw new HttpError(400,'The image is invalid or too large to process.');}
    }
    const filename=(file.originalname||`attachment.${media.extension}`).replace(/[\r\n\\/"]/g,'_').slice(0,180);
    const form=new FormData();
    form.set('message',JSON.stringify({attachment:{type:media.type,payload:{is_reusable:true}}}));
    if(channel==='instagram')form.set('platform','INSTAGRAM');
    form.set('filedata',new Blob([new Uint8Array(file.buffer)],{type:media.mime}),filename);
    const url=new URL(`https://graph.facebook.com/${api.version}/${api.pageId}/message_attachments`);
    if(api.appSecret)url.searchParams.set('appsecret_proof',createHmac('sha256',api.appSecret).update(api.tokens.page).digest('hex'));
    let response:Response,data:any;
    try{response=await fetch(url,{method:'POST',headers:{Authorization:`Bearer ${api.tokens.page}`},body:form,redirect:'error',signal:AbortSignal.timeout(inbox.mediaTimeoutMs)});data=await boundedMetaJson(response);}
    catch{throw new HttpError(502,'The media upload could not be confirmed. No customer message was sent.');}
    if(!response.ok||data?.error||typeof data?.attachment_id!=='string'||!/^\d{1,40}$/.test(data.attachment_id))
      throw new HttpError(502,String(sanitizeMetaValue(data?.error?.message||'Meta did not return a usable attachment.',metaSecrets(api))).slice(0,500));
    const id=randomUUID();
    await rows(`INSERT INTO message_center_meta_media(id,channel,account_key,actor_id,attachment_id,media_type,filename,content_type,bytes)
      VALUES(:id,:channel,:account,:actor,:attachment,:type,:filename,:mime,:bytes) RETURNING id`,
      {id,channel,account:metaAccount(channel,asset),actor:req.authContext!.id,attachment:data.attachment_id,type:media.type,filename,mime:media.mime,bytes:file.buffer.length});
    await metaAudit(req.authContext!.id,'inbox-media-uploaded',id,{channel,asset,bytes:file.buffer.length,sha256:createHash('sha256').update(file.buffer).digest('hex')});
    return {id,type:media.type,filename,contentType:media.mime,bytes:file.buffer.length};
}
export async function downloadMetaInboxAttachment(req:AuthenticatedRequest,id:string,providerId:string,index:number){
  return withMediaCapacity(async()=>{
    const {api,inbox}=await metaInboxContext(req),c=await conversation(requireUuid(id));assertMetaConversation(c,api);
    if(!Number.isSafeInteger(index)||index<0||index>=20)throw new HttpError(400,'Choose a valid attachment.');
    const [row]=await rows<{content_encrypted:unknown}>('SELECT content_encrypted FROM message_center_messages WHERE conversation_id=:id AND provider_message_id=:provider',{id:c.id,provider:providerId});
    if(!row)throw new HttpError(404,'Message not found.');
    const content=unseal<MessageContent>(row.content_encrypted),attachment=content.meta?.attachments[index],url=metaMediaUrl(attachment?.url);
    if(content.revoked||!url)throw new HttpError(404,'This attachment is unavailable.');
    let response:Response;
    try{response=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(inbox.mediaTimeoutMs)});}
    catch{throw new HttpError(502,'The attachment could not be downloaded. Refresh the conversation and try again.');}
    if(!response.ok)throw new HttpError(409,'The provider attachment link expired. Refresh the conversation before downloading it.');
    const max=inbox.uploadMb*1024**2,reader=response.body?.getReader(),chunks:Uint8Array[]=[];let total=0;
    if(Number(response.headers.get('content-length')??0)>max||!reader){await reader?.cancel().catch(()=>undefined);throw new HttpError(413,'The attachment exceeds the download limit.');}
    try{for(;;){const part=await reader.read();if(part.done)break;total+=part.value.byteLength;if(total>max){await reader.cancel();throw new HttpError(413,'The attachment exceeds the download limit.');}chunks.push(part.value);}}
    catch(error){await reader.cancel().catch(()=>undefined);throw error;}
    const bytes=Buffer.concat(chunks),detected=sniffMetaFile(bytes);
    if(!detected)throw new HttpError(415,'This attachment type cannot be previewed safely.');
    if(detected.type==='image'){
      try{const m=await sharp(bytes,{limitInputPixels:40000000}).metadata();if(!m.width||!m.height||m.width*m.height>40000000)throw new Error();}
      catch{throw new HttpError(415,'This image is invalid or too large to preview safely.');}
    }
    return {bytes,contentType:detected.mime,filename:(attachment?.name||`attachment.${detected.extension}`).replace(/[\r\n\\/"]/g,'_').slice(0,180)};
  });
}
