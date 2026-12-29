import {decryptSecret} from '../configEncryptionService.js';
import {readMetaApiConfig} from '../../config/metaApiConfig.js';
import {metaMessageId} from './metaInboxPolicy.js';
import {rows} from './store.js';
import {unseal} from './policy.js';
import sequelize from '../../config/database.js';

/** Local reconciliation only: this never repeats a provider request or send. */
export async function reconcileMetaInboxReplies(){
  return sequelize.transaction(async transaction=>{
  const pending=await rows<{id:string;status:string;operation_status:string|null;expires_at:string|null;response_cipher:Parameters<typeof decryptSecret>[0]|null;address_encrypted:unknown;reviewed_at:string|null;review_reason:string|null}>(
    `SELECT o.id,o.status,m.status AS operation_status,m.expires_at,m.response_cipher,c.address_encrypted,
      m.reviewed_at,m.review_reason FROM message_center_meta_outbox o
      JOIN message_center_conversations c ON c.id=o.conversation_id LEFT JOIN meta_api_operations m ON m.id=o.operation_id
      WHERE o.status IN('prepared','sending','unknown') AND
        (m.updated_at>o.updated_at OR m.id IS NULL AND o.status='prepared' OR m.status='prepared' AND m.expires_at<=now() AND o.status='prepared')
      ORDER BY o.updated_at,o.id LIMIT 100 FOR UPDATE OF o SKIP LOCKED`,{},transaction);
  for(const p of pending){
    const data=p.response_cipher?JSON.parse(decryptSecret(p.response_cipher)):null;
    const provider=metaMessageId(data?.data?.message_id),recipient=unseal<string>(p.address_encrypted);
    const confirmed=provider&&data?.data?.recipient_id===recipient?provider:null;
    let status=p.status;
    if(p.operation_status==='completed')status=confirmed?'sent':'unknown';
    else if(p.operation_status==='uncertain')status='unknown';
    else if(p.operation_status==='running')status='sending';
    else if(p.operation_status==='failed')status='failed';
    else if(p.operation_status==='expired'||p.operation_status==='prepared'&&p.expires_at&&Date.parse(p.expires_at)<=Date.now()||!p.operation_status&&status==='prepared')status='expired';
    const error=typeof data?.message==='string'?data.message.slice(0,500):p.operation_status==='completed'&&!confirmed?'Meta did not return a verifiable send acknowledgement.':null;
    await rows(`UPDATE message_center_meta_outbox SET status=:status,provider_message_id=COALESCE(:provider,provider_message_id),
      last_error=COALESCE(:error,last_error),reviewed_at=COALESCE(reviewed_at,:reviewed),review_reason=COALESCE(review_reason,:reason),updated_at=now()
      WHERE id=:id RETURNING id`,{id:p.id,status,provider:confirmed,error,reviewed:p.reviewed_at,reason:p.review_reason},transaction);
  }
  return pending.length;
  });
}
export async function maintainMetaInbox(days:number){
  const cutoff=new Date(Date.now()-days*86400000),api=await readMetaApiConfig();
  await rows(`DELETE FROM message_center_meta_outbox WHERE created_at < :cutoff AND
    (status IN('sent','failed','expired') OR status='unknown' AND reviewed_at IS NOT NULL) RETURNING id`,{cutoff});
  await rows(`DELETE FROM message_center_meta_media m WHERE m.created_at < :cutoff AND NOT EXISTS(
    SELECT 1 FROM message_center_meta_outbox o JOIN message_center_conversations c ON c.id=o.conversation_id
    WHERE c.account_key=m.account_key AND o.status IN('prepared','sending','unknown') AND o.reviewed_at IS NULL) RETURNING id`,{cutoff});
  await rows('DELETE FROM message_center_meta_receipts WHERE processed_at < :cutoff RETURNING event_id',{cutoff:new Date(Date.now()-api.retentionDays*86400000)});
}
