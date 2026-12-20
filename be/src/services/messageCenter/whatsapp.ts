import {recordWhatsAppUsage} from './whatsappUsage.js';
import {renderWhatsAppDraft,materializeWhatsAppData,normalizeTemplateDelivery} from './whatsappDraft.js';
import {whatsappRecord, type WhatsAppMessageDraft} from './whatsappMessagePolicy.js';
import { createHash } from "node:crypto";
import {
  getWhatsAppEmbeddedSignupConfig,
  resolveWhatsAppOnboardingGeneration,
} from "../../config/whatsappConfig.js";
import {
  getConfigValueRaw,
  refreshConfigCacheKeys,
  getConfigValue,
} from "../configService.js";
import { WhatsAppMetaGraphClient } from "../whatsappMetaGraphClient.js";
import {
  listWhatsAppMessageTemplates,
  sendWhatsAppTemplateMessage,
} from "../whatsappOutboundMessageService.js";
import {
  listManagedWhatsAppTemplates,
  sendManagedWhatsAppTemplate,
  previewManagedWhatsAppTemplate,
} from "../whatsappTemplateManagementService.js";
import WhatsAppSourceState from "../../models/WhatsAppSourceState.js";
import type { WhatsAppWebhookBatch } from "../../types/whatsapp.js";
import HttpError from "../../errors/HttpError.js";
import { archiveMessage, rows } from "./store.js";
import { contactKey, normalizeAddress, withinReplyWindow } from "./policy.js";
import type { DispatchPayload, ConversationRow } from "./types.js";

const keys = [
  "WHATSAPP_BUSINESS_ACCESS_TOKEN",
  "WHATSAPP_WABA_ID",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_META_APP_ID",
  "WHATSAPP_META_APP_SECRET",
  "WHATSAPP_META_GRAPH_API_VERSION",
  "WHATSAPP_EMBEDDED_SIGNUP_CONFIG_ID",
  "WHATSAPP_ONBOARDING_GENERATION",
];
export const whatsappAccount = () =>
  `${getConfigValueRaw("WHATSAPP_PHONE_NUMBER_ID") ?? "unconnected"}:${createHash("sha256").update(resolveWhatsAppOnboardingGeneration()).digest("hex").slice(0, 12)}`;
