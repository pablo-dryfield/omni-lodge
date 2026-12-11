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
  bookingIds: number[];
  lastMessageAt: string;
  lastInboundAt: string | null;
  lastOutboundAt: string | null;
  optedInAt: string | null;
  optedOutAt: string | null;
  unread: boolean;
};
export type Message = {
  id: string;
  providerId: string;
  direction: "inbound" | "outbound";
  at: string;
  status: string | null;
  contextId: string | null;
  text: string;
  html?: string;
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
    components: Record<string, unknown>[];
  }[];
};
export const messageApi = {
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
      await axios.post<{ rows: Conversation[]; nextCursor: string | null }>(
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
        },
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
