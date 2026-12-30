import { escapeEmailHtml } from '../emailTemplates/visualEmail.js';
import { bookingEmailQrBytes } from './bookingEmailQrAttachment.js';
import type { gmail_v1 } from "googleapis";
import {
  getGmailClient,
  hasBackupGmailAccount,
  fetchMessagePayload,
  sendMessage,
  type GmailAccount,
} from "../bookings/gmailClient.js";
import { resolveCustomerEmailActionsForReply } from "../bookings/customerEmailActionService.js";
import { archiveMessage, conversation, rows } from "./store.js";
import { normalizeAddress, textField } from "./policy.js";
import type { DispatchPayload, MessageContent } from "./types.js";
import HttpError from "../../errors/HttpError.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";

export const addresses = (value: string): string[] => [
  ...new Set(
    (
      value.match(/[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}/gi) ??
      []
    ).map((x) => x.toLowerCase()),
  ),
];
export function addressList(value: unknown): string {
  const text = textField(value, 4000, "Email recipients");
  if (!text) return "";
  const list = text.split(/[;,]/).map((s) => normalizeAddress("email", s));
  if (list.length > 20 || list.some((x) => !x))
    throw new HttpError(
      400,
      "Use up to 20 email addresses separated by commas.",
    );
  return [...new Set(list)].join(", ");
}
export const mailbox = (value: unknown): GmailAccount => {
  if (value !== "primary" && value !== "backup")
    throw new HttpError(400, "Choose a mailbox.");
  if (value === "backup" && !hasBackupGmailAccount())
    throw new HttpError(409, "The backup mailbox is not connected.");
  return value;
};
const validProviderId = (id: string) => {
  if (!/^[a-f0-9]{1,128}$/i.test(id))
    throw new HttpError(400, "Invalid Gmail reference.");
  return id;
};
const headers = (m: gmail_v1.Schema$Message) =>
  Object.fromEntries(
    (m.payload?.headers ?? []).map((h) => [
      String(h.name ?? "").toLowerCase(),
      String(h.value ?? ""),
    ]),
  );
const bodies = (
  part: gmail_v1.Schema$MessagePart | undefined,
  result = { text: "", html: "" },
) => {
  if (part?.body?.data) {
    const body = Buffer.from(part.body.data, "base64url").toString("utf8");
    if (part.mimeType === "text/plain") result.text += body;
    if (part.mimeType === "text/html") result.html += body;
  }
  for (const p of part?.parts ?? []) bodies(p, result);
  return result;
};
const attachmentList = (
  part: gmail_v1.Schema$MessagePart | undefined,
  result: NonNullable<MessageContent["attachments"]> = [],
) => {
  if (part?.filename && part.body?.attachmentId)
    result.push({
      id: part.body.attachmentId,
      filename: part.filename,
      contentType: part.mimeType ?? "application/octet-stream",
      size: part.body.size ?? 0,
    });
  for (const p of part?.parts ?? []) attachmentList(p, result);
  return result;
};
const aliasCache = new Map<GmailAccount, { at: number; addresses: string[] }>();
export async function emailReadOptions() {
  await refreshConfigCacheKeys(['MESSAGE_CENTER_EMAIL_READ_TIMEOUT_MS']);
  return { timeout: Math.max(1000, Math.min(30000, Number(getConfigValue('MESSAGE_CENTER_EMAIL_READ_TIMEOUT_MS')) || 10000)), retry: false };
}
async function aliases(account: GmailAccount) {
  const cached = aliasCache.get(account);
  if (cached && Date.now() - cached.at < 60000) return cached.addresses;
  const client = getGmailClient(account);
  const options = await emailReadOptions();
  const profile = await client.users.getProfile({ userId: "me" }, options);
  const sendAs = await client.users.settings.sendAs
    .list({ userId: "me" }, options)
    .catch(() => null);
  const result = [
    ...new Set(
      [
        profile.data.emailAddress,
        ...(sendAs?.data.sendAs ?? []).map((s) => s.sendAsEmail),
      ]
        .filter((x): x is string => !!x)
        .map((x) => x.toLowerCase()),
    ),
  ];
  aliasCache.set(account, { at: Date.now(), addresses: result });
  return result;
}

