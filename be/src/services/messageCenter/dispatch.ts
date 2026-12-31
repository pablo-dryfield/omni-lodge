import { normalizeWhatsAppMessage } from './whatsappMessagePolicy.js';
import type { VerifiedMcpWriteContext } from '../mcp/delegation.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from '../mcp/businessReceipts.js';
import { normalizeTemplateDelivery } from './whatsappDraft.js';
import { normalizeEmailDraft, renderEmailDraft } from './emailTemplates.js';
import { renderEmailDispatchDraft } from './emailBookingQr.js';
import EmailTemplate from '../../models/EmailTemplate.js';
import AuditLog from '../../models/AuditLog.js';
import type { Transaction } from 'sequelize';
import { resultDigest } from '../mcp/canonicalJson.js';
import { bookingEmailSourceSnapshot } from './emailSourceSnapshot.js';
import { emailTemplateSourceDigest } from './emailTemplateSnapshot.js';
import { randomUUID } from "node:crypto";
import sequelize from "../../config/database.js";
import HttpError from "../../errors/HttpError.js";
import { assertOutboundEmailAllowed } from "../../config/outboundEmailPolicy.js";
import type { AuthenticatedRequest } from "../../types/AuthenticatedRequest.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";
import { MESSAGE_CENTER_CONFIG_KEYS } from "../../config/messageCenterConfig.js";
import { assertMessageAccess, requestForActor } from "./access.js";
import { audience } from "./audience.js";
import { rows, conversation } from "./store.js";
import {
  normalizeCriteria,
  normalizeAddress,
  requireUuid,
  textField,
  contactKey,
  seal,
  unseal,
  payloadHash,
  channelOf,
} from "./policy.js";
import { addressList, mailbox, sendEmail, syncEmailThread } from "./email.js";
import { sendWhatsApp, whatsappConnection } from "./whatsapp.js";
import { guardAutomationDispatch } from './automationGuard.js';
import { guardStaffInvitationDispatch } from './staffInvitations.js';
import type {
  AudienceCriteria,
  AudienceRecipient,
  DispatchPayload,
  MessageChannel,
} from "./types.js";

type Campaign = {
  id: string;
  channel: MessageChannel;
  account_key: string;
  kind: string;
  criteria: AudienceCriteria;
  payload_encrypted: unknown;
  request_hash: string;
  status: string;
  created_by: number;
  name: string;
};
type Recipient = {
  id: string;
  contact_key: string;
  address_encrypted: unknown;
  booking_ids: number[];
  campaign_id: string;
  conversation_id: string | null;
  provider_message_id: string | null;
  status: string;
};
export const audienceFingerprint = (recipients: AudienceRecipient[]) =>
  payloadHash(
    recipients
      .map((r) => ({
        key: r.key,
        address: r.address,
        bookingIds: r.bookingIds,
      }))
      .sort((a, b) => a.key.localeCompare(b.key)),
  );
