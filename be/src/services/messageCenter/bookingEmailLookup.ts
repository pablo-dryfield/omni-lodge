// Resolve imported email matches once, then use indexed thread/message identities.
// Keeping the archive scan outside the conversation predicate avoids rescanning
// the mailbox for every conversation. Mailbox is part of every provider identity.
export const bookingEmailLookupSql = `
WITH booking_email_events AS MATERIALIZED (
  SELECT email_id,email_message_id FROM booking_events WHERE booking_id=:bookingId
), matched_imports AS MATERIALIZED (
  SELECT m.id,m.message_id,m.thread_id,m.subject,m.from_address,
    COALESCE(m.received_at,m.internal_date,m."createdAt") AS at,
    m.ingestion_status,m.failure_reason,
    CASE WHEN m.message_id LIKE 'backup:%' THEN 'backup' ELSE 'primary' END AS account_key,
    regexp_replace(m.message_id,'^backup:','') AS provider_message_id,
    regexp_replace(m.thread_id,'^backup:','') AS provider_thread_id
  FROM booking_emails m WHERE m.booking_id=:bookingId OR m.message_id=:lastMessage
    OR m.id IN (SELECT email_id FROM booking_email_events WHERE email_id IS NOT NULL)
    OR m.message_id IN (SELECT email_message_id FROM booking_email_events WHERE email_message_id IS NOT NULL)
    OR (:emailPattern IS NOT NULL AND concat_ws(',',m.from_address,m.to_addresses,m.cc_addresses) ~* :emailPattern)
    OR (:refPattern IS NOT NULL AND concat_ws(' ',m.subject,m.snippet) ~* :refPattern)
), email_conversation_links AS MATERIALIZED (
  SELECT m.id AS email_id,c.id AS conversation_id FROM matched_imports m
  JOIN message_center_conversations c ON c.channel='email' AND c.account_key=m.account_key
    AND c.provider_thread_id=m.provider_thread_id
  UNION
  SELECT m.id,c.id FROM matched_imports m
  JOIN message_center_messages mm ON mm.provider_message_id=m.provider_message_id
  JOIN message_center_conversations c ON c.id=mm.conversation_id AND c.channel='email' AND c.account_key=m.account_key
), conversation_page AS (
  SELECT c.* FROM message_center_conversations c
  WHERE (:channel IS NULL OR c.channel=:channel) AND (
    c.booking_ids @> ARRAY[CAST(:bookingId AS integer)]
    OR (c.channel='email' AND c.contact_key=:emailKey)
    OR (c.channel='whatsapp' AND c.contact_key=:phoneKey)
    OR c.id IN (SELECT conversation_id FROM email_conversation_links))
  ORDER BY c.last_message_at DESC,c.id DESC LIMIT 26 OFFSET :offset
), import_page AS (
  SELECT m.* FROM matched_imports m WHERE NOT EXISTS (
    SELECT 1 FROM message_center_messages mm
    JOIN message_center_conversations c ON c.id=mm.conversation_id
    WHERE mm.provider_message_id=m.provider_message_id AND c.channel='email' AND c.account_key=m.account_key)
  ORDER BY m.at DESC,m.id DESC LIMIT 26 OFFSET :offset
)
SELECT
  (SELECT COALESCE(jsonb_agg(to_jsonb(c) ORDER BY c.last_message_at DESC,c.id DESC),'[]'::jsonb) FROM conversation_page c) AS conversations,
  (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',m.id::text,'messageId',m.message_id,'threadId',m.thread_id,
    'subject',m.subject,'fromAddress',m.from_address,'at',m.at,
    'ingestionStatus',m.ingestion_status,'failureReason',m.failure_reason) ORDER BY m.at DESC,m.id DESC),'[]'::jsonb) FROM import_page m) AS imports`;

export type BookingImportRow = {
  id: string; messageId: string; threadId: string | null; subject: string | null; fromAddress: string | null;
  at: string; ingestionStatus: string; failureReason: string | null;
};