export async function whatsappConnection() {
  await refreshConfigCacheKeys(keys);
  const phone = getConfigValueRaw("WHATSAPP_PHONE_NUMBER_ID"),
    token = getConfigValueRaw("WHATSAPP_BUSINESS_ACCESS_TOKEN");
  const state = await WhatsAppSourceState.findByPk(1);
  if (
    !phone ||
    !token ||
    state?.disconnectedGeneration === resolveWhatsAppOnboardingGeneration()
  )
    throw new HttpError(
      409,
      "WhatsApp is disconnected. Reconnect it in Settings → WhatsApp.",
    );
  return {
    phone,
    token,
    account: whatsappAccount(),
    client: new WhatsAppMetaGraphClient(getWhatsAppEmbeddedSignupConfig()),
  };
}
export async function whatsappTemplates() {
  const [simple, managed] = await Promise.all([
    listWhatsAppMessageTemplates(undefined, true),
    listManagedWhatsAppTemplates(),
  ]);
  return { simple, managed };
}
export async function archiveWhatsAppEvents(batch: WhatsAppWebhookBatch) {
  if (getConfigValue("MESSAGE_CENTER_ENABLED") !== true) return;
  const configuredPhone = getConfigValueRaw("WHATSAPP_PHONE_NUMBER_ID"),
    account = whatsappAccount();
  for (const event of batch.events) {
    if (event.kind !== "message" && event.kind !== "status") continue;
    if (event.phoneNumberId !== configuredPhone) continue;
    if (event.kind === "status") {
      await recordWhatsAppUsage(event);
      const ranks: Record<string, number> = { sent: 1, delivered: 2, read: 3 };
      const status = ranks[event.status]
        ? event.status
        : event.status === "failed"
          ? "failed"
          : null;
      if (!status) continue;
      const update = `CASE WHEN :status = 'failed' AND COALESCE(delivery_status,'') NOT IN ('delivered','read') THEN :status WHEN :status = 'read' THEN :status WHEN :status = 'delivered' AND COALESCE(delivery_status,'')<>'read' THEN :status WHEN :status = 'sent' AND delivery_status IS NULL THEN :status ELSE delivery_status END`;
      await rows(
        `UPDATE message_center_messages SET delivery_status=${update},updated_at=now() WHERE provider_message_id=:provider AND conversation_id IN(SELECT id FROM message_center_conversations WHERE account_key=:account) RETURNING id`,
        { provider: event.messageId, account, status },
      );
      await rows(
        `UPDATE message_center_recipients SET status=CASE WHEN status='read' THEN status WHEN :status = 'read' THEN :status WHEN status='delivered' THEN status WHEN :status = 'delivered' THEN :status WHEN :status = 'failed' THEN :status WHEN status IN('sending','unknown','sent') THEN :status ELSE status END,last_error=CASE WHEN :status = 'failed' THEN :error ELSE last_error END,updated_at=now() WHERE provider_message_id=:provider AND campaign_id IN(SELECT id FROM message_center_campaigns WHERE account_key=:account) RETURNING id`,
        {
          provider: event.messageId,
          account,
          status,
          error: event.deliveryErrorCode
            ? "Meta delivery failed (" +
              event.deliveryErrorCode.slice(0, 64) +
              ")"
            : null,
        },
      );
      continue;
    }
    const raw =
      event.direction === "inbound" ? event.senderWaId : event.recipientWaId;
    const address = normalizeAddress(
      "whatsapp",
      "+" + (raw ?? "").replace(/^\+/, ""),
    );
    if (!address) continue;
    const key = contactKey("whatsapp", address),
      at = event.timestamp;
    if (
      !Number.isFinite(at.getTime()) ||
      at.getTime() > Date.now() + 5 * 60000 ||
      at.getTime() <
        Date.now() -
          Number(getConfigValue("MESSAGE_CENTER_RETENTION_DAYS") ?? 180) *
            86400000
    )
      continue;
    const target =
      event.action === "create"
        ? event.messageId
        : (event.targetMessageId ?? event.messageId);
    if (event.action !== "create") {
      // Edits/revocations must never create a second message or reset the reply window.
      const [c] = await rows<ConversationRow>(
        "SELECT * FROM message_center_conversations WHERE channel='whatsapp' AND account_key=:account AND provider_thread_id=:key",
        { account, key },
      );
      if (c)
        await rows(
          "UPDATE message_center_messages SET content_encrypted=CAST(:content AS jsonb),updated_at=now() WHERE conversation_id=:id AND provider_message_id=:target RETURNING id",
          {
            id: c.id,
            target,
            content: (await import("./policy.js")).seal({
              text:
                event.action === "revoke"
                  ? "Message deleted"
                  : (event.text ?? ""),
              type: event.messageType,
              revoked: event.action === "revoke",
            }),
          },
        );
      continue;
    }
    if (event.direction === 'inbound' && ['button', 'interactive'].includes(event.messageType))
      await (await import('./tshirtSizes.js')).acceptTshirtSizeReply(event);
    const c = await archiveMessage({
      channel: "whatsapp",
      account,
      threadId: key,
      address,
      name: event.contactName,
      providerId: target,
      direction: event.direction,
      at,
      contextId: event.contextMessageId,
      content: {
        text: event.text ?? `[${event.messageType}]`,
        ...(event.content?{whatsapp:{type:event.messageType as WhatsAppMessageDraft['type'],content:event.content}}:{}),
        type: event.messageType,
      },
    });
    if (
      c &&
      event.direction === "inbound" &&
      /^(stop|unsubscribe|cancel messages|stop messages)$/i.test(
        (event.text ?? "").trim(),
      )
    ) {
      await rows(
        "INSERT INTO message_center_contact_preferences(channel,contact_key,opted_out_at) VALUES('whatsapp',:key,:at) ON CONFLICT(channel,contact_key) DO UPDATE SET opted_out_at=GREATEST(message_center_contact_preferences.opted_out_at,EXCLUDED.opted_out_at),updated_at=now() RETURNING contact_key",
        { key, at },
      );
      await rows(
        "UPDATE message_center_conversations SET opted_out_at=:at,updated_at=now() WHERE channel='whatsapp' AND contact_key=:key RETURNING id",
        { key, at },
      );
    }
  }
}
export async function sendWhatsApp(input: {
  payload: DispatchPayload;
  address: string;
  account: string;
  bookingIds: number[];
  actorId: number;
  consent: boolean;
}) {
  const connection = await whatsappConnection();
  if (connection.account !== input.account)
    throw new HttpError(
      409,
      "WhatsApp was reconnected. Review this message before resending.",
    );
  const [existing] = await rows<ConversationRow>(
    "SELECT * FROM message_center_conversations WHERE channel='whatsapp' AND account_key=:account AND contact_key=:key",
    { account: input.account, key: contactKey("whatsapp", input.address) },
  );
  const [preference] = await rows<{
    opted_in_at: string | null;
    opted_out_at: string | null;
  }>(
    "SELECT opted_in_at,opted_out_at FROM message_center_contact_preferences WHERE channel='whatsapp' AND contact_key=:key",
    { key: contactKey("whatsapp", input.address) },
  );
  if (
    existing?.opted_out_at ||
    (preference?.opted_out_at &&
      (!preference.opted_in_at ||
        Date.parse(preference.opted_out_at) >=
          Date.parse(preference.opted_in_at)))
  )
    throw new HttpError(
      409,
      "This contact has opted out of WhatsApp messages.",
    );
  const p = input.payload;
  let providerId: string;
  let sentText = p.text;
  let archivedWhatsApp:WhatsAppMessageDraft|undefined;
  let archivedTemplate:Record<string,unknown>|undefined;
  const bookingId=p.whatsappBookingId??input.bookingIds[0];
  if (p.templateId || p.templateName) {
    if (!input.consent && !existing?.opted_in_at)
      throw new HttpError(
        400,
        "WhatsApp opt-in must be recorded before starting a conversation.",
      );
    if (p.templateId) {
      const preview = await previewManagedWhatsAppTemplate({
        metaTemplateId: p.templateId,
        bookingId: bookingId,
        deliveryConfig:p.templateDelivery,
      });
      if(preview.header?.qrValue&&!p.whatsappBookingId&&input.bookingIds.length!==1)throw new HttpError(409,'A booking QR message needs exactly one selected booking per contact. Narrow the audience or select one booking.');
      sentText = [preview.header?.text, preview.body, preview.footer]
        .filter(Boolean)
        .join("\n\n");
      const accepted = await sendManagedWhatsAppTemplate({
          metaTemplateId: p.templateId,
          bookingId: bookingId,
          recipient: input.address,
          actorId: input.actorId,
          deliveryConfig:p.templateDelivery,
          staffInvitationValidated: !!p.staffInviteDeliveryId,
        });
      providerId=accepted.messageId;archivedTemplate={...accepted.snapshot,preview};
    } else {
      if (p.templateName?.startsWith('ktk_staff_groups_')) throw new HttpError(403, 'Staff group templates can only be sent by the staff-arrival automation.');
      const available = await listWhatsAppMessageTemplates(undefined, true);
      const selected = available.find(
        (t) => t.name === p.templateName && t.language === p.templateLanguage,
      );
      if (!selected)
        throw new HttpError(
          409,
          "This WhatsApp template is no longer available.",
        );
      sentText = selected.body || `Template: ${selected.name}`;
      providerId = (
        await sendWhatsAppTemplateMessage({
          recipient: input.address,
          templateName: p.templateName,
          languageCode: p.templateLanguage,
        })
      ).messageId;
    }
  } else {
    if (!withinReplyWindow(existing?.last_inbound_at ?? null))
      throw new HttpError(
        409,
        "The 24-hour reply window is closed. Choose an approved WhatsApp template.",
      );
    let context: string | undefined;
    if (p.messageId) {
      if (!p.conversationId || existing?.id !== p.conversationId)
        throw new HttpError(
          400,
          "Choose a message from this WhatsApp conversation.",
        );
      const [m] = await rows(
        "SELECT id FROM message_center_messages WHERE conversation_id=:id AND provider_message_id=:provider",
        { id: existing.id, provider: p.messageId },
      );
      if (!m) throw new HttpError(400, "Quoted message not found.");
      context = p.messageId;
    }
    const raw=p.whatsapp??{type:'text',content:{body:p.text,preview_url:false}};
    if(JSON.stringify(raw).includes('"bookingQr":true')&&!p.whatsappBookingId&&input.bookingIds.length!==1)throw new HttpError(409,'A booking QR message needs exactly one selected booking per contact. Narrow the audience or select one booking.');
    const rendered=await renderWhatsAppDraft(raw,bookingId);
    if(rendered.message.type==='reaction'){
      const target=String(whatsappRecord(rendered.message.content).message_id);
      if(!existing||!p.conversationId||existing.id!==p.conversationId)throw new HttpError(400,'Choose the conversation for this reaction.');
      const[m]=await rows('SELECT id FROM message_center_messages WHERE conversation_id=:id AND provider_message_id=:provider',{id:existing.id,provider:target});
      if(!m)throw new HttpError(400,'The reaction target is not in this conversation.');
    }
    const message=await materializeWhatsAppData(rendered.message,connection,bookingId,input.actorId);
    providerId=await connection.client.sendMessage(connection.token,connection.phone,{recipient:input.address,message,contextMessageId:context});
    sentText=rendered.text;archivedWhatsApp=message;
  }
  const c = await archiveMessage({
    channel: "whatsapp",
    account: input.account,
    threadId: contactKey("whatsapp", input.address),
    address: input.address,
    providerId,
    direction: "outbound",
    at: new Date(),
    bookingIds: input.bookingIds,
    contextId: p.messageId,
    content: {
      text: sentText,
      ...(archivedWhatsApp?{type:archivedWhatsApp.type,whatsapp:archivedWhatsApp}:{}),
      ...(archivedTemplate?{whatsappTemplate:archivedTemplate}:{}),
      templateName: p.templateName,
      templateLanguage: p.templateLanguage,
    },
    status: "sent",
  });
  if (c && input.consent && !p.bookingConsentOnly)
    await rows(
      "UPDATE message_center_conversations SET opted_in_at=COALESCE(opted_in_at,now()) WHERE id=:id RETURNING id",
      { id: c.id },
    );
  return { providerId, conversationId: c?.id ?? null };
}
