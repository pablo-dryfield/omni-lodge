import { Op, literal } from "sequelize";
import BookingEmail from "../../models/BookingEmail.js";
import BookingEvent from "../../models/BookingEvent.js";
import HttpError from "../../errors/HttpError.js";
import { conversation, publicConversation, rows } from "./store.js";
import { contactKey, normalizeAddress } from "./policy.js";
import type { ConversationRow } from "./types.js";
import {
  getGmailClient,
  hasBackupGmailAccount,
} from "../bookings/gmailClient.js";
import { syncEmailThread, emailReadOptions } from "./email.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";

export const storedMessageId = (account: string, id: string) =>
  account === "backup" ? `backup:${id}` : id;

export async function inboxProcessing(account: string, threads: string[]) {
  if (!threads.length) return [];
  return BookingEmail.findAll({
    where: {
      messageId:
        account === "backup"
          ? { [Op.like]: "backup:%" }
          : { [Op.notLike]: "backup:%" },
      threadId: {
        [Op.in]: [
          ...threads,
          ...threads.map((id) => storedMessageId(account, id)),
        ],
      },
    },
    attributes: [
      "id",
      "messageId",
      "threadId",
      "ingestionStatus",
      "failureReason",
    ],
    order: [["id", "DESC"]],
  });
}

export async function ingestionDetails(account: string, providerIds: string[]) {
  if (!providerIds.length) return [];
  const emails = await BookingEmail.findAll({
    where: {
      messageId: {
        [Op.in]: providerIds.map((id) => storedMessageId(account, id)),
      },
    },
    attributes: { exclude: ["rawPayload"] },
    order: [["id", "DESC"]],
  });
  if (!emails.length) return [];
  const events = await BookingEvent.findAll({
    where: {
      [Op.or]: [
        { emailId: { [Op.in]: emails.map((e) => e.id) } },
        { emailMessageId: { [Op.in]: emails.map((e) => e.messageId) } },
      ],
    },
    order: [["id", "DESC"]],
  });
  return emails.map((email) => ({
    ...email.get({ plain: true }),
    providerId: email.messageId.replace(/^backup:/, ""),
    events: events
      .filter(
        (e) =>
          String(e.emailId) === String(email.id) ||
          e.emailMessageId === email.messageId,
      )
      .map((e) => e.get({ plain: true })),
  }));
}

// This independent, paginated feed keeps retained ingestion records visible even
// when Gmail is unavailable, the message was deleted, or it was never archived
// as a Message Center conversation. No parser is run by a read operation.
export async function importInbox(
  account: string,
  q: string,
  cursor: string | undefined,
  status: string,
) {
  let before: { at: string; id: string } | null = null;
  if (cursor) {
    try {
      before = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    } catch {
      throw new HttpError(400, "Invalid import page.");
    }
    if (
      !before ||
      !/^\d+$/.test(String(before.id)) ||
      !Number.isFinite(Date.parse(before.at))
    )
      throw new HttpError(400, "Invalid import page.");
  }
  const found = await rows<{
    id: string;
    messageId: string;
    threadId: string | null;
    subject: string | null;
    fromAddress: string | null;
    at: string;
    cursorDate: string;
    ingestionStatus: string;
    failureReason: string | null;
  }>(
    `SELECT id::text, message_id AS "messageId", thread_id AS "threadId", subject,
    from_address AS "fromAddress", COALESCE(received_at,internal_date,"createdAt") AS at,
    COALESCE(received_at,internal_date,"createdAt")::text AS "cursorDate",
    ingestion_status AS "ingestionStatus",failure_reason AS "failureReason"
    FROM booking_emails WHERE (message_id LIKE 'backup:%')=:backup
    AND (:q = '' OR subject ILIKE :pattern OR from_address ILIKE :pattern OR to_addresses ILIKE :pattern OR snippet ILIKE :pattern OR message_id ILIKE :pattern)
    AND (:status = '' OR ingestion_status=:status)
    ${before ? 'AND (COALESCE(received_at,internal_date,"createdAt"),id)<(CAST(:before AS timestamptz),CAST(:beforeId AS bigint))' : ""}
    ORDER BY COALESCE(received_at,internal_date,"createdAt") DESC,booking_emails.id DESC LIMIT 26`,
    {
      backup: account === "backup",
      q,
      pattern: `%${q.replace(/[\\%_]/g, "\\$&")}%`,
      before: before?.at ?? null,
      beforeId: before?.id ?? null,
      status,
    },
  );
  const last = found[24];
  return {
    rows: found.slice(0, 25),
    hasMore: found.length > 25,
    nextCursor:
      found.length > 25
        ? Buffer.from(
            JSON.stringify({ at: last.cursorDate, id: last.id }),
          ).toString("base64url")
        : null,
  };
}

