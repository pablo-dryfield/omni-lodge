import type {WhatsAppTemplateCategory,WhatsAppTemplateParameterFormat,WhatsAppTemplateBookingBindings} from './whatsappTemplates';
import type {TemplateDelivery,WhatsAppDraft} from './whatsappMessages';
import axios from "../utils/axiosInstance";
export type Channel = "email" | "whatsapp";
export type Criteria = {
  startDate?: string;
  endDate?: string;
  productIds?: number[];
  productTypeIds?: number[];
  startTimes?: string[];
  bookingIds?: number[];
  addonIds?: number[];
  addonMatch?: "any" | "all";
  platforms?: string[];
  statuses?: string[];
  paymentStatuses?: string[];
  search?: string;
};
export type Conversation = {
  id: string;
  channel: Channel;
  account: string;
  address: string | null;
  name: string | null;
  subject: string | null;
  providerThreadId?: string;
  processingAvailable?: boolean;
  imports?: {
    id: string;
    messageId: string;
    threadId: string;
    ingestionStatus: string;
    failureReason: string | null;
  }[];
  bookingIds: number[];
  lastMessageAt: string;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  optedInAt: string | null;
  optedOutAt: string | null;
  unread: boolean;
};
export type Processing = {
  id: number;
  messageId: string;
  threadId?: string | null;
  ingestionStatus: string;
  failureReason: string | null;
  events: { bookingId: number; [key: string]: unknown }[];
  [key: string]: unknown;
};
export type ImportRow = {
  id: string;
  messageId: string;
  threadId: string | null;
  subject: string | null;
  fromAddress: string | null;
  at: string;
  ingestionStatus: string;
  failureReason: string | null;
};
export type LinkedBooking = {
  id: number;
  reference: string;
  product: string | null;
  date: string | null;
  status: string;
  customer: string;
};
export type Message = {
  id: string;
  providerId: string;
  direction: "inbound" | "outbound";
  at: string;
  status: string | null;
  error?: string | null;
  contextId: string | null;
  text: string;
  whatsappTemplate?:{name?:string;language?:string;components?:Record<string,unknown>[];preview?:import('./whatsappTemplates').WhatsAppTemplatePreview};
  whatsapp?:WhatsAppDraft;
  html?: string;
  headers?: Record<string, string>;
  processing?: Processing | null;
  subject?: string;
  from?: string;
  to?: string;
  cc?: string;
  attachments?: {
    id: string;
    filename: string;
    contentType: string;
    size: number;
  }[];
  revoked?: boolean;
};
export type Detail = Conversation & {
  messages: Message[];
  hasMore: boolean;
  gmailUrl?: string | null;
  warnings?: string[];
};
export type Recipient = {
  key: string;
  address: string;
  name: string;
  bookingIds: number[];
  productNames: string[];
  guestCount: number;
};
export type Audience = {
  bookingCount: number;
  contactCount: number;
  missingContact: number;
  audienceHash: string;
  recipients: Recipient[];
};
export type Group = {
  id: string;
  name: string;
  channel: Channel;
  criteria: Criteria;
};
export type Campaign = {
  id: string;
  name: string;
  channel: Channel;
  account: string;
  kind: string;
  status: string;
  created_at: string;
  recipients: number;
  sent: number;
  read: number;
  replied: number;
  errors: number;
};
export type CampaignDetail = {
  id: string;
  name: string;
  status: string;
  channel: Channel;
  account: string;
  payload: { text: string; subject: string };
  recipients: {
    id: string;
    name: string;
    address: string;
    bookingIds: number[];
    status: string;
    sentAt: string | null;
    repliedAt: string | null;
    replyMatch: string | null;
    error: string | null;
    conversationId: string | null;
  }[];
};
export type Options = {
  products: { id: number; name: string; productTypeId: number }[];
  productTypes: { id: number; name: string }[];
  addons: { id: number; name: string }[];
  platforms: string[];
  mailboxes: string[];
  whatsapp: {
    configured: boolean;
    accountDisconnected: boolean;
    status: string;
    lastWebhookAt: string | null;
    lastErrorCode: string | null;
  };
};
export type Templates = {
  simple: { name: string; language: string; category: string; body?: string }[];
  managed: {
    metaTemplateId: string;
    name: string;
    language: string;
    status: string;
    bookingSendSupported: boolean;
    category?:WhatsAppTemplateCategory;parameterFormat?:WhatsAppTemplateParameterFormat;messageSendTtlSeconds?:number|null;bookingBindings?:WhatsAppTemplateBookingBindings;deliveryConfig?:TemplateDelivery;
    components: Record<string, unknown>[];
  }[];
};
export type BookingInbox = { rows:Conversation[]; imports:ImportRow[]; hasMore:boolean; warnings:string[];
  contact:{email:string|null;phone:string|null}; mailboxes:string[] };
export type BookingDelivery = { id:string; name:string; status:string; error:string|null; at:string; dueAt:string|null;
  address:string|null; providerId:string|null; conversationId:string|null;
  draft:{text:string;subject?:string;templateName?:string;templateLanguage?:string;whatsapp?:WhatsAppDraft}|null };