export async function submitDispatch(
  req: AuthenticatedRequest,
  raw: Record<string, unknown>,
  mcpContext?: VerifiedMcpWriteContext,
) {
  if (mcpContext && (mcpContext.capability !== 'messages.send_saved_email' || mcpContext.userId !== req.authContext?.id
    || raw.channel !== 'email' || raw.kind !== 'individual')) {
    throw new HttpError(403, 'Use the exact reviewed individual email action.');
  }
  const id = requireUuid(raw.id),
    channel = channelOf(raw.channel),
    criteria = normalizeCriteria(raw.criteria ?? {}),
    kind = raw.kind === "broadcast" ? "broadcast" : "individual";
  const value = (raw.payload ?? {}) as Record<string, unknown>;
  const mode = value.mode === undefined ? "new" : String(value.mode);
  if (!["new", "reply", "reply-all", "forward"].includes(mode))
    throw new HttpError(400, "Choose a message action.");
  const payload: DispatchPayload = {
    text: textField(value.text, channel === "email" ? 50000 : 4096, "Message"),
    subject: textField(
      value.subject,
      998,
      "Subject",
      channel === "email" && mode === "new",
    ),
    mode: mode as DispatchPayload["mode"],
    cc: addressList(value.cc),
    bcc: addressList(value.bcc),
    consentConfirmed: value.consentConfirmed === true,
  };
  for (const key of ["templateId", "templateName", "templateLanguage"] as const)
    if (value[key]) payload[key] = textField(value[key], 512, key);
  if (value.whatsapp) {
    if(channel!=='whatsapp')throw new HttpError(400,'WhatsApp content cannot be used for email.');
    payload.whatsapp=normalizeWhatsAppMessage(value.whatsapp);
    if(kind==='broadcast'&&payload.whatsapp.type==='reaction')throw new HttpError(400,'Reactions apply to one conversation, not a broadcast.');
  }
  if(value.templateDelivery){if(channel!=='whatsapp')throw new HttpError(400,'Choose WhatsApp for template delivery settings.');payload.templateDelivery=normalizeTemplateDelivery(value.templateDelivery) as Record<string,unknown>;}
  if(kind==='individual'&&value.whatsappBookingId!==undefined){const bookingId=Number(value.whatsappBookingId);if(!Number.isSafeInteger(bookingId)||bookingId<=0)throw new HttpError(400,'Choose a valid WhatsApp booking.');payload.whatsappBookingId=bookingId;}
  if (value.emailDraft) {
    if (channel !== 'email') throw new HttpError(400, 'Email templates cannot be used for WhatsApp.');
    payload.emailDraft = await normalizeEmailDraft(req, value.emailDraft);
    if (kind === 'broadcast') delete payload.emailDraft.bookingId;
    if (kind === 'individual') payload.emailPreviewHash=textField(value.emailPreviewHash,100,'Email preview',true);
  }
  if (value.includeBookingQr !== undefined && (typeof value.includeBookingQr !== 'boolean'
    || channel !== 'email' || kind !== 'individual' || mode !== 'new' || !payload.emailDraft?.bookingId)) {
    throw new HttpError(400, 'Booking QR attachments require a new individual email with an actual booking.');
  }
  if (!payload.whatsapp && !payload.emailDraft && !payload.text && !payload.templateId && !payload.templateName)
    throw new HttpError(400, "Write a message or choose a WhatsApp template.");
  if (value.conversationId)
    payload.conversationId = requireUuid(value.conversationId);
  if (value.messageId)
    payload.messageId = textField(
      value.messageId,
      256,
      "Original message",
      true,
    );
  if (kind === "broadcast" && (mode !== "new" || payload.cc || payload.bcc))
    throw new HttpError(
      400,
      "Broadcasts send a new private message to each contact.",
    );
  if (channel === "whatsapp" && ["reply-all", "forward"].includes(mode))
    throw new HttpError(400, "WhatsApp supports direct replies.");
  const account =
    channel === "email"
      ? mailbox(raw.account ?? "primary")
      : (await whatsappConnection()).account;
  const name =
    textField(raw.name, 160, "Message name") ||
    payload.subject ||
    "WhatsApp message";
  const requestHash = payloadHash({
    channel,
    criteria,
    kind,
    payload,
    account,
    name,
    address: raw.address ?? null,
    selectedKeys: raw.selectedKeys ?? null,
    audienceHash: raw.audienceHash ?? null,
    groupId: raw.groupId ?? null,
  });
  const [previous] = await rows<Campaign>(
    "SELECT * FROM message_center_campaigns WHERE id=:id",
    { id },
  );
  if (previous) {
    if (
      previous.request_hash !== requestHash ||
      previous.created_by !== req.authContext!.id
    )
      throw new HttpError(
        409,
        "This request was already submitted with different content.",
      );
    return { id, status: previous.status };
  }
  if (payload.emailDraft && kind === 'individual') {
    const rendered=await renderEmailDispatchDraft(payload.emailDraft, value.includeBookingQr as boolean | undefined);
    if (payload.emailPreviewHash!==payloadHash(rendered)) throw new HttpError(409,'The template or booking details changed. Preview the email again before sending.');
    payload.text=rendered.textBody;payload.html=rendered.htmlBody??undefined;payload.subject=rendered.subject;
    if ('bookingQrAttachment' in rendered) payload.bookingQrAttachment = rendered.bookingQrAttachment;
  }
  let recipients: AudienceRecipient[];
  if (kind === "broadcast") {
    const preview = await audience(criteria, channel);
    if (raw.audienceHash !== audienceFingerprint(preview.recipients))
      throw new HttpError(
        409,
        "The audience has changed. Preview the recipients again before sending.",
      );
    recipients = preview.recipients;
    if (raw.selectedKeys !== undefined) {
      if (
        !Array.isArray(raw.selectedKeys) ||
        raw.selectedKeys.some(
          (k) => typeof k !== "string" || !recipients.some((r) => r.key === k),
        )
      )
        throw new HttpError(400, "Invalid selected recipients.");
      const keys = new Set(raw.selectedKeys);
      recipients = recipients.filter((r) => keys.has(r.key));
    }
  } else {
    let address = normalizeAddress(channel, raw.address);
    if (payload.conversationId) {
      const c = await conversation(payload.conversationId);
      if (c.channel !== channel || c.account_key !== account)
        throw new HttpError(
          409,
          "Choose the original account for this conversation.",
        );
      if (mode !== "forward") address = unseal<string>(c.address_encrypted);
    }
    if (!address)
      throw new HttpError(
        400,
        channel === "email"
          ? "Enter a valid email address."
          : "Enter a phone number beginning with + and its country code.",
      );
    recipients = [
      {
        key: contactKey(channel, address),
        address,
        name: address,
        bookingIds: payload.emailDraft?.bookingId ? [payload.emailDraft.bookingId] : payload.whatsappBookingId?[payload.whatsappBookingId]:[],
        productNames: [],
        guestCount: 0,
      },
    ];
  }
  if (!recipients.length)
    throw new HttpError(400, "Select at least one recipient.");
  const groupId = raw.groupId ? requireUuid(raw.groupId) : null;
  if (
    groupId &&
    !(await rows(
      "SELECT id FROM message_center_groups WHERE id=:id AND channel=:channel",
      { id: groupId, channel },
    ).then((x) => x[0]))
  )
    throw new HttpError(400, "Recipient group not found.");
  await sequelize.transaction(async (transaction) => {
    if (mcpContext) {
      await beginMcpBusinessMutation(mcpContext, transaction);
      const draft = payload.emailDraft;
      if (!draft?.bookingId || !draft.templateId || !/^[a-f0-9]{64}$/.test(String(value.expectedBookingSourceDigest))
        || !/^[a-f0-9]{64}$/.test(String(value.expectedTemplateSourceDigest))) throw new HttpError(400, 'Use the exact reviewed booking and saved email template.');
      const snapshot = await bookingEmailSourceSnapshot(draft.bookingId, transaction);
      const template = await EmailTemplate.findByPk(draft.templateId, { transaction, lock: transaction.LOCK.UPDATE });
      if (snapshot.sourceDigest !== value.expectedBookingSourceDigest || !template?.isActive
        || emailTemplateSourceDigest(template) !== value.expectedTemplateSourceDigest) {
        throw new HttpError(409, 'The booking, contact, meeting-point product or saved template changed. Review a fresh email preview.');
      }
    }
    await rows(
      `INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,group_id,criteria,payload_encrypted,request_hash,status,created_by) VALUES(:id,:name,:channel,:account,:kind,:group,CAST(:criteria AS jsonb),CAST(:payload AS jsonb),:hash,'queued',:actor) RETURNING id`,
      {
        id,
        name,
        channel,
        account,
        kind,
        group: groupId,
        criteria: JSON.stringify(criteria),
        payload: seal(payload),
        hash: requestHash,
        actor: req.authContext!.id,
      },
      transaction,
    );
    for (const recipient of recipients)
      await rows(
        `INSERT INTO message_center_recipients(id,campaign_id,contact_key,address_encrypted,display_name,booking_ids,status) VALUES(:id,:campaign,:key,CAST(:address AS jsonb),:name,CAST(:bookings AS integer[]),'queued') RETURNING id`,
        {
          id: randomUUID(),
          campaign: id,
          key: recipient.key,
          address: seal(recipient.address),
          name: recipient.name,
          bookings: `{${recipient.bookingIds.join(",")}}`,
        },
        transaction,
      );
    if (mcpContext) await recordMcpBusinessReceipt(mcpContext, { status: 202, data: { id, status: 'queued' } }, transaction);
  });
  return { id, status: "queued" };
}
export async function campaignList(channel: MessageChannel, offset = 0) {
  return rows(
    `SELECT c.id,c.name,c.channel,c.account_key account,c.kind,c.status,c.created_at,c.created_by,count(r.id)::integer recipients,count(r.id) FILTER(WHERE r.status IN('sent','delivered','read'))::integer sent,count(r.id) FILTER(WHERE r.status='read')::integer read,count(r.id) FILTER(WHERE r.replied_at IS NOT NULL)::integer replied,count(r.id) FILTER(WHERE r.status IN('failed','unknown'))::integer errors FROM message_center_campaigns c LEFT JOIN message_center_recipients r ON r.campaign_id=c.id WHERE c.channel=:channel GROUP BY c.id ORDER BY c.created_at DESC,c.id DESC LIMIT 26 OFFSET :offset`,
    { channel, offset },
  );
}
export async function campaignDetail(id: string) {
  const [campaign] = await rows<Campaign>(
    "SELECT * FROM message_center_campaigns WHERE id=:id",
    { id },
  );
  if (!campaign) throw new HttpError(404, "Message not found.");
  const recipients = await rows<
    Recipient & {
      display_name: string;
      sent_at: string;
      replied_at: string;
      reply_match: string;
      last_error: string;
    }
  >(
    "SELECT * FROM message_center_recipients WHERE campaign_id=:id ORDER BY created_at,id LIMIT 5000",
    { id },
  );
  return {
    id: campaign.id,
    name: campaign.name,
    channel: campaign.channel,
    account: campaign.account_key,
    status: campaign.status,
    criteria: campaign.criteria,
    payload: unseal<DispatchPayload>(campaign.payload_encrypted),
    recipients: recipients.map((r) => ({
      id: r.id,
      name: r.display_name,
      address: unseal<string>(r.address_encrypted),
      bookingIds: r.booking_ids,
      status: r.status,
      sentAt: r.sent_at,
      repliedAt: r.replied_at,
      replyMatch: r.reply_match,
      error: r.last_error,
      conversationId: r.conversation_id,
    })),
  };
}
export async function campaignActionPreview(id: string, transaction?: Transaction) {
  id = requireUuid(id);
  const [c] = await rows<Campaign & { updated_at: string }>('SELECT * FROM message_center_campaigns WHERE id=:id' + (transaction ? ' FOR UPDATE' : ''), { id }, transaction);
  if (!c) throw new HttpError(404, 'Message not found.');
  const recipients = await rows<Recipient & { display_name: string; updated_at: string }>('SELECT * FROM message_center_recipients WHERE campaign_id=:id ORDER BY id' + (transaction ? ' FOR UPDATE' : ''), { id }, transaction);
  const counts: Record<string, number> = {};
  for (const recipient of recipients) counts[recipient.status] = (counts[recipient.status] ?? 0) + 1;
  const before = JSON.parse(JSON.stringify({ id: c.id, name: c.name, channel: c.channel, account: c.account_key, kind: c.kind, status: c.status,
    criteria: c.criteria, payload: unseal<DispatchPayload>(c.payload_encrypted), counts,
    recipients: recipients.map(r => ({ id: r.id, name: r.display_name, address: unseal<string>(r.address_encrypted), bookingIds: r.booking_ids, status: r.status })) })) as Record<string, unknown>;
  // Hash all retained recipient states/times, including uncertain/in-flight
  // outcomes. Neither the preview nor execution silently drops those rows.
  const sourceDigest = resultDigest(JSON.parse(JSON.stringify({ campaign: c, recipients })));
  return { ...before, counts, sourceDigest };
}

