import axios from '../utils/axiosInstance';
import {isAxiosError} from 'axios';
import type {Conversation,Message,Detail,LinkedBooking} from './messageCenter';
export type MetaChannel='messenger'|'instagram';
export type MetaAttachment={type:string;name?:string;id?:string;url?:string;size?:number;contentType?:string;available?:boolean};
export type MetaMessage=Message&{meta?:{attachments:MetaAttachment[];deleted?:boolean;unsupported?:boolean}};
export type MetaConversation=Omit<Conversation,'channel'>&{channel:MetaChannel};
export type MetaDetail=Omit<Detail,'channel'|'messages'>&{channel:MetaChannel;messages:MetaMessage[]};
export type MetaStatus={enabled:boolean;humanAgent:boolean;uploadMb:number;channels:{channel:MetaChannel;configured:boolean;valid:boolean|null;checkedAt:string|null}[]};
export type MetaMedia={id:string;type:string;filename:string;contentType:string;bytes:number};
export type MetaReply={id:string;conversationId:string;status:'prepared'|'sending'|'sent'|'failed'|'unknown'|'expired';draft:{text:string;media?:MetaMedia;replyTo:string|null;humanAgent:boolean};providerId:string|null;error?:string|null;digest?:string;expiresAt?:string;canConfirm?:boolean;canReview?:boolean;reviewedAt?:string|null};
export type MetaBookingPreview={booking:Omit<LinkedBooking,'customer'>;evidenceHash:string;messageId:string;reference:string;sourceMessageId:string};
export type MetaAttempt={id:string;status:string;draft:MetaReply['draft'];createdAt:string;reviewedAt:string|null;canOpen:boolean};
const root='/message-center';
export const metaInboxApi={
  status:async()=>(await axios.get<MetaStatus>(root+'/meta/status')).data,
  list:async(channel:MetaChannel,q:string,unread:boolean,offset=0)=>(await axios.get<{rows:MetaConversation[];hasMore:boolean}>(root+'/conversations',{params:{channel,q,unread:unread?'1':undefined,offset}})).data,
  sync:async(channel:MetaChannel,cursor?:string)=>(await axios.post<{imported:number;nextCursor:string|null}>(root+'/meta/sync',{channel,cursor},{timeout:60000})).data,
  detail:async(id:string,before?:{at:string;id:string},channel?:MetaChannel)=>(await axios.get<MetaDetail>(root+'/meta/conversations/'+id,{params:{before:before?.at,beforeId:before?.id,channel}})).data,
  refresh:async(id:string,cursor?:string)=>(await axios.post<{imported:number;nextCursor:string|null;historyLimited:boolean}>(root+'/meta/conversations/'+id+'/refresh',{cursor},{timeout:90000})).data,
  prepare:async(value:{id:string;conversationId:string;text:string;mediaId?:string;replyTo?:string;humanAgent:boolean})=>(await axios.post<MetaReply>(root+'/meta/replies/prepare',value)).data,
  send:async(id:string,digest:string)=>(await axios.post<MetaReply>(root+'/meta/replies/'+id+'/send',{digest,confirmed:true},{timeout:45000})).data,
  result:async(id:string)=>(await axios.get<MetaReply>(root+'/meta/replies/'+id)).data,
  attempts:async(id:string,offset=0)=>(await axios.get<{rows:MetaAttempt[];hasMore:boolean}>(root+'/meta/conversations/'+id+'/replies',{params:{offset}})).data,
  review:async(id:string,reason:string)=>(await axios.post<MetaReply>(root+'/meta/replies/'+id+'/review',{reason,confirmed:true})).data,
  upload:async(channel:MetaChannel,file:File)=>{const body=new FormData();body.set('channel',channel);body.set('file',file);return(await axios.post<MetaMedia>(root+'/meta/media',body,{headers:{'Content-Type':'multipart/form-data'},timeout:150000})).data;},
  attachment:async(id:string,providerId:string,index:number)=>{
    try{return(await axios.get<Blob>(root+'/meta/conversations/'+id+'/messages/'+encodeURIComponent(providerId)+'/attachments/'+index,{responseType:'blob',timeout:150000})).data;}
    catch(error){if(isAxiosError(error)&&error.response?.data instanceof Blob){let detail:any;try{detail=JSON.parse(await error.response.data.text());}catch{}if(detail?.message||detail?.[0]?.message)throw new Error(detail.message||detail[0].message);}throw error;}
  },
  bookingPreview:async(id:string,reference:string,messageId:string)=>(await axios.post<MetaBookingPreview>(root+'/meta/conversations/'+id+'/bookings/preview',{reference,messageId})).data,
  linkBooking:async(id:string,preview:MetaBookingPreview)=>(await axios.post(root+'/meta/conversations/'+id+'/bookings',{reference:preview.reference,messageId:preview.messageId,evidenceHash:preview.evidenceHash,confirmed:true})).data,
  unlinkBooking:async(id:string,bookingId:number)=>axios.delete(root+'/meta/conversations/'+id+'/bookings/'+bookingId),
};