export const messageApi = {
  bookingContact:async(id:number,signal?:AbortSignal)=>(await axios.get<{contact:BookingInbox['contact'];mailboxes:string[]}>(`/message-center/booking-contact/${id}`,{timeout:20000,signal})).data,
  taskContext:async(id:number)=>(await axios.get<{bookingId:number|null;conversationId:string|null}>(`/message-center/task-context/${id}`,{timeout:20000})).data,
  bookingDeliveries:async(id:number,channel:Channel,offset=0)=>(await axios.get<{rows:BookingDelivery[];hasMore:boolean}>(`/message-center/booking-deliveries/${id}`,{params:{channel,offset},timeout:20000})).data,
  refreshBookingEmail:async(id:number,account:string,cursor?:string)=>(await axios.post<{nextCursor:string|null;warnings:string[]}>(`/message-center/booking-conversations/${id}/refresh`,{account,cursor},{timeout:180000})).data,
  imports: async (
    account: string,
    q: string,
    cursor: string | undefined,
    status: string,
  ) =>
    (
      await axios.get<{
        rows: ImportRow[];
        hasMore: boolean;
        nextCursor?: string | null;
      }>("/message-center/email/imports", {
        params: { account, q, cursor, status },
      })
    ).data,
  importPreview: async (id: string) =>
    (
      await axios.get<{
        account: string;
        threadId: string | null;
        processing: Processing;
        message: Message;
      }>(`/message-center/email/imports/${id}`,{timeout:20000})
    ).data,
  openEmail: async (account: string, threadId: string) =>
    (
      await axios.post<{ id: string }>("/message-center/email/open", {
        account,
        threadId,
      })
    ).data,
  bookings: async (id: string, offset = 0) =>
    (
      await axios.get<{ rows: LinkedBooking[]; hasMore: boolean }>(
        `/message-center/conversations/${id}/bookings`,
        { params: { offset } },
      )
    ).data,
  bookingConversations: async (id: number, offset = 0, channel?: Channel, signal?:AbortSignal) =>
    (
      await axios.get<BookingInbox>(`/message-center/booking-conversations/${id}`, {
        params: { channel, offset }, timeout:20000, signal,
      })
    ).data,

  options: async () =>
    (await axios.get<Options>("/message-center/options")).data,
  list: async (params: Record<string, string | number>) =>
    (
      await axios.get<{ rows: Conversation[]; hasMore: boolean }>(
        "/message-center/conversations",
        { params },
      )
    ).data,
  inbox: async (account: string, query: string, cursor?: string) =>
    (
      await axios.post<{ rows: Conversation[]; nextCursor: string | null; warnings?: string[] }>(
        "/message-center/email/sync",
        { account, query, cursor },
      )
    ).data,
  detail: async (
    id: string,
    refresh = false,
    before?: { at: string; id: string },
  ) =>
    (
      await axios.get<Detail>(`/message-center/conversations/${id}`, {
        params: {
          refresh: refresh ? "1" : "0",
          before: before?.at,
          beforeId: before?.id,
        }, timeout:refresh ? 180000 : 20000,
      })
    ).data,
  read: async (id: string) =>
    axios.post(`/message-center/conversations/${id}/read`),
  contact: async (id: string, action: string) =>
    axios.patch(`/message-center/conversations/${id}/contact`, { action }),
  groups: async (channel: Channel) =>
    (
      await axios.get<Group[]>("/message-center/groups", {
        params: { channel },
      })
    ).data,
  saveGroup: async (
    channel: Channel,
    name: string,
    criteria: Criteria,
    id?: string,
  ) =>
    id
      ? axios.put(`/message-center/groups/${id}`, { name, criteria })
      : axios.post("/message-center/groups", { channel, name, criteria }),
  deleteGroup: async (id: string) =>
    axios.delete(`/message-center/groups/${id}`),
  preview: async (channel: Channel, criteria: Criteria) =>
    (
      await axios.post<Audience>("/message-center/audience/preview", {
        channel,
        criteria,
      })
    ).data,
  submit: async (value: Record<string, unknown>) =>
    (
      await axios.post<{ id: string; status: string }>(
        "/message-center/campaigns",
        value,
      )
    ).data,
  campaigns: async (channel: Channel, offset: number) =>
    (
      await axios.get<{ rows: Campaign[]; hasMore: boolean }>(
        "/message-center/campaigns",
        { params: { channel, offset } },
      )
    ).data,
  campaign: async (id: string) =>
    (await axios.get<CampaignDetail>(`/message-center/campaigns/${id}`)).data,
  action: async (id: string, action: string) =>
    axios.post(`/message-center/campaigns/${id}/action`, { action }),
  templates: async () =>
    (await axios.get<Templates>("/message-center/whatsapp/templates")).data,
  attachment: async (c: string, m: string, id: string, name: string) => {
    const r = await axios.get(
      `/message-center/conversations/${c}/attachments/${encodeURIComponent(m)}/${encodeURIComponent(id)}`,
      { responseType: "blob" },
    );
    const url = URL.createObjectURL(r.data);
    const a = document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },
};
export function messageError(error: unknown) {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (Array.isArray(data)) return String(data[0]?.message ?? "Request failed.");
  if (data && typeof data === "object" && "message" in data)
    return String(data.message);
  return error instanceof Error
    ? error.message
    : "Unable to complete this request.";
}
