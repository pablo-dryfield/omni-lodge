import type { Transaction } from "sequelize";
import HttpError from "../../errors/HttpError.js";
import { parseTaskAutomationRules } from '../../config/taskAutomationConfig.js';
import EmailTemplate from "../../models/EmailTemplate.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";
import {
  listManagedWhatsAppTemplates,
  previewManagedWhatsAppTemplate,
} from "../whatsappTemplateManagementService.js";
import { assertMessageAccess, requestForActor } from "./access.js";
import { rows } from "./store.js";
import { channelOf, normalizeAddress, contactKey, textField } from "./policy.js";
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
} from "./automationPolicy.js";
import type { DispatchPayload, MessageChannel } from "./types.js";
import { attachBookingEmailQr } from './emailBookingQr.js';
export type RuleDefinition = {
  includeCancelled: boolean;
  channel: MessageChannel;
  account: "primary" | "backup";
  templateId: string;
  includeBookingQr?: boolean;
  bookingConsent?: { confirmed: true; source: string };
  taskPlannerRuleId?: string;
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
  if (v.includeBookingQr !== undefined && typeof v.includeBookingQr !== 'boolean')
    throw new HttpError(400, 'Choose whether to include a booking QR.');
  if (v.includeBookingQr === true && channel !== 'email')
    throw new HttpError(400, 'The email booking QR option only applies to email rules.');
  let bookingConsent: RuleDefinition["bookingConsent"];
  let taskPlannerRuleId: string | undefined;
  if (v.taskPlannerRuleId !== undefined) {
    if (channel !== 'whatsapp' || typeof v.taskPlannerRuleId !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,63}$/.test(v.taskPlannerRuleId))
      throw new HttpError(400, 'Choose a valid WhatsApp feedback Task Planner rule ID.');
    taskPlannerRuleId = v.taskPlannerRuleId;
  }
  if (v.bookingConsent !== undefined) {
    const consent = v.bookingConsent as Record<string, unknown> | null;
    if (
      channel !== "whatsapp" || !consent ||
      Array.isArray(consent) || consent.confirmed !== true
    )
      throw new HttpError(400, "Confirm ticket-holder consent for WhatsApp booking reminders.");
    bookingConsent = {
      confirmed: true,
      source: textField(consent.source, 1000, "Consent source", true),
    };
  }
  return {
    includeCancelled: v.includeCancelled === true,
    channel,
    account: account as RuleDefinition["account"],
    templateId,
    ...(v.includeBookingQr === true ? { includeBookingQr: true } : {}),
    ...(bookingConsent ? { bookingConsent } : {}),
    ...(taskPlannerRuleId ? { taskPlannerRuleId } : {}),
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
export { renderBookingEmailTemplate as emailTemplatePreview } from './emailTemplates.js';
import { renderBookingEmailTemplate as emailTemplatePreview } from './emailTemplates.js';
export async function renderAutomation(
  def: RuleDefinition,
  b: BookingData,
  enforceEligibility = true,
) {
  if (def.taskPlannerRuleId && enforceEligibility) {
    await refreshConfigCacheKeys(['TASK_AUTOMATION_RULES']);
    const linked = parseTaskAutomationRules(getConfigValue('TASK_AUTOMATION_RULES') ?? []).find(r => r.id === def.taskPlannerRuleId && r.kind === 'booking_review');
    if (!linked?.enabled) throw new HttpError(409, 'The linked customer-feedback task rule is disabled.');
    const [closed] = await rows("SELECT id FROM task_automation_items WHERE booking_id=:booking AND rule_id=:rule AND status IN ('waived','completed') LIMIT 1", { booking: b.id, rule: def.taskPlannerRuleId });
    if (closed) throw new HttpError(409, 'This customer follow-up was already completed or waived in Task Planner.');
  }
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
    const email = await emailTemplatePreview(template, b);
    const rendered = def.includeBookingQr ? await attachBookingEmailQr(email, Number(b.id)) : email;
    return {
      address,
      account: def.account,
      payload: {
        text: rendered.textBody,
        html: rendered.htmlBody ?? undefined,
        subject: rendered.subject,
        mode: "new",
        ...(def.includeBookingQr && 'bookingQrAttachment' in rendered ? {
          bookingQrAttachment: rendered.bookingQrAttachment,
          emailDraft: { templateId: Number(def.templateId), templateType: template.templateType,
            subjectTemplate: template.subjectTemplate, bodyTemplate: template.bodyTemplate, bookingId: Number(b.id) },
        } : {}),
      } as DispatchPayload,
      preview: rendered,
    };
  }
  const [opted] = await rows(
    "SELECT id,opted_in_at,opted_out_at FROM message_center_conversations WHERE channel='whatsapp' AND account_key = :account AND contact_key = :key ORDER BY updated_at DESC LIMIT 1",
    { account: whatsappAccount(), key },
  );
  if (
    opted?.opted_out_at &&
    (!opted.opted_in_at || Date.parse(String(opted.opted_out_at)) >= Date.parse(String(opted.opted_in_at)))
  )
    throw new HttpError(409, "This contact has opted out.");
  const template = (await listManagedWhatsAppTemplates()).find(
    (t) => t.metaTemplateId === def.templateId,
  );
  if (template?.name?.startsWith('ktk_staff_groups_')) throw new HttpError(409, 'Staff group invitations cannot be sent by a booking automation.');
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
  // Meta can categorize review requests as Marketing. The explicit feedback-task
  // link is revalidated above; its documented consent stays scoped to this rule.
  const feedbackCategory = !!def.taskPlannerRuleId && template.category === 'MARKETING';
  if (def.bookingConsent && template.category !== "UTILITY" && !feedbackCategory)
    throw new HttpError(409, "Ticket-holder consent can only be used with an approved utility booking template.");
  if (enforceEligibility && !pref?.opted_in_at && !opted?.opted_in_at && !def.bookingConsent)
    throw new HttpError(409, "WhatsApp opt-in has not been recorded.");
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
      consentConfirmed: true,
      bookingConsentOnly: !!def.bookingConsent,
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