export async function syncEmailThread(
  account: GmailAccount,
  threadId: string,
  metadataOnly = false,
) {
  const client = getGmailClient(account);
  const options = await emailReadOptions();
  const { data } = await client.users.threads.get({
    userId: "me",
    id: validProviderId(threadId),
    format: "metadata",
  }, options);
  if (!metadataOnly)
    await refreshConfigCacheKeys(["MESSAGE_CENTER_EMAIL_RENDER_MB"]);
  const own = await aliases(account);
  let c = null,
    remainingBytes =
      Number(getConfigValue("MESSAGE_CENTER_EMAIL_RENDER_MB") ?? 8) *
      1024 *
      1024;
  // Read bodies separately under an explicit per-request budget. A large Gmail
  // conversation must not download every historical body into backend memory.
  for (const metadata of (data.messages ?? [])
    .slice(metadataOnly ? -1 : -100)
    .reverse()) {
    let message = metadata,
      limited = false;
    if (!metadataOnly && metadata.id) {
      const estimate = Number(metadata.sizeEstimate ?? 0);
      if (estimate > 0 && estimate <= remainingBytes) {
        remainingBytes -= estimate;
        message = (
          await client.users.messages.get({
            userId: "me",
            id: metadata.id,
            format: "full",
          }, options)
        ).data;
      } else limited = true;
    }
    if (!message.id) continue;
    const h = headers(message),
      body = bodies(message.payload);
    const outgoing =
      (message.labelIds ?? []).includes("SENT") ||
      addresses(h.from ?? "").some((a) => own.includes(a));
    const address = outgoing
      ? (addresses(h.to ?? "").find((a) => !own.includes(a)) ??
        addresses(h.to ?? "")[0])
      : addresses(h["reply-to"] || h.from || "")[0];
    if (!address) continue;
    c = await archiveMessage({
      channel: "email",
      account,
      threadId,
      address,
      name: outgoing ? address : h.from,
      subject: h.subject,
      providerId: message.id,
      direction: outgoing ? "outbound" : "inbound",
      at: new Date(Number(message.internalDate) || Date.now()),
      metadataOnly: metadataOnly || limited,
      content: {
        text: limited
          ? `${message.snippet ?? ""}\n\nThis email exceeds the inbox rendering limit. Open the original conversation in Gmail to read its full content.`
          : metadataOnly
            ? (message.snippet ?? "")
            : body.text.slice(0, 200000),
        html: body.html.slice(0, 300000) || null,
        subject: h.subject,
        from: h.from,
        to: h.to,
        cc: h.cc,
        headers: h,
        attachments: attachmentList(message.payload).slice(0, 30),
      },
    });
  }
  return c ? { ...c, providerHasOlderMessages: !metadataOnly && (data.messages?.length ?? 0) > 100 } : null;
}
export async function emailInbox(
  account: GmailAccount,
  query: string,
  cursor?: string,
) {
  const result = await getGmailClient(account).users.threads.list({
    userId: "me",
    q: query || undefined,
    maxResults: 10,
    pageToken: cursor,
  });
  const resultIds: string[] = [];
  for (let i = 0; i < (result.data.threads ?? []).length; i += 2) {
    const part = await Promise.all(
      (result.data.threads ?? [])
        .slice(i, i + 2)
        .map((t) => (t.id ? syncEmailThread(account, t.id, true) : null)),
    );
    part.forEach((c) => {
      if (c) resultIds.push(c.id);
    });
  }
  return { ids: resultIds, nextCursor: result.data.nextPageToken ?? null };
}
export async function emailOriginalUrl(
  account: GmailAccount,
  threadId: string,
) {
  // A retained-history read must not depend on a live Gmail profile request.
  const address = aliasCache.get(account)?.addresses[0];
  return `https://mail.google.com/mail/?authuser=${encodeURIComponent(address ?? "")}#all/${validProviderId(threadId)}`;
}