export async function changeCampaign(id: string, action: string, options?: { req: AuthenticatedRequest; context?: VerifiedMcpWriteContext }) {
  if (!["pause", "resume", "cancel"].includes(action))
    throw new HttpError(400, "Choose Pause, Resume or Cancel.");
  return sequelize.transaction(async (transaction) => {
    if (options?.context) await beginMcpBusinessMutation(options.context, transaction);
    // The queue worker takes this same lock before locking recipients and then
    // campaigns. Fence new claims and avoid the old inverse parent/child order.
    await rows("SELECT pg_advisory_xact_lock(hashtext('message-center-dispatch'))", {}, transaction);
    const [c] = await rows<Campaign>(
      "SELECT * FROM message_center_campaigns WHERE id=:id FOR UPDATE",
      { id },
      transaction,
    );
    if (!c) throw new HttpError(404, "Message not found.");
    if (["completed", "cancelled"].includes(c.status))
      throw new HttpError(409, "This dispatch is already finished.");
    const before = options ? await campaignActionPreview(id, transaction) : null;
    if (options?.context && (options.req.body.expectedSourceDigest !== before?.sourceDigest)) {
      throw new HttpError(409, 'The dispatch or recipient outcomes changed. Review a fresh preview.');
    }
    await rows(
      "UPDATE message_center_campaigns SET status=:status,updated_at=now() WHERE id=:id RETURNING id",
      {
        id,
        status:
          action === "pause"
            ? "paused"
            : action === "resume"
              ? "queued"
              : "cancelled",
      },
      transaction,
    );
    if (action === "cancel")
      await rows(
        "UPDATE message_center_recipients SET status='cancelled',updated_at=now() WHERE campaign_id=:id AND status='queued' RETURNING id",
        { id },
        transaction,
      );
    const result = {
      id,
      status:
        action === "pause"
          ? "paused"
          : action === "resume"
            ? "queued"
            : "cancelled",
    };
    if (options) await AuditLog.create({ actorId: options.req.authContext!.id, action: 'dispatch.' + action, entity: 'message_center', entityId: id,
      metaJson: { before: { status: c.status, counts: before?.counts ?? null, sourceDigest: before?.sourceDigest ?? null }, after: result,
        ...(options.context ? { reason: textField(options.req.body.reason, 2000, 'Reason', true) } : {}) } }, { transaction });
    if (options?.context) await recordMcpBusinessReceipt(options.context, { status: 200, data: result }, transaction);
    return result;
  });
}

