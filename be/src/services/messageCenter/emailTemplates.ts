import {
  isCustomHtmlEmail,
  parseCustomHtmlEmail,
  sanitizeEmailMarkup,
} from "../emailTemplates/customHtmlEmail.js";
import EmailTemplate from "../../models/EmailTemplate.js";
import Product from "../../models/Product.js";
import HttpError from "../../errors/HttpError.js";
import type { AuthenticatedRequest } from "../../types/AuthenticatedRequest.js";
import { renderStoredEmailTemplate } from "../emailTemplates/emailTemplateRenderer.js";
import {
  isVisualEmail,
  parseVisualEmail,
  visualTokens,
} from "../emailTemplates/visualEmail.js";
import {
  listWhatsAppTemplateVariables,
  resolveWhatsAppTemplateVariables,
  searchWhatsAppTemplateBookings,
} from "../whatsappTemplateVariableService.js";
import { bookingRuleFields, type BookingData } from "./automationPolicy.js";
import { assertMessageAccess } from "./access.js";
import { rows } from "./store.js";
import { textField } from "./policy.js";

export type EmailDraft = {
  templateId?: number;
  templateType: "plain_text" | "react_email";
  subjectTemplate: string;
  bodyTemplate: string;
  bookingId?: number;
};
// Names used by existing manifest email templates. Keep these backed by booking
// data; refund/change-event details must not be inferred from current totals.
const legacyBookingFields = [
  ["customerName", "Customer name (legacy)", "text"],
  ["guestName", "Guest name (legacy)", "text"],
  ["customerEmail", "Customer email (legacy)", "text"],
  ["customerPhone", "Customer phone (legacy)", "text"],
  ["bookingId", "Booking ID (legacy)", "number"],
  ["bookingReference", "Booking reference (legacy)", "text"],
  ["reservationId", "Reservation reference (legacy)", "text"],
  ["bookingDate", "Experience date (legacy)", "date"],
  ["bookingDateDisplay", "Formatted experience date (legacy)", "text"],
  ["bookingTime", "Experience time (legacy)", "text"],
  ["experienceDateTime", "Experience date and time (legacy)", "text"],
  ["tourName", "Tour name (legacy)", "text"],
  ["peopleCount", "Guest count (legacy)", "number"],
  ["quantity", "Guest quantity (legacy)", "number"],
] as const;
function addLegacyBookingAliases(context: Record<string, unknown>) {
  Object.assign(context, {
    customerName: context.guestFullName ?? context.guest_full_name,
    guestName: context.guestFullName ?? context.guest_full_name,
    customerEmail: context.guestEmail,
    customerPhone: context.guestPhone,
    bookingId: context.id,
    bookingReference: context.booking_reference,
    reservationId: context.booking_reference,
    bookingDate: context.experienceDate,
    bookingDateDisplay: context.experience_date,
    bookingTime: context.experience_time,
    experienceDateTime: context.experience_datetime,
    tourName: context.productName,
    peopleCount: context.partySizeTotal,
    quantity: context.partySizeTotal,
  });
}
const extraFields = [
  ["meeting_point_name", "Meeting point name"],
  ["meeting_point_address", "Meeting point address"],
  ["meeting_point_instructions", "Meeting point instructions"],
  ["meeting_point_map_url", "Meeting point map link"],
  ["meeting_point_photo_url", "Meeting point photo URL"],
  ["bookings_summary", "Selected bookings summary"],
];
export const emailVariableFields = () => [
  ...bookingRuleFields.map((f) => ({
    key: f.key,
    label: f.label,
    kind: f.kind,
  })),
  ...listWhatsAppTemplateVariables()
    .filter((f) => !bookingRuleFields.some((b) => b.key === f.key))
    .map((f) => ({ key: f.key, label: f.label, kind: "text" })),
  ...extraFields.filter(([key])=>!listWhatsAppTemplateVariables().some(v=>v.key===key)).map(([key, label]) => ({ key, label, kind: "text" })),
  ...legacyBookingFields.map(([key, label, kind]) => ({ key, label, kind })),
];
export const searchEmailTemplateBookings = searchWhatsAppTemplateBookings;
function knownVariables(source: string) {
  const known = new Set([
    ...emailVariableFields().map((f) => f.key),
    ...bookingRuleFields.flatMap((f) => [
      ...(f.column ? [f.column] : []),
      `booking.${f.key}`,
    ]),
    "guest_name",
  ]);
  const unknown = visualTokens(source).filter((k) => !known.has(k));
  if (unknown.length)
    throw new HttpError(400, `Unknown email variables: ${unknown.join(", ")}.`);
}
export function validateEmailBody(type: string, body: string) {
  if (type !== "plain_text" && type !== "react_email")
    throw new HttpError(400, "Choose an email format.");
  if (isCustomHtmlEmail(body)) {
    if (type !== "react_email")
      throw new HttpError(
        400,
        "HTML designs require the designed email format.",
      );
    parseCustomHtmlEmail(body);
    knownVariables(body);
  }
  if (isVisualEmail(body)) {
    if (type !== "react_email")
      throw new HttpError(
        400,
        "Visual designs require the designed email format.",
      );
    const design = parseVisualEmail(body);
    knownVariables(body);
    for (const b of design.blocks)
      if (b.hideIfEmpty) knownVariables(`{{${b.hideIfEmpty}}}`);
  }
}
function samples(): Record<string, unknown> {
  const c: Record<string, unknown> = {};
  for (const f of bookingRuleFields) {
    c[f.key] =
      f.kind === "number"
        ? 3
        : f.kind === "boolean"
          ? true
          : f.kind === "list"
            ? ["Cocktails"]
            : f.kind === "datetime"
              ? "2026-12-31T19:30:00Z"
              : f.kind === "date"
                ? "2026-12-31"
                : f.label;
  }
  Object.assign(c, {
    id: 12345,
    platformBookingId: "KTK-12345",
    guestFirstName: "Alex",
    guestLastName: "Morgan",
    guestFullName: "Alex Morgan",
    guestEmail: "alex@example.test",
    guestPhone: "+48123456789",
    productName: "Krakow Pub Crawl",
    currency: "PLN",
    priceGross: 330,
  });
  for (const v of listWhatsAppTemplateVariables()) c[v.key] = v.sampleValue;
  Object.assign(c, {
    meeting_point_name: "Adam Mickiewicz Monument",
    meeting_point_address: "Rynek Glowny, Krakow",
    meeting_point_instructions: "Search for the pink umbrella!",
    meeting_point_map_url:
      "https://maps.google.com/?q=Adam+Mickiewicz+Monument+Krakow",
    meeting_point_photo_url: "",
    bookings_summary: "Krakow Pub Crawl · 31 December 2026 · 3 guests",
  });
  return c;
}
export async function renderBookingEmailTemplate(
  template: EmailTemplate,
  b: BookingData | null,
  sample = false,
  extra: Record<string, unknown> = {},
) {
  const context: Record<string, unknown> = b
    ? {
        ...b,
        booking_reference: b.platformBookingId ?? b.id,
        guest_name: b.guestFullName,
      }
    : sample
      ? samples()
      : {};
  for (const f of bookingRuleFields) {
    const value = context[f.key];
    context[f.key] = value instanceof Date ? value.toISOString() : value;
    context[`booking.${f.key}`] = context[f.key];
    if (f.column) context[f.column] = context[f.key];
  }
  if (b) {
    for (const v of await resolveWhatsAppTemplateVariables(Number(b.id),(template.bodyTemplate + template.subjectTemplate).includes('experience_staff_first_names')))
      context[v.key] = v.value;
    if (
      /meeting_point_/.test(
        template.bodyTemplate + " " + template.subjectTemplate,
      ) &&
      Number(b.productId) > 0
    ) {
      const product = await Product.findByPk(Number(b.productId), {
        attributes: ["storefrontConfig"],
      });
      const point = product?.storefrontConfig?.content?.meetingPoint;
      Object.assign(context, {
        meeting_point_name: point?.name ?? "",
        meeting_point_address: point?.address ?? "",
        meeting_point_instructions: point?.instructions ?? "",
        meeting_point_map_url: point?.mapUrl ?? "",
        meeting_point_photo_url: point?.photoUrl ?? "",
      });
    }
    context.bookings_summary = `${context.product_name ?? b.productName ?? ""} · ${context.experience_datetime ?? b.experienceDate ?? ""} · ${b.partySizeTotal ?? 0} guests`;
  }
  if (b || sample) addLegacyBookingAliases(context);
  Object.assign(context, extra);
  validateEmailBody(template.templateType, template.bodyTemplate);
  const sources =
    template.subjectTemplate +
    (isVisualEmail(template.bodyTemplate) ? "" : "\n" + template.bodyTemplate);
  const tokens = [...sources.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)].map(
    (m) => m[1],
  );
  const missing = tokens.filter(
    (k) => context[k] === null || context[k] === undefined || context[k] === "",
  );
  if (missing.length)
    throw new HttpError(
      409,
      `Missing template variables: ${missing.join(", ")}.`,
    );
  const rendered = await renderStoredEmailTemplate({ template, context });
  if (rendered.htmlBody && !isVisualEmail(template.bodyTemplate))
    rendered.htmlBody = sanitizeEmailMarkup(rendered.htmlBody);
  if (
    !rendered.subject.trim() ||
    (!rendered.textBody.trim() && !rendered.htmlBody)
  )
    throw new HttpError(409, "The email template rendered empty content.");
  if (
    rendered.subject.length > 998 ||
    rendered.textBody.length > 50000 ||
    (rendered.htmlBody?.length ?? 0) > 300000
  )
    throw new HttpError(400, "The rendered email is too large.");
  return rendered;
}
export async function normalizeEmailDraft(
  req: AuthenticatedRequest,
  raw: unknown,
): Promise<EmailDraft> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new HttpError(400, "Choose an email template.");
  const v = raw as Record<string, unknown>;
  const draft: EmailDraft = {
    templateType: v.templateType as EmailDraft["templateType"],
    subjectTemplate: textField(
      v.subjectTemplate,
      512,
      "Subject template",
      true,
    ),
    bodyTemplate: textField(v.bodyTemplate, 100000, "Template content", true),
  };
  if (v.templateId !== undefined) {
    const id = Number(v.templateId);
    if (!Number.isSafeInteger(id) || id < 1)
      throw new HttpError(400, "Invalid email template.");
    draft.templateId = id;
  }
  if (v.bookingId !== undefined && v.bookingId !== null) {
    const id = Number(v.bookingId);
    if (!Number.isSafeInteger(id) || id < 1)
      throw new HttpError(400, "Choose a booking for variables.");
    draft.bookingId = id;
  }
  validateEmailBody(draft.templateType, draft.bodyTemplate);
  knownVariables(draft.subjectTemplate);
  let saved: EmailTemplate | null = null;
  if (draft.templateId) {
    saved = await EmailTemplate.findByPk(draft.templateId);
    if (!saved?.isActive)
      throw new HttpError(409, "This email template is inactive or missing.");
  }
  // Only saved React source is available to send-only users; visual JSON never executes code.
  if (
    draft.templateType === "react_email" &&
    !isVisualEmail(draft.bodyTemplate) &&
    !isCustomHtmlEmail(draft.bodyTemplate) &&
    (!saved ||
      saved.bodyTemplate !== draft.bodyTemplate ||
      saved.templateType !== draft.templateType)
  )
    await assertMessageAccess(req, "update");
  return draft;
}
export async function draftBooking(id: number): Promise<BookingData> {
  const { bookingSelectSql, enrichBooking } =
    await import("./automationPolicy.js");
  const [b] = await rows<BookingData>(
    `SELECT ${bookingSelectSql} FROM bookings b WHERE b.id = :id`,
    { id },
  );
  if (!b) throw new HttpError(404, "Booking not found.");
  return enrichBooking(b);
}
export async function renderEmailDraft(
  draft: EmailDraft,
  bookingIds?: number[],
  sample = false,
) {
  if (draft.templateId) {
    const saved = await EmailTemplate.findByPk(draft.templateId);
    if (!saved?.isActive)
      throw new HttpError(409, "This email template is inactive or missing.");
  }
  let bookingId = draft.bookingId;
  let summary: string | undefined;
  if (bookingIds) {
    const matches = bookingIds.length
      ? await rows<{
          id: number;
          product_name: string;
          experience_start_at: Date;
          party_size_total: number;
        }>(
          `SELECT id,product_name,experience_start_at,party_size_total FROM bookings WHERE id IN(:ids) AND NOT EXISTS(SELECT 1 FROM booking_merges m WHERE m.source_booking_id=bookings.id) ORDER BY experience_start_at NULLS LAST,id`,
          { ids: bookingIds },
        )
      : [];
    bookingId = matches[0]?.id;
    summary = matches
      .map(
        (b) =>
          `${b.product_name} · ${new Date(b.experience_start_at).toLocaleString("en-GB", { timeZone: "Europe/Warsaw" })} · ${b.party_size_total} guests`,
      )
      .join("\n");
  }
  const template = EmailTemplate.build({
    ...draft,
    name: "Message draft",
  } as never);
  return renderBookingEmailTemplate(
    template,
    bookingId ? await draftBooking(bookingId) : null,
    sample,
    summary ? { bookings_summary: summary } : {},
  );
}