export async function sendEmail(input: {
  payload: DispatchPayload;
  address: string;
  account: string;
  rfcId: string;
  actorId: number;
}) {
  const p = input.payload,
    account = mailbox(input.account);
  let subject = p.subject,
    to = input.address,
    cc = p.cc,
    bcc = p.bcc,
    threadId: string | undefined,
    inReplyTo: string | undefined,
    references: string | undefined,
    body = p.text,
    htmlBody: string | undefined = p.html;
  let attachments:
    | Array<{ filename: string; content: Buffer; contentType: string; contentId?: string }>
    | undefined;
  let replyingTo: string | undefined;
  if (p.mode !== "new") {
    if (!p.conversationId)
      throw new HttpError(400, "Choose the original conversation.");
    const c = await conversation(p.conversationId);
    if (c.channel !== "email" || c.account_key !== account)
      throw new HttpError(409, "The original mailbox has changed.");
    const latest = await rows<{ provider_message_id: string }>(
      "SELECT provider_message_id FROM message_center_messages WHERE conversation_id=:id ORDER BY occurred_at DESC,id DESC LIMIT 1",
      { id: c.id },
    );
    const providerId = validProviderId(
      p.messageId ?? latest[0]?.provider_message_id ?? "",
    );
    replyingTo = providerId;
    const original = await fetchMessagePayload(
      (account === "backup" ? "backup:" : "") + providerId,
    );
    if (!original || original.message.threadId !== c.provider_thread_id)
      throw new HttpError(400, "This message belongs to another conversation.");
    const h = original.headers;
    const own = await aliases(account);
    if (p.mode === "forward") {
      subject = /^fwd:/i.test(subject)
        ? subject
        : `Fwd: ${subject || h.subject || ""}`;
      body += `\n\n---------- Forwarded message ----------\nFrom: ${h.from || ""}\nDate: ${h.date || ""}\nSubject: ${h.subject || ""}\nTo: ${h.to || ""}\n\n${original.textBody || "Original message has HTML content only."}`;
      if (original.htmlBody) {
        const escape = (s: string) =>
          s.replace(
            /[&<>"']/g,
            (c) =>
              ({
                "&": "&amp;",
                "<": "&lt;",
                ">": "&gt;",
                '"': "&quot;",
                "'": "&#39;",
              })[c]!,
          );
        htmlBody = `${htmlBody ?? `<div style="white-space:pre-wrap">${escape(body.split("---------- Forwarded message ----------")[0])}</div>`}<hr><p>Forwarded message from ${escape(h.from || "")}</p>${original.htmlBody}`;
      }
      if (!original.htmlBody && htmlBody) htmlBody += `<hr><p>Forwarded message from ${escapeEmailHtml(h.from || '')}</p><div style="white-space:pre-wrap">${escapeEmailHtml(original.textBody || '')}</div>`;
      const list = attachmentList(original.message.payload);
      if (
        list.reduce((sum, a) => sum + a.size, 0) > 10 * 1024 * 1024 ||
        list.length > 20
      )
        throw new HttpError(
          400,
          "Attachments exceed the forwarding limit of 10 MB / 20 files.",
        );
      attachments = [];
      for (const a of list) {
        const data = await getGmailClient(
          account,
        ).users.messages.attachments.get({
          userId: "me",
          messageId: providerId,
          id: a.id,
        });
        attachments.push({
          filename: a.filename,
          content: Buffer.from(data.data.data ?? "", "base64url"),
          contentType: a.contentType,
        });
      }
    } else {
      threadId = c.provider_thread_id;
      subject = h.subject || c.subject || p.subject;
      inReplyTo = h["message-id"];
      references = h.references;
      if (!inReplyTo)
        throw new HttpError(
          409,
          "The original email has no Message-ID. Send a new message instead of breaking its thread.",
        );
      const reply = addresses(h["reply-to"] || h.from || "").filter(
        (a) => !own.includes(a),
      );
      const destinations = reply.length
        ? reply
        : addresses(h.to || "").filter((a) => !own.includes(a));
      if (!destinations.length)
        throw new HttpError(
          400,
          "No customer recipient was found for this reply.",
        );
      to = destinations.join(", ");
      cc =
        p.mode === "reply-all"
          ? [
              ...new Set([
                ...addresses(h.to || ""),
                ...addresses(h.cc || ""),
                ...addresses(p.cc || ""),
              ]),
            ]
              .filter((a) => !own.includes(a) && !destinations.includes(a))
              .join(", ")
          : p.cc;
      body += `\n\nOn ${h.date || ""}, ${h.from || ""} wrote:\n${(
        original.textBody || ""
      )
        .slice(0, 100000)
        .split("\n")
        .map((l) => "> " + l)
        .join("\n")}`;
    }
  }
  if (p.bookingQrAttachment) {
    if (p.mode !== 'new' || p.emailDraft?.bookingId !== p.bookingQrAttachment.bookingId) throw new HttpError(409, 'The QR attachment does not belong to this booking email.');
    attachments = [{ filename: p.bookingQrAttachment.filename, content: bookingEmailQrBytes(p.bookingQrAttachment), contentType: 'image/png', contentId: p.bookingQrAttachment.contentId }];
  }
  const result = await sendMessage({
    account,
    from: (await aliases(account))[0],
    singleAttempt: true,
    to,
    cc,
    bcc,
    subject,
    textBody: body,
    htmlBody,
    threadId,
    threadAccount: account,
    inReplyTo,
    references,
    rfcMessageId: input.rfcId,
    attachments,
  });
  if (!result.id || !result.threadId)
    throw new HttpError(502, "Gmail did not return a message reference.", {
      ambiguous: true,
    });
  const c = await archiveMessage({
    channel: "email",
    account,
    threadId: result.threadId,
    address: input.address,
    providerId: result.id,
    direction: "outbound",
    at: new Date(),
    subject,
    content: {
      text: body,
      subject,
      to,
      from: result.from ?? undefined,
      cc,
      bcc,
    },
    status: "sent",
  });
  if (threadId)
    await resolveCustomerEmailActionsForReply({
      gmailThreadId: threadId,
      replyToMessageId: replyingTo,
      sentMessageId: result.id,
      actorId: input.actorId,
    }).catch(() => undefined);
  return { providerId: result.id, conversationId: c?.id ?? null };
}
export async function emailAttachment(
  id: string,
  messageId: string,
  attachmentId: string,
) {
  const c = await conversation(id);
  if (c.channel !== "email")
    throw new HttpError(400, "This is not an email conversation.");
  const account = mailbox(c.account_key);
  const original = await fetchMessagePayload(
    (account === "backup" ? "backup:" : "") + validProviderId(messageId),
  );
  if (!original || original.message.threadId !== c.provider_thread_id)
    throw new HttpError(403, "Attachment is outside this conversation.");
  const attachment = attachmentList(original.message.payload).find(
    (a) => a.id === attachmentId,
  );
  if (!attachment || attachment.size > 15 * 1024 * 1024)
    throw new HttpError(400, "Attachment is unavailable or exceeds 15 MB.");
  const r = await getGmailClient(account).users.messages.attachments.get({
    userId: "me",
    messageId,
    id: attachmentId,
  });
  return { ...attachment, bytes: Buffer.from(r.data.data ?? "", "base64url") };
}
