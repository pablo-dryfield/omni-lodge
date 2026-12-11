import type { Transaction } from "sequelize";
import HttpError from "../../errors/HttpError.js";
import EmailTemplate from "../../models/EmailTemplate.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";
import { renderStoredEmailTemplate } from "../emailTemplates/emailTemplateRenderer.js";
import {
  listManagedWhatsAppTemplates,
  previewManagedWhatsAppTemplate,
} from "../whatsappTemplateManagementService.js";
import { resolveWhatsAppTemplateVariables } from "../whatsappTemplateVariableService.js";
import { assertMessageAccess, requestForActor } from "./access.js";
import { rows } from "./store.js";
import { channelOf, normalizeAddress, contactKey } from "./policy.js";
import { whatsappAccount } from "./whatsapp.js";
import {
  normalizeConditions,
  normalizeTiming,
  evaluateConditions,
  automationTiming,
  bookingSelectSql,
  enrichBooking,
  type BookingData,
  type Condition,
  type Timing,
  bookingRuleFields,
} from "./automationPolicy.js";
import type { DispatchPayload, MessageChannel } from "./types.js";
export type RuleDefinition = {
  includeCancelled: boolean;
  channel: MessageChannel;
  account: "primary" | "backup";
  templateId: string;
  conditions: Condition;
  timing: Timing;
};
export type AutomationRule = {
  id: string;
  name: string;
  enabled: boolean;
  version: number;
  definition: RuleDefinition;
  eligible_from: string;
  created_by: number;
  updated_by: number;
  scan_after_id: string;
};
export function normalizeRule(raw: unknown): RuleDefinition {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new HttpError(400, "A rule definition is required.");
  const v = raw as Record<string, unknown>,
    channel = channelOf(v.channel);
  if (
    v.includeCancelled !== undefined &&
    typeof v.includeCancelled !== "boolean"
  )
    throw new HttpError(400, "Choose whether cancelled bookings are included.");
  const templateId = String(v.templateId ?? "");
  if (!/^[1-9]\d{0,30}$/.test(templateId))
    throw new HttpError(400, "Select a saved template.");
  const account = v.account ?? "primary";
  if (!["primary", "backup"].includes(String(account)))
    throw new HttpError(400, "Choose an email mailbox.");
  return {
    includeCancelled: v.includeCancelled === true,
    channel,
    account: account as RuleDefinition["account"],
    templateId,
    conditions: normalizeConditions(v.conditions),
    timing: normalizeTiming(v.timing),
  };
}
export async function automationBooking(
  id: number,
  transaction?: Transaction,
): Promise<BookingData> {
  const [b] = await rows<BookingData>(
    `SELECT ${bookingSelectSql} FROM bookings b WHERE b.id = :id`,
    { id },
    transaction,
  );
  if (!b) throw new HttpError(404, "Booking not found.");
  return enrichBooking(b);
}
export async function emailTemplatePreview(
  template: EmailTemplate,
  b: BookingData,
) {
  const context: Record<string, unknown> = {
    ...b,
    booking_reference: b.platformBookingId ?? b.id,
    guest_name: b.guestFullName,
  };
  for (const f of bookingRuleFields) {
    const value = b[f.key];
    context[f.key] = value instanceof Date ? value.toISOString() : value;
    context[`booking.${f.key}`] = context[f.key];
    if (f.column) context[f.column] = context[f.key];
  }
  const variables = await resolveWhatsAppTemplateVariables(Number(b.id));
  for (const v of variables) context[v.key] = v.value;
  const tokens = [
    ...`${template.subjectTemplate}\n${template.bodyTemplate}`.matchAll(
      /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g,
    ),
  ].map((x) => x[1]);
  const missing = [
    ...new Set(
      tokens.filter(
        (k) =>
          context[k] === null || context[k] === undefined || context[k] === "",
      ),
    ),
  ];
  if (missing.length)
    throw new HttpError(
      409,
      `Missing template variables: ${missing.join(", ")}.`,
    );
  const rendered = await renderStoredEmailTemplate({ template, context });
  if (
    !rendered.subject.trim() ||
    (!rendered.textBody.trim() && !rendered.htmlBody)
  )
    throw new HttpError(409, "Template has no subject or content.");
  if (
    rendered.subject.length > 998 ||
    rendered.textBody.length > 50000 ||
    (rendered.htmlBody?.length ?? 0) > 300000
  )
    throw new HttpError(409, "Rendered message is too large.");
  return rendered;
}
export async function renderAutomation(
  def: RuleDefinition,
  b: BookingData,
  enforceEligibility = true,
) {
  const address = normalizeAddress(
    def.channel,
    b[def.channel === "email" ? "guestEmail" : "guestPhone"],
  );
  if (!address)
    throw new HttpError(
      409,
      def.channel === "email"
        ? "Booking has no valid email."
        : "Booking has no valid phone with + and country code.",
    );
  const key = contactKey(def.channel, address);
  const [pref] = await rows<{
    opted_in_at: string | null;
    opted_out_at: string | null;
  }>(
    "SELECT opted_in_at,opted_out_at FROM message_center_contact_preferences WHERE channel = :channel AND contact_key = :key",
    { channel: def.channel, key },
  );
  if (
    pref?.opted_out_at &&
    (!pref.opted_in_at ||
      Date.parse(pref.opted_out_at) >= Date.parse(pref.opted_in_at))
  )
    throw new HttpError(409, "This contact has opted out.");
  if (def.channel === "email") {
    const template = await EmailTemplate.findByPk(def.templateId);
    if (!template?.isActive)
      throw new HttpError(409, "Email template is inactive or missing.");
    const rendered = await emailTemplatePreview(template, b);
    return {
      address,
      account: def.account,
      payload: {
        text: rendered.textBody,
        html: rendered.htmlBody ?? undefined,
        subject: rendered.subject,
        mode: "new",
      } as DispatchPayload,
      preview: rendered,
    };
  }
  const [opted] = await rows(
    "SELECT id FROM message_center_conversations WHERE channel='whatsapp' AND account_key = :account AND contact_key = :key AND opted_in_at IS NOT NULL AND (opted_out_at IS NULL OR opted_in_at>opted_out_at) LIMIT 1",
    { account: whatsappAccount(), key },
  );
  if (enforceEligibility && !pref?.opted_in_at && !opted)
    throw new HttpError(409, "WhatsApp opt-in has not been recorded.");
  const template = (await listManagedWhatsAppTemplates()).find(
    (t) => t.metaTemplateId === def.templateId,
  );
  if (
    !template ||
    template.status !== "APPROVED" ||
    !template.bookingSendSupported
  )
    throw new HttpError(
      409,
      template?.bookingSupportReason ??
        "Choose a synchronized, approved WhatsApp template.",
    );
  const preview = await previewManagedWhatsAppTemplate({
    metaTemplateId: def.templateId,
    bookingId: b.id,
  });
  if (preview.missingVariables.length)
    throw new HttpError(
      409,
      `Missing template variables: ${preview.missingVariables.join(", ")}.`,
    );
  return {
    address,
    account: whatsappAccount(),
    payload: {
      text: [preview.header?.text, preview.body, preview.footer]
        .filter(Boolean)
        .join("\n\n"),
      subject: "",
      mode: "new",
      templateId: def.templateId,
    } as DispatchPayload,
    preview,
  };
}
// Revalidated by the existing queue immediately before the provider call. Rule edits,
// contact changes, cancellations and rescheduling cannot silently send an old reminder.
export async function guardAutomationDispatch(
  id: string,
  expectedContactKey: string,
  actorId: number,
) {
  await refreshConfigCacheKeys(["MESSAGE_AUTOMATION_ENABLED"]);
  if (getConfigValue("MESSAGE_AUTOMATION_ENABLED") !== true)
    throw new HttpError(409, "Message automations are disabled.");
  const [d] = await rows<{
    rule_id: string;
    booking_id: string;
    rule_version: number;
    discovered_at: string;
    campaign_id: string;
  }>("SELECT * FROM message_automation_deliveries WHERE id = :id", { id });
  if (!d) throw new HttpError(409, "Automation delivery was removed.");
  const [r] = await rows<AutomationRule>(
    "SELECT * FROM message_automation_rules WHERE id = :id",
    { id: d.rule_id },
  );
  if (!r?.enabled || r.version !== d.rule_version || r.updated_by !== actorId)
    throw new HttpError(409, "Automation was paused or changed.");
  await assertMessageAccess(await requestForActor(actorId), "create");
  const b = await automationBooking(Number(d.booking_id));
  if (
    (!r.definition.includeCancelled &&
      ["cancelled", "refunded"].includes(String(b.status))) ||
    new Date(String(b.createdAt)).getTime() <
      new Date(r.eligible_from).getTime() ||
    b.mergedSource === true ||
    !evaluateConditions(r.definition.conditions, b).matches
  )
    throw new HttpError(409, "Booking no longer matches this automation.");
  const timing = automationTiming(
    r.definition.timing,
    b,
    new Date(),
    new Date(d.discovered_at),
  );
  if (!timing.ready)
    throw new HttpError(409, timing.reason ?? "This message is no longer due.");
  const rendered = await renderAutomation(r.definition, b);
  if (contactKey(r.definition.channel, rendered.address) !== expectedContactKey)
    throw new HttpError(409, "Booking contact has changed.");
  return { ...rendered.payload, automationDeliveryId: id };
}
