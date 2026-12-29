import type {AuthenticatedRequest} from '../../types/AuthenticatedRequest.js';
import HttpError from '../../errors/HttpError.js';
import sequelize from '../../config/database.js';
import type {Transaction} from 'sequelize';
import {metaAudit} from '../metaApiControlService.js';
import {metaInboxContext,assertMetaConversation} from './metaInboxRead.js';
import {conversation,rows} from './store.js';
import {textField,unseal,payloadHash} from './policy.js';
import type {MessageContent,ConversationRow} from './types.js';
import {messageContainsBookingReference} from './metaInboxPolicy.js';
async function bookingEvidence(c:ConversationRow,raw:Record<string,unknown>,transaction?:Transaction){
  const reference=textField(raw.reference,120,'Booking reference',true),providerId=textField(raw.messageId,256,'Customer message',true);
  if(!reference.startsWith('#')&&reference.length<6)throw new HttpError(400,'Use the full platform booking reference, or # followed by the OmniLodge booking ID.');
  const [message]=await rows<{id:string;content_encrypted:unknown}>(`SELECT id,content_encrypted FROM message_center_messages
    WHERE conversation_id=:id AND provider_message_id=:provider AND direction='inbound'`+(transaction?' FOR UPDATE':''),{id:c.id,provider:providerId},transaction);
  if(!message)throw new HttpError(404,'Choose a customer message in this conversation.');
  const content=unseal<MessageContent>(message.content_encrypted);
  if(content.revoked||!messageContainsBookingReference(content.text,reference))throw new HttpError(409,'The full booking reference must appear in the selected customer message.');
  const internal=/^#[1-9]\d{0,14}$/.test(reference)?Number(reference.slice(1)):null;
  if(internal!==null&&internal>2147483647)throw new HttpError(400,'Use a valid OmniLodge booking ID.');
  const found=await rows<{id:number;reference:string;product:string;date:string;status:string}>(`SELECT id::int,platform_booking_id AS reference,product_name AS product,experience_date AS date,status
    FROM bookings WHERE (:internal IS NOT NULL AND id=:internal) OR (:internal IS NULL AND upper(trim(platform_booking_id))=upper(:reference)) LIMIT 2`+(transaction?' FOR SHARE':''),{internal,reference},transaction);
  if(found.length!==1)throw new HttpError(409,found.length?'That reference matches multiple bookings. Use the exact OmniLodge booking ID shown in the customer message.':'No booking matches that reference.');
  const booking=found[0],evidenceHash=payloadHash({conversation:c.id,message:message.id,text:content.text,reference:reference.toUpperCase(),booking});
  return {booking,evidenceHash,messageId:providerId,reference,sourceMessageId:message.id};
}
export async function previewMetaInboxBooking(req:AuthenticatedRequest,id:string,raw:Record<string,unknown>){
  const {api}=await metaInboxContext(req,'update'),c=await conversation(id);assertMetaConversation(c,api);
  return bookingEvidence(c,raw);
}
export async function linkMetaInboxBooking(req:AuthenticatedRequest,id:string,raw:Record<string,unknown>){
  if(raw.confirmed!==true)throw new HttpError(400,'Confirm the booking link.');
  const {api}=await metaInboxContext(req,'update');
  return sequelize.transaction(async transaction=>{
    const c=await conversation(id,transaction);assertMetaConversation(c,api);
    const preview=await bookingEvidence(c,raw,transaction);
    if(preview.evidenceHash!==raw.evidenceHash)throw new HttpError(409,'The customer message or booking changed. Review the link again.');
    await rows(`INSERT INTO message_center_meta_booking_links(conversation_id,booking_id,actor_id,evidence_message_id,evidence_hash)
      VALUES(:id,:booking,:actor,:message,:hash) ON CONFLICT(conversation_id,booking_id) DO NOTHING RETURNING booking_id`,
      {id,booking:preview.booking.id,actor:req.authContext!.id,message:preview.sourceMessageId,hash:preview.evidenceHash},transaction);
    await rows(`UPDATE message_center_conversations SET booking_ids=ARRAY(SELECT DISTINCT unnest(booking_ids||ARRAY[:booking]::integer[])),updated_at=now() WHERE id=:id RETURNING id`,{id,booking:preview.booking.id},transaction);
    await metaAudit(req.authContext!.id,'inbox-booking-linked',id,{bookingId:preview.booking.id,evidenceMessageId:preview.sourceMessageId,evidenceHash:preview.evidenceHash},transaction);
    return {linked:true,booking:preview.booking};
  });
}
export async function unlinkMetaInboxBooking(req:AuthenticatedRequest,id:string,bookingId:number){
  const {api}=await metaInboxContext(req,'update'),c=await conversation(id);assertMetaConversation(c,api);
  if(!Number.isSafeInteger(bookingId)||bookingId<=0)throw new HttpError(400,'Choose a valid booking.');
  await sequelize.transaction(async transaction=>{
    await conversation(id,transaction);
    await rows('DELETE FROM message_center_meta_booking_links WHERE conversation_id=:id AND booking_id=:booking RETURNING booking_id',{id,booking:bookingId},transaction);
    await rows('UPDATE message_center_conversations SET booking_ids=array_remove(booking_ids,:booking),updated_at=now() WHERE id=:id RETURNING id',{id,booking:bookingId},transaction);
    await metaAudit(req.authContext!.id,'inbox-booking-unlinked',id,{bookingId},transaction);
  });
  return {unlinked:true};
}
