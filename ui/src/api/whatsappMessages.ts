import axios from "../utils/axiosInstance";
export type WhatsAppDraft = {
  type:
    | "text"
    | "image"
    | "video"
    | "audio"
    | "document"
    | "sticker"
    | "location"
    | "contacts"
    | "reaction"
    | "interactive";
  content: Record<string, unknown> | Record<string, unknown>[];
};
export type WhatsAppPreview = {
  message: WhatsAppDraft;
  text: string;
  sample: boolean;
  qr?: { value: string; field: string; bookingId: number; dataUrl: string };
};
export type TemplateDelivery = {
  sampleAssetId?: string;
  header?: {
    type: string;
    media?: Record<string, unknown>;
    location?: Record<string, unknown>;
  };
  components?: Record<string, unknown>[];
};
export const whatsappApi = {
  upload: async (file: File) => {
    const data = new FormData();
    data.append("file", file);
    return (
      await axios.post<{
        id: string;
        filename: string;
        mimeType: string;
        kind: string;
        url: string;
      }>("/message-center/whatsapp/media", data, {
        headers: { "Content-Type": "multipart/form-data" },
      })
    ).data;
  },
  preview: async (message: WhatsAppDraft, bookingId?: number) =>
    (
      await axios.post<WhatsAppPreview>("/message-center/whatsapp/preview", {
        message,
        bookingId,
      })
    ).data,
  markRead: async (conversation: string, provider: string) =>
    axios.post(
      `/message-center/conversations/${conversation}/messages/${encodeURIComponent(provider)}/read`,
    ),
  usage: async (start: string, end: string, refresh = false) =>
    (
      await axios.get("/message-center/whatsapp/usage", {
        params: { start, end, refresh: refresh ? "1" : undefined },
      })
    ).data,
};
export function safeWhatsAppMediaUrl(raw: unknown): string | undefined {
  if (typeof raw !== "string") return undefined;
  if (
    /^\/api\/message-center\/whatsapp\/(?:media\/[a-f0-9-]{36}|meta-media\/\d{1,64})$/i.test(
      raw,
    ) ||
    /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(raw)
  )
    return raw;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" && !u.username && !u.password
      ? u.href
      : undefined;
  } catch {
    return undefined;
  }
}
export const mediaPreviewUrl = (media: Record<string, unknown>) =>
  media.assetId
    ? safeWhatsAppMediaUrl(
        `/api/message-center/whatsapp/media/${media.assetId}`,
      )
    : media.link
      ? safeWhatsAppMediaUrl(media.link)
      : media.id
        ? safeWhatsAppMediaUrl(
            `/api/message-center/whatsapp/meta-media/${media.id}`,
          )
        : undefined;