export async function importPreview(id: number) {
  await refreshConfigCacheKeys(["MESSAGE_CENTER_EMAIL_RENDER_MB"]);
  const maxBytes = Math.round(
    Math.max(
      1,
      Math.min(
        32,
        Number(getConfigValue("MESSAGE_CENTER_EMAIL_RENDER_MB")) || 8,
      ),
    ) *
      1024 *
      1024,
  );
  const email = await BookingEmail.findByPk(id, {
    attributes: {
      exclude: ["rawPayload"],
      include: [
        [
          literal(
            `CASE WHEN octet_length(raw_payload)<=${maxBytes} THEN raw_payload ELSE NULL END`,
          ),
          "rawPayload",
        ],
      ],
    },
  });
  if (!email) throw new HttpError(404, "Stored email not found.");
  const account = email.messageId.startsWith("backup:") ? "backup" : "primary";
  const providerId = email.messageId.replace(/^backup:/, "");
  const processing = (await ingestionDetails(account, [providerId]))[0];
  let payload: Record<string, unknown> | null = null;
  try {
    payload = email.rawPayload ? JSON.parse(email.rawPayload) : null;
  } catch {
    /* retain metadata */
  }
  const body = { text: "", html: "" };
  const attachments: {
    id: string;
    filename: string;
    contentType: string;
    size: number;
  }[] = [];
  const visit = (part: unknown, depth = 0) => {
    if (!part || typeof part !== "object" || depth > 30) return;
    const p = part as {
      mimeType?: string;
      filename?: string;
      body?: { data?: string; size?: number; attachmentId?: string };
      parts?: unknown[];
    };
    if (
      p.body?.data &&
      (p.mimeType === "text/plain" || p.mimeType === "text/html")
    ) {
      const key = p.mimeType === "text/html" ? "html" : "text";
      if (body[key].length < 300000)
        body[key] += Buffer.from(p.body.data.slice(0, 500000), "base64url")
          .toString("utf8")
          .slice(0, 300000 - body[key].length);
    }
    if (p.filename && p.body?.attachmentId && attachments.length < 30)
      attachments.push({
        id: p.body.attachmentId,
        filename: p.filename,
        contentType: p.mimeType ?? "application/octet-stream",
        size: p.body.size ?? 0,
      });
    p.parts?.slice(0, 100).forEach((p) => visit(p, depth + 1));
  };
  visit(payload?.payload);
  return {
    account,
    threadId: email.threadId?.replace(/^backup:/, ""),
    processing,
    message: {
      id: `import:${id}`,
      providerId,
      direction: "inbound",
      at: email.receivedAt ?? email.internalDate ?? email.createdAt,
      subject: email.subject,
      from: email.fromAddress,
      to: email.toAddresses,
      cc: email.ccAddresses,
      text: body.text || email.snippet || "",
      html: body.html || null,
      headers: email.headers,
      attachments,
      processing,
    },
  };
}

