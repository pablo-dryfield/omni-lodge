import { randomUUID } from "node:crypto";
import { QueryTypes, type Transaction } from "sequelize";
import sequelize from "../../config/database.js";
import HttpError from "../../errors/HttpError.js";
import {isMetaInboxChannel,metaMediaUrl,metaSocialUrl} from './metaInboxPolicy.js';
import { contactKey, normalizeAddress, seal, unseal } from "./policy.js";
import type {
  InboxChannel,
  MessageContent,
  ConversationRow,
  MessageRow,
} from "./types.js";

export const rows = <T extends object = Record<string, unknown>>(
  sql: string,
  replacements: Record<string, unknown> = {},
  transaction?: Transaction,
): Promise<T[]> =>
  sequelize.query<T>("/* message_center_query */ " + sql, {
    replacements,
    type: QueryTypes.SELECT,
    transaction,
  });
export async function conversation(id: string,transaction?:Transaction): Promise<ConversationRow> {
  const [row] = await rows<ConversationRow>(
    "SELECT * FROM message_center_conversations WHERE id=:id"+(transaction?' FOR UPDATE':''),
    { id },
    transaction,
  );
  if (!row) throw new HttpError(404, "Conversation not found.");
  return row;
}
export function publicConversation(row: ConversationRow) {
  return {
    id: row.id,
    channel: row.channel,
    account: row.account_key,
    address: row.address_encrypted
      ? unseal<string>(row.address_encrypted)
      : null,
    name: row.display_name,
    subject: row.subject,
    providerThreadId: row.provider_thread_id,
    bookingIds: row.booking_ids,
    lastMessageAt: row.last_message_at,
    lastInboundAt: row.last_inbound_at,
    lastOutboundAt: row.last_outbound_at,
    optedInAt: row.opted_in_at,
    optedOutAt: row.opted_out_at,
    unread: row.unread ?? false,
  };
}
export async function archiveMessage(input: {
  channel: InboxChannel;
  account: string;
  threadId: string;
  address: string;
  name?: string | null;
  subject?: string | null;
  providerId: string;
  direction: "inbound" | "outbound";
  content: MessageContent;
  at: Date;
  contextId?: string | null;
  bookingIds?: number[];
  status?: string;
  metadataOnly?: boolean;
  transaction?: Transaction;
}) {
  const address = normalizeAddress(input.channel, input.address);
  if (!address) return null;
  const archive = async (transaction: Transaction) => {
    const [c] = await rows<ConversationRow>(
      `INSERT INTO message_center_conversations(id,channel,account_key,provider_thread_id,contact_key,address_encrypted,display_name,subject,booking_ids,last_message_at,last_inbound_at,last_outbound_at,opted_in_at,opted_out_at)
      VALUES(:id,:channel,:account,:thread,:key,CAST(:address AS jsonb),:name,:subject,CAST(:bookings AS integer[]),:at,:inbound,:outbound,(SELECT opted_in_at FROM message_center_contact_preferences WHERE channel=:channel AND contact_key=:key),(SELECT opted_out_at FROM message_center_contact_preferences WHERE channel=:channel AND contact_key=:key))
      ON CONFLICT(channel,account_key,provider_thread_id) DO UPDATE SET address_encrypted=CASE WHEN EXCLUDED.last_message_at>=message_center_conversations.last_message_at THEN EXCLUDED.address_encrypted ELSE message_center_conversations.address_encrypted END,display_name=CASE WHEN EXCLUDED.last_message_at>=message_center_conversations.last_message_at THEN COALESCE(EXCLUDED.display_name,message_center_conversations.display_name) ELSE message_center_conversations.display_name END,subject=CASE WHEN EXCLUDED.last_message_at>=message_center_conversations.last_message_at THEN COALESCE(EXCLUDED.subject,message_center_conversations.subject) ELSE message_center_conversations.subject END,
      booking_ids=ARRAY(SELECT DISTINCT unnest(message_center_conversations.booking_ids||EXCLUDED.booking_ids)),last_message_at=GREATEST(message_center_conversations.last_message_at,EXCLUDED.last_message_at),last_inbound_at=GREATEST(message_center_conversations.last_inbound_at,EXCLUDED.last_inbound_at),last_outbound_at=GREATEST(message_center_conversations.last_outbound_at,EXCLUDED.last_outbound_at),updated_at=now() RETURNING *`,
      {
        id: randomUUID(),
        channel: input.channel,
        account: input.account,
        thread: input.threadId,
        key: contactKey(input.channel, address),
        address: seal(address),
        name: input.name?.slice(0, 256) || null,
        subject: input.subject?.slice(0, 998) || null,
        bookings: `{${(input.bookingIds ?? []).join(",")}}`,
        at: input.at,
        inbound: input.direction === "inbound" ? input.at : null,
        outbound: input.direction === "outbound" ? input.at : null,
      },
      transaction,
    );
    await rows(
      `INSERT INTO message_center_messages(id,conversation_id,provider_message_id,direction,content_encrypted,context_provider_message_id,delivery_status,occurred_at) VALUES(:id,:conversation,:provider,:direction,CAST(:content AS jsonb),:context,:status,:at)
      ON CONFLICT(conversation_id,provider_message_id) DO UPDATE SET content_encrypted=CASE WHEN :partial THEN message_center_messages.content_encrypted ELSE EXCLUDED.content_encrypted END,context_provider_message_id=COALESCE(EXCLUDED.context_provider_message_id,message_center_messages.context_provider_message_id),updated_at=now() RETURNING id`,
      {
        id: randomUUID(),
        conversation: c.id,
        provider: input.providerId,
        direction: input.direction,
        content: seal(input.content),
        context: input.contextId ?? null,
        status: input.status ?? null,
        at: input.at,
        partial: input.metadataOnly === true,
      },
      transaction,
    );
    if (input.direction === "inbound") {
      // Exact quoted-message replies win. Otherwise attribute only to the most recent
      // preceding broadcast in this conversation, never all broadcasts to this contact.
      await rows(
        `UPDATE message_center_recipients SET replied_at=:at,reply_match=:method,updated_at=now() WHERE id=(SELECT r.id FROM message_center_recipients r JOIN message_center_campaigns p ON p.id=r.campaign_id WHERE r.conversation_id=:conversation AND p.account_key=:account AND r.sent_at<=:at AND r.sent_at>CAST(:at AS timestamptz)-interval '30 days' AND (:context IS NULL OR r.provider_message_id=:context) ORDER BY r.sent_at DESC LIMIT 1) AND replied_at IS NULL RETURNING id`,
        {
          conversation: c.id,
          account: input.account,
          at: input.at,
          context: input.contextId ?? null,
          method: input.contextId ? "quoted_message" : "latest_conversation",
        },
        transaction,
      );
    }
    return c;
  };
  return input.transaction ? archive(input.transaction) : sequelize.transaction(archive);
}
export async function conversationDetail(
  id: string,
  before?: string,
  beforeId?: string,
) {
  const c = await conversation(id);
  const messages = await rows<MessageRow>(
    `SELECT m.*,CASE WHEN m.delivery_status IN ('failed','unknown') THEN
      (SELECT r.last_error FROM message_center_recipients r WHERE r.conversation_id=m.conversation_id
      AND r.provider_message_id=m.provider_message_id ORDER BY r.updated_at DESC LIMIT 1) END AS delivery_error
      FROM message_center_messages m WHERE conversation_id=:id ${before ? (beforeId ? "AND (occurred_at,id)<(CAST(:before AS timestamptz),CAST(:beforeId AS uuid))" : "AND occurred_at<:before") : ""} ORDER BY occurred_at DESC,id DESC LIMIT 101`,
    { id, before: before ?? null, beforeId: beforeId ?? null },
  );
  const content = (m: MessageRow): MessageContent => {
    const body = unseal<MessageContent>(m.content_encrypted);
    if(isMetaInboxChannel(c.channel)&&body.meta) return {...body,meta:{...body.meta,
      attachments:body.meta.attachments.map(a=>({...a,url:metaSocialUrl(a.url)??undefined,available:Boolean(metaMediaUrl(a.url))}))}};
    return body;
  };
  return {
    ...publicConversation(c),
    hasMore: messages.length > 100,
    messages: messages
      .slice(0, 100)
      .reverse()
      .map((m) => ({
        id: m.id,
        providerId: m.provider_message_id,
        direction: m.direction,
        at: m.occurred_at,
        status: m.delivery_status,
        error: m.delivery_error ?? null,
        contextId: m.context_provider_message_id,
        ...content(m),
      })),
  };
}
