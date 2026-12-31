import axios from "../utils/axiosInstance";
import type { Channel } from "./messageCenter";
export type Field = {
  key: string;
  label: string;
  kind: "number" | "text" | "date" | "datetime" | "boolean" | "list";
};
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | { field: string; operator: string; value?: unknown; valueField?: string };
export type RuleDefinition = {
  includeCancelled?: boolean;
  channel: Channel;
  account: "primary" | "backup";
  templateId: string;
  includeBookingQr?: boolean;
  bookingConsent?: { confirmed: true; source: string };
  taskPlannerRuleId?: string;
  conditions: Condition;
  timing: {
    field: string;
    offsetMinutes: number;
    late: "skip" | "send_if_upcoming" | "send";
    maxLateMinutes: number | null;
    calendar?: { daysAfter: number; time: string; timeZone: string };
  };
};
export type Rule = {
  id: string;
  name: string;
  enabled: boolean;
  version: number;
  definition: RuleDefinition;
  eligible_from: string;
  last_error: string | null;
  matches: number;
  sent: number;
  issues: number;
};
export type EmailTemplate = {
  id: number;
  name: string;
  description: string | null;
  templateType: "plain_text" | "react_email";
  subjectTemplate: string;
  bodyTemplate: string;
  isActive: boolean;
};
export type EmailDraft = { templateId?: number; templateType: "plain_text" | "react_email"; subjectTemplate: string; bodyTemplate: string; bookingId?: number };
export type RenderedPreview = Rendered & { previewHash: string; sample: boolean };
export type TemplateBooking = { id: number; reference: string; guestName: string; productName: string; experienceAt: string | null };
export type Rendered = {
  subject: string;
  textBody: string;
  htmlBody: string | null;
  bookingQrAttachment?: { contentId: string; contentBase64: string };
};
export type RulePreview = {
  bookingId: number;
  reference: string;
  conditions: { matches: boolean; trace: unknown };
  timing: { dueAt: string | null; ready: boolean; reason: string | null };
  address: string | null;
  error: string | null;
  preview:
    | Rendered
    | {
        body: string;
        header?: { text: string | null } | null;
        footer?: string | null;
      }
    | null;
};
export type Delivery = {
  id: string;
  booking_id: string;
  experience_date: string | null;
  experience_start_at: string | null;
  reference: string;
  status: string;
  reason: string | null;
  due_at: string | null;
  delivery_status: string | null;
  last_error: string | null;
  conversation_id: string | null;
  replied_at: string | null;
  campaign_id: string | null;
};
const base = "/message-center";
export const automationApi = {
  emailVariables: async () => (await axios.get<{fields:Field[]}>(`${base}/templates/email/variables`)).data.fields,
  templateBookings: async (q:string) => (await axios.get<TemplateBooking[]>(`${base}/templates/email/bookings`,{params:{q}})).data,
  previewDraft: async (draft:EmailDraft) => (await axios.post<RenderedPreview>(`${base}/templates/email/draft-preview`,{draft})).data,

  fields: async () =>
    (
      await axios.get<{
        fields: Field[];
        operators: Record<Field["kind"], string[]>;
        feedbackTasks?: Array<{value:string;label:string}>;
      }>(`${base}/automations/fields`)
    ).data,
  list: async (offset = 0) =>
    (
      await axios.get<{ rows: Rule[]; hasMore: boolean }>(
        `${base}/automations`,
        { params: { offset } },
      )
    ).data,
  save: async (
    rule: {
      name: string;
      enabled: boolean;
      definition: RuleDefinition;
      eligibleFrom: string;
      version?: number;
    },
    id?: string,
  ) =>
    (
      await (id
        ? axios.patch<Rule>(`${base}/automations/${id}`, rule)
        : axios.post<Rule>(`${base}/automations`, rule))
    ).data,
  preview: async (
    definition: RuleDefinition,
    bookingId: number,
    eligibleFrom?: string,
  ) =>
    (
      await axios.post<RulePreview>(`${base}/automations/preview`, {
        definition,
        bookingId,
        eligibleFrom,
      })
    ).data,
  history: async (id: string, offset = 0) =>
    (
      await axios.get<{ rows: Delivery[]; hasMore: boolean }>(
        `${base}/automations/${id}/history`,
        { params: { offset } },
      )
    ).data,
  templates: async () =>
    (await axios.get<{ templates: EmailTemplate[] }>(`${base}/templates/email`))
      .data.templates,
  saveTemplate: async (value: Omit<EmailTemplate, "id">, id?: number) =>
    (
      await (id
        ? axios.patch<EmailTemplate>(`${base}/templates/email/${id}`, value)
        : axios.post<EmailTemplate>(`${base}/templates/email`, value))
    ).data,
  previewTemplate: async (
    template: Omit<EmailTemplate, "id">,
    bookingId?: number,
    templateId?: number,
  ) =>
    (
      await axios.post<RenderedPreview>(`${base}/templates/email/preview`, {
        template: {...template, templateId},
        bookingId,
      })
    ).data,
};