type LinkedBooking = {
  id: number;
  reference: string;
  product: string | null;
  date: string | null;
  status: string;
  customer: string;
};
export async function conversationBookings(id: string, offset = 0) {
  const c = await conversation(id),
    contact = publicConversation(c).address;
  const ids = await rows<{ booking_id: number }>(
    `SELECT DISTINCT e.booking_id FROM booking_events e
    JOIN booking_emails m ON e.email_id=m.id OR e.email_message_id=m.message_id
    WHERE m.message_id IN (SELECT CASE WHEN :account = 'backup' THEN 'backup:'||provider_message_id ELSE provider_message_id END FROM message_center_messages WHERE conversation_id=:id)
    UNION SELECT booking_id FROM booking_emails WHERE booking_id IS NOT NULL AND
      message_id IN (SELECT CASE WHEN :account = 'backup' THEN 'backup:'||provider_message_id ELSE provider_message_id END FROM message_center_messages WHERE conversation_id=:id)`,
    { id, account: c.account_key },
  );
  const explicit = [
    ...new Set([...c.booking_ids, ...ids.map((r) => Number(r.booking_id))]),
  ];
  // Exact email or full international phone only. Never match by name or by
  // the last digits of a phone, and never turn notification senders into guests.
  const address = normalizeAddress(c.channel, contact ?? "");
  const email = c.channel === "email" ? matchableEmail(address) : null;
  const phone = c.channel === "whatsapp" ? address : null;
  const found = await rows<LinkedBooking>(
    `SELECT b.id::int,b.platform_booking_id AS reference,b.product_name AS product,
    b.experience_date AS date,b.status,COALESCE(NULLIF(trim(concat_ws(' ',b.guest_first_name,b.guest_last_name)),''),g.name,'Guest') AS customer
    FROM bookings b LEFT JOIN guests g ON g.id=b.guest_id
    WHERE b.id=ANY(CAST(:ids AS bigint[]))
      OR (:email IS NOT NULL AND (lower(trim(b.guest_email))=:email OR lower(trim(g.email))=:email))
      OR (:phone IS NOT NULL AND (regexp_replace(b.guest_phone,'[^+0-9]','','g')=:phone OR regexp_replace(g."phoneNumber",'[^+0-9]','','g')=:phone))
    ORDER BY b.experience_date DESC NULLS LAST,b.id DESC LIMIT 26 OFFSET :offset`,
    { offset, ids: `{${explicit.join(",")}}`, email, phone },
  );
  return { rows: found.slice(0, 25), hasMore: found.length > 25 };
}

