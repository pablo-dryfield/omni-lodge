import { rows } from './store.js';
import { unseal, contactKey, normalizeAddress } from './policy.js';
import type { DispatchPayload, MessageChannel } from './types.js';
import { bookingCommunicationContact } from './context.js';

/** Includes failures before a provider message/conversation exists. Never sends or retries. */
export async function bookingDeliveryHistory(bookingId: number, channel: MessageChannel, offset = 0) {
  const b = await bookingCommunicationContact(bookingId);
  const address = normalizeAddress(channel, channel === 'whatsapp' ? b.phone : b.email);
  const found = await rows<{
    id: string; name: string; status: string; error: string | null; at: string; dueAt: string | null;
    conversationId: string | null; providerId: string | null; address: unknown; payload: unknown;
  }>(`SELECT r.id::text,c.name,r.status,r.last_error AS error,r.created_at AS at,NULL::timestamptz AS "dueAt",
    r.conversation_id AS "conversationId",r.provider_message_id AS "providerId",r.address_encrypted AS address,c.payload_encrypted AS payload
    FROM message_center_recipients r JOIN message_center_campaigns c ON c.id=r.campaign_id
    WHERE c.channel=:channel AND (:bookingId = ANY(r.booking_ids) OR (:key IS NOT NULL AND r.contact_key=:key))
    UNION ALL SELECT d.id::text,r.name,d.status,d.reason,d.created_at,d.due_at,NULL::uuid,NULL::varchar,NULL::jsonb,NULL::jsonb
    FROM message_automation_deliveries d JOIN message_automation_rules r ON r.id=d.rule_id
    WHERE d.booking_id=:bookingId AND r.definition->>'channel'=:channel AND d.campaign_id IS NULL
    UNION ALL SELECT s.id::text,'T-shirt size selection',s.status,s.last_error,s.updated_at,NULL::timestamptz,NULL::uuid,NULL::varchar,NULL::jsonb,NULL::jsonb
    FROM booking_tshirt_size_requests s WHERE :channel = 'whatsapp' AND s.booking_id=:bookingId AND s.campaign_id IS NULL
    ORDER BY at DESC,id DESC LIMIT 26 OFFSET :offset`,
  { bookingId, channel, key:address ? contactKey(channel,address) : null, offset });
  return { rows:found.slice(0,25).map(r => {
    const payload = r.payload ? unseal<DispatchPayload>(r.payload) : null;
    return { ...r, address:r.address ? unseal<string>(r.address) : address, payload:undefined,
      // This is the submitted draft, not a reconstruction of sent template variables.
      draft:payload ? { text:payload.text, subject:payload.subject, templateName:payload.templateName,
        templateLanguage:payload.templateLanguage, whatsapp:payload.whatsapp } : null };
  }), hasMore:found.length>25 };
}