let running = false;
export async function processMessageQueue(
  providers: { email?: typeof sendEmail; whatsapp?: typeof sendWhatsApp } = {},
) {
  if (running) return;
  if (
    process.env.DISABLE_OUTBOUND_MESSAGES === "true" ||
    process.env.DISABLE_BACKGROUND_JOBS === "true"
  )
    return;
  running = true;
  try {
    await refreshConfigCacheKeys(MESSAGE_CENTER_CONFIG_KEYS);
    if (getConfigValue("MESSAGE_CENTER_ENABLED") !== true) return;
    // A crash/network timeout is not proof of failure. Never reclaim these sends.
    await rows(
      "UPDATE message_center_recipients SET status='unknown',last_error='The worker stopped before delivery was confirmed. Check the conversation before sending again.',updated_at=now() WHERE status='sending' AND claim_at<now()-interval '10 minutes' RETURNING id",
    );
    await rows(
      "UPDATE message_center_campaigns c SET status='completed',updated_at=now() WHERE c.status IN('queued','sending') AND NOT EXISTS(SELECT 1 FROM message_center_recipients r WHERE r.campaign_id=c.id AND r.status IN('queued','sending')) RETURNING id",
    );
    const claim = await sequelize.transaction(async (transaction) => {
      await rows(
        "SELECT pg_advisory_xact_lock(hashtext('message-center-dispatch'))",
        {},
        transaction,
      );
      const candidates = await rows<
        Recipient & { channel: MessageChannel; account_key: string }
      >(
        "SELECT r.*,c.channel,c.account_key FROM message_center_recipients r JOIN message_center_campaigns c ON c.id=r.campaign_id WHERE r.status='queued' AND c.status IN('queued','sending') ORDER BY r.created_at,r.id LIMIT 30 FOR UPDATE OF r SKIP LOCKED",
        {},
        transaction,
      );
      for (const r of candidates) {
        const [usage] = await rows<{
          minute_count: number;
          daily_count: number;
        }>(
          "SELECT count(*) FILTER(WHERE r.claim_at>now()-interval '1 minute')::integer AS minute_count,count(*)::integer AS daily_count FROM message_center_recipients r JOIN message_center_campaigns c ON c.id=r.campaign_id WHERE c.channel=:channel AND c.account_key=:account AND r.claim_at>now()-interval '24 hours'",
          { channel: r.channel, account: r.account_key },
          transaction,
        );
        if (
          Number(usage.minute_count) >=
            Number(getConfigValue("MESSAGE_CENTER_SENDS_PER_MINUTE")) ||
          (r.channel === "email" &&
            Number(usage.daily_count) >=
              Number(getConfigValue("MESSAGE_CENTER_EMAIL_DAILY_LIMIT")))
        )
          continue;
        await rows(
          "UPDATE message_center_recipients SET status='sending',claim_at=now(),updated_at=now() WHERE id=:id RETURNING id",
          { id: r.id },
          transaction,
        );
        await rows(
          "UPDATE message_center_campaigns SET status='sending',updated_at=now() WHERE id=:id RETURNING id",
          { id: r.campaign_id },
          transaction,
        );
        return r;
      }
      return null;
    });
    if (!claim) return;
    const [campaign] = await rows<Campaign>(
      "SELECT * FROM message_center_campaigns WHERE id=:id",
      { id: claim.campaign_id },
    );
    let payload = unseal<DispatchPayload>(campaign.payload_encrypted);
    const address = unseal<string>(claim.address_encrypted);
    let submitted = false;
    try {
      await assertMessageAccess(
        await requestForActor(campaign.created_by),
        "create",
      );
      if (campaign.channel === "email") assertOutboundEmailAllowed();
      if (payload.automationDeliveryId) {
        payload = await guardAutomationDispatch(payload.automationDeliveryId,claim.contact_key,campaign.created_by);
        await rows('UPDATE message_center_campaigns SET payload_encrypted=CAST(:payload AS jsonb) WHERE id = :id RETURNING id',
          {id:campaign.id,payload:seal(payload)});
      }
      if (payload.tshirtSizeDeliveryId) {
        payload = await (await import('./tshirtSizes.js')).guardTshirtSizeDispatch(payload.tshirtSizeDeliveryId, payload.tshirtSizeNonce ?? '', claim.contact_key, campaign.created_by);
      }
      if (payload.staffInviteDeliveryId) {
        payload = await guardStaffInvitationDispatch(payload.staffInviteDeliveryId,claim.contact_key,campaign.created_by);
      }
      if (campaign.kind === "broadcast") {
        const live = await audience(
          { ...campaign.criteria, bookingIds: claim.booking_ids },
          campaign.channel,
        );
        if (!live.recipients.some((r) => r.key === claim.contact_key))
          throw new HttpError(
            409,
            "The booking or contact no longer matches this audience.",
          );
      }
      if (campaign.channel === 'email' && payload.emailDraft && campaign.kind === 'broadcast') {
        const rendered=await renderEmailDraft(payload.emailDraft,claim.booking_ids);
        payload={...payload,subject:rendered.subject,text:rendered.textBody,html:rendered.htmlBody??undefined};
      }
      submitted = true;
      const result =
        campaign.channel === "email"
          ? await (providers.email ?? sendEmail)({
              payload,
              address,
              account: campaign.account_key,
              rfcId: `<message-center-${claim.id}@omni-lodge.com>`,
              actorId: campaign.created_by,
            })
          : await (providers.whatsapp ?? sendWhatsApp)({
              payload,
              address,
              account: campaign.account_key,
              bookingIds: claim.booking_ids,
              actorId: campaign.created_by,
              consent: payload.consentConfirmed === true,
            });
      await rows(
        "UPDATE message_center_recipients SET status=CASE WHEN status IN('delivered','read') THEN status ELSE 'sent' END,provider_message_id=:provider,conversation_id=:conversation,sent_at=now(),updated_at=now() WHERE id=:id RETURNING id",
        {
          id: claim.id,
          provider: result.providerId,
          conversation: result.conversationId,
        },
      );
    } catch (error) {
      const known = error instanceof HttpError && error.status < 500;
      const details = (error as HttpError)?.details as
        | { ambiguous?: boolean }
        | undefined;
      const state = !submitted
        ? "skipped"
        : known || details?.ambiguous === false
          ? "failed"
          : "unknown";
      const message =
        error instanceof HttpError
          ? error.message
          : "Provider delivery was not confirmed. Check the conversation before sending again.";
      await rows(
        "UPDATE message_center_recipients SET status=:status,last_error=:error,updated_at=now() WHERE id=:id RETURNING id",
        { id: claim.id, status: state, error: message.slice(0, 500) },
      );
    }
    await rows(
      "UPDATE message_center_campaigns SET status='completed',updated_at=now() WHERE id=:id AND status IN('queued','sending') AND NOT EXISTS(SELECT 1 FROM message_center_recipients WHERE campaign_id=:id AND status IN('queued','sending')) RETURNING id",
      { id: campaign.id },
    );
  } finally {
    running = false;
  }
}
export async function refreshEmailResponses() {
  const active = await rows<{
    provider_thread_id: string;
    account_key: string;
  }>(
    "SELECT c.provider_thread_id,c.account_key FROM message_center_conversations c WHERE c.channel='email' AND EXISTS(SELECT 1 FROM message_center_recipients r WHERE r.conversation_id=c.id AND r.sent_at>now()-interval '30 days' AND r.replied_at IS NULL) ORDER BY c.updated_at,c.id LIMIT 5",
  );
  for (const c of active)
    await syncEmailThread(mailbox(c.account_key), c.provider_thread_id);
}