// Opening a booking is a database read. Provider work is an explicit, paginated
// refresh so Gmail can never hold up a WhatsApp tab or hide retained history.
export async function bookingCommunicationContact(bookingId: number) {
  const [b] = await rows<{ email: string | null; phone: string | null; reference: string | null; lastMessage: string | null }>(
    `SELECT COALESCE(NULLIF(trim(b.guest_email),''),g.email) AS email,
    COALESCE(NULLIF(trim(b.guest_phone),''),g."phoneNumber") AS phone,
    b.platform_booking_id AS reference,b.last_email_message_id AS "lastMessage"
    FROM bookings b LEFT JOIN guests g ON g.id=b.guest_id WHERE b.id=:bookingId`, { bookingId });
  if (!b) throw new HttpError(404, "Booking not found.");
  return b;
}
const regexLiteral = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
export function bookingEmailSearch(email: string | null, reference: string | null) {
  const address = matchableEmail(normalizeAddress('email', email ?? ''));
  const ref = reference?.trim();
  const terms = [...(address ? [`from:${address}`, `to:${address}`, `cc:${address}`] : []),
    ...(ref && ref.length >= 4 ? [`"${ref.replace(/["\\{}\r\n]/g, ' ')}"`] : [])];
  return terms.length ? `in:anywhere {${terms.join(' ')}}` : null;
}
export async function refreshBookingEmail(bookingId: number, account: 'primary' | 'backup', cursor?: string) {
  const b = await bookingCommunicationContact(bookingId);
  const q = bookingEmailSearch(b.email, b.reference);
  const warnings: string[] = [];
  const ids = new Set<string>();
  // Direct ingestion links also work for platform relays without a customer email.
  if (!cursor) {
    const linked = await rows<{ thread_id: string | null; message_id: string }>(
      `SELECT DISTINCT m.thread_id,m.message_id FROM booking_emails m WHERE
      (m.booking_id=:bookingId OR m.message_id=:lastMessage OR EXISTS
      (SELECT 1 FROM booking_events e WHERE e.booking_id=:bookingId AND (e.email_id=m.id OR e.email_message_id=m.message_id)))
      AND (m.message_id LIKE 'backup:%')=:backup ORDER BY m.message_id LIMIT 5`,
      { bookingId, lastMessage: b.lastMessage, backup: account === 'backup' });
    linked.forEach(m => { const id=(m.thread_id || m.message_id).replace(/^backup:/,''); if (/^[a-f0-9]{1,128}$/i.test(id)) ids.add(id); });
  }
  let nextCursor: string | null = null;
  if (q) {
    const result = await getGmailClient(account).users.threads.list({ userId:'me', q, maxResults:5, pageToken:cursor }, await emailReadOptions());
    result.data.threads?.forEach(t => { if (t.id) ids.add(t.id); });
    nextCursor = result.data.nextPageToken ?? null;
  }
  const all=[...ids];
  for (let i=0;i<all.length;i+=2) {
    const result=await Promise.allSettled(all.slice(i,i+2).map(id=>syncEmailThread(account,id,true)));
    for (const [index,r] of result.entries()) {
      if(r.status==='rejected') warnings.push(`${account} thread ${all[i+index]} could not be refreshed: ${r.reason instanceof Error ? r.reason.message : 'Provider unavailable'}`);
      else if(r.value?.id) await rows('UPDATE message_center_conversations SET booking_ids=array_append(booking_ids,:bookingId) WHERE id=:id AND NOT (:bookingId = ANY(booking_ids)) RETURNING id',{id:r.value.id,bookingId});
    }
  }
  return { nextCursor, warnings };
}
export async function bookingConversations(bookingId: number, _refresh = false, offset = 0, channel?: 'email' | 'whatsapp') {
  const b = await bookingCommunicationContact(bookingId);
  const email = matchableEmail(normalizeAddress('email', b.email ?? '')),
    phone = normalizeAddress('whatsapp', b.phone ?? '');
  const params = { offset, bookingId, channel: channel ?? null,
    emailKey: email ? contactKey('email',email) : null, phoneKey: phone ? contactKey('whatsapp',phone) : null,
    lastMessage: b.lastMessage,
    emailPattern: email ? `(^|[<[:space:],;])${regexLiteral(email)}([>[:space:],;]|$)` : null,
    refPattern: b.reference && b.reference.trim().length >= 4 ? `(^|[^[:alnum:]])${regexLiteral(b.reference.trim())}([^[:alnum:]]|$)` : null };
  const emailMatch = `(m.booking_id=:bookingId OR m.message_id=:lastMessage
    OR EXISTS(SELECT 1 FROM booking_events e WHERE e.booking_id=:bookingId AND (e.email_id=m.id OR e.email_message_id=m.message_id))
    OR (:emailPattern IS NOT NULL AND concat_ws(',',m.from_address,m.to_addresses,m.cc_addresses) ~* :emailPattern)
    OR (:refPattern IS NOT NULL AND concat_ws(' ',m.subject,m.snippet) ~* :refPattern))`;
  const linkedThread = `(CASE WHEN c.account_key='backup' THEN 'backup:'||c.provider_thread_id ELSE c.provider_thread_id END=m.thread_id
    AND (m.message_id LIKE 'backup:%')=(c.account_key='backup'))
    OR EXISTS(SELECT 1 FROM message_center_messages mm WHERE mm.conversation_id=c.id AND m.message_id=CASE WHEN c.account_key='backup' THEN 'backup:'||mm.provider_message_id ELSE mm.provider_message_id END)`;
  const found = await rows<ConversationRow>(
    `SELECT c.* FROM message_center_conversations c WHERE (:channel IS NULL OR c.channel=:channel) AND
    (:bookingId = ANY(c.booking_ids) OR (c.channel='email' AND c.contact_key=:emailKey)
    OR (c.channel='whatsapp' AND c.contact_key=:phoneKey)
    OR (c.channel='email' AND EXISTS(SELECT 1 FROM booking_emails m WHERE ${emailMatch} AND (${linkedThread}))))
    ORDER BY c.last_message_at DESC,c.id DESC LIMIT 26 OFFSET :offset`, params);
  const imports = channel === 'whatsapp' ? [] : await rows<{
    id: string; messageId: string; threadId: string | null; subject: string | null; fromAddress: string | null;
    at: string; ingestionStatus: string; failureReason: string | null;
  }>(`SELECT m.id::text,m.message_id AS "messageId",m.thread_id AS "threadId",m.subject,
    m.from_address AS "fromAddress",COALESCE(m.received_at,m.internal_date,m."createdAt") AS at,
    m.ingestion_status AS "ingestionStatus",m.failure_reason AS "failureReason" FROM booking_emails m
    WHERE ${emailMatch} AND NOT EXISTS(SELECT 1 FROM message_center_conversations c WHERE c.channel='email' AND (${linkedThread}))
    ORDER BY COALESCE(m.received_at,m.internal_date,m."createdAt") DESC,m.id DESC LIMIT 26 OFFSET :offset`,params);
  return { rows:found.slice(0,25).map(publicConversation), imports:imports.slice(0,25),
    hasMore:found.length>25 || imports.length>25, warnings:[], contact:{ email:b.email, phone:b.phone },
    mailboxes: channel === 'whatsapp' ? [] : ['primary',...(hasBackupGmailAccount()?['backup']:[])] };
}

function matchableEmail(value: string | null) {
  return value &&
    !/^(?:no[._-]?reply|notifications?|bookings?|support|info|friends)@/i.test(
      value,
    )
    ? value
    : null;
}
