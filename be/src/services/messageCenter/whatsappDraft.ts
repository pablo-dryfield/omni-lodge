import HttpError from "../../errors/HttpError.js";
import {
  listWhatsAppTemplateVariables,
  resolveWhatsAppTemplateVariables,
} from "../whatsappTemplateVariableService.js";
import {
  normalizeWhatsAppMessage,
  normalizeWhatsAppMedia,
  normalizeWhatsAppLocation,
  normalizeWhatsAppJson,
  whatsappRecord,
  whatsappMessageSummary,
  type WhatsAppMessageDraft,
} from "./whatsappMessagePolicy.js";
import {
  resolveWhatsAppMediaId,
  bookingQrAsset,
  bookingQrPreview,
  type MediaConnection,
} from "./whatsappMedia.js";
export type WhatsAppTemplateDelivery = {
  sampleAssetId?: string;
  header?: {
    type: string;
    media?: Record<string, unknown>;
    location?: Record<string, unknown>;
  };
  components?: Record<string, unknown>[];
};
export function normalizeTemplateDelivery(
  raw: unknown,
): WhatsAppTemplateDelivery {
  if (raw === null || raw === undefined) return {};
  const c = whatsappRecord(normalizeWhatsAppJson(raw));
  if (Buffer.byteLength(JSON.stringify(c), "utf8") > 100000)
    throw new HttpError(400, "Template delivery settings are too large.");
  const out: WhatsAppTemplateDelivery = {};
  if (c.sampleAssetId) {
    normalizeWhatsAppMedia({ assetId: c.sampleAssetId });
    out.sampleAssetId = String(c.sampleAssetId);
  }
  if (c.header) {
    const h = whatsappRecord(c.header),
      type = String(h.type).toLowerCase();
    if (type === "location")
      out.header = { type, location: normalizeWhatsAppLocation(h.location) };
    else if (["image", "video", "document"].includes(type))
      out.header = {
        type,
        media: normalizeWhatsAppMedia(h.media, {
          filename: type === "document",
        }),
      };
    else
      throw new HttpError(
        400,
        "Choose an image, video, document or location header.",
      );
  }
  if (c.components !== undefined) {
    if (!Array.isArray(c.components) || c.components.length > 50)
      throw new HttpError(
        400,
        "Template parameters must be a component array.",
      );
    out.components = c.components.map((v) => {
      const x = whatsappRecord(v);
      if (
        typeof x.type !== "string" ||
        !/^[a-z_]{1,64}$/i.test(x.type) ||
        Object.keys(x).some(
          (k) =>
            ![
              "type",
              "sub_type",
              "index",
              "parameters",
              "cards",
              "limited_time_offer",
            ].includes(k),
        )
      )
        throw new HttpError(
          400,
          "Use Meta send-time components, without recipient or account fields.",
        );
      const validate = (node: unknown): void => {
        if (Array.isArray(node)) {
          node.forEach(validate);
          return;
        }
        const o = whatsappRecordOrNull(node);
        if (!o) return;
        for (const [k, v] of Object.entries(o)) {
          if (["image", "video", "document"].includes(k))
            o[k] = normalizeWhatsAppMedia(v, { filename: k === "document" });
          else if (k === "location") o[k] = normalizeWhatsAppLocation(v);
          else validate(v);
        }
      };
      validate(x);
      return x;
    });
  }
  return out;
}
export async function interpolateWhatsAppData<T>(
  raw: T,
  bookingId?: number,
  sample = false,
): Promise<T> {
  const source = JSON.stringify(raw),
    tokens = [...source.matchAll(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g)].map(
      (m) => m[1],
    );
  if (!tokens.length) return raw;
  const known = new Set(listWhatsAppTemplateVariables().map((v) => v.key));
  for (const key of tokens)
    if (!known.has(key))
      throw new HttpError(400, `Unknown WhatsApp variable: ${key}.`);
  const values = sample
    ? new Map(
        listWhatsAppTemplateVariables().map((v) => [v.key, v.sampleValue]),
      )
    : bookingId
      ? new Map(
          (await resolveWhatsAppTemplateVariables(bookingId,tokens.includes('experience_staff_first_names'))).map((v) => [
            v.key,
            v.value,
          ]),
        )
      : new Map<string, string | null>();
  const walk = (v: unknown): unknown =>
    typeof v === "string"
      ? v.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, key: string) => {
          const value = values.get(key);
          if (value === null || value === undefined || value === "")
            throw new HttpError(
              409,
              `Missing WhatsApp variable: ${key}. Choose a booking or configure its missing data.`,
            );
          return value;
        })
      : Array.isArray(v)
        ? v.map(walk)
        : v && typeof v === "object"
          ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]))
          : v;
  return walk(raw) as T;
}
export async function renderWhatsAppDraft(
  raw: unknown,
  bookingId?: number,
  sample = false,
) {
  const draft = normalizeWhatsAppMessage(raw);
  const rendered = normalizeWhatsAppMessage(
    await interpolateWhatsAppData(draft, bookingId, sample),
  );
  let qr: Awaited<ReturnType<typeof bookingQrPreview>> | undefined;
  if (whatsappRecordOrNull(rendered.content)?.bookingQr) {
    if (!bookingId)
      throw new HttpError(409, "Choose a real booking to preview its QR code.");
    qr = await bookingQrPreview(bookingId);
  }
  return {
    message: rendered,
    text: whatsappMessageSummary(rendered),
    sample,
    ...(qr ? { qr: { ...qr.qr, dataUrl: qr.dataUrl } } : {}),
  };
}
const whatsappRecordOrNull = (v: unknown) =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null;
export async function materializeWhatsAppData<T>(
  raw: T,
  connection: MediaConnection,
  bookingId: number | undefined,
  actorId: number,
): Promise<T> {
  const walk = async (v: unknown, kind?: string): Promise<unknown> => {
    if (Array.isArray(v)) return Promise.all(v.map((x) => walk(x)));
    const c = whatsappRecordOrNull(v);
    if (!c) return v;
    if (c.assetId || c.bookingQr) {
      const id = c.bookingQr
        ? bookingId
          ? await bookingQrAsset(bookingId, actorId)
          : null
        : String(c.assetId);
      if (!id)
        throw new HttpError(409, "A booking is required for its QR code.");
      const { assetId: _asset, bookingQr: _qr, ...rest } = c;
      return {
        ...rest,
        id: await resolveWhatsAppMediaId(id, connection, kind),
      };
    }
    return Object.fromEntries(
      await Promise.all(
        Object.entries(c).map(async ([k, x]) => [
          k,
          await walk(
            x,
            ["image", "video", "audio", "document", "sticker"].includes(k)
              ? k
              : undefined,
          ),
        ]),
      ),
    );
  };
  const root = whatsappRecordOrNull(raw);
  if (
    root &&
    typeof root.type === "string" &&
    root.content &&
    ["image", "video", "audio", "document", "sticker"].includes(root.type)
  )
    return { ...root, content: await walk(root.content, root.type) } as T;
  return (await walk(raw)) as T;
}
export async function buildTemplateDeliveryComponents(
  config: WhatsAppTemplateDelivery,
  connection: MediaConnection,
  bookingId: number | undefined,
  actorId: number,
) {
  const resolved = normalizeTemplateDelivery(
    await interpolateWhatsAppData(config, bookingId),
  );
  const components = [...(resolved.components ?? [])];
  if (resolved.header) {
    const h = resolved.header;
    components.push({
      type: "header",
      parameters: [
        {
          type: h.type,
          [h.type]: h.type === "location" ? h.location : h.media,
        },
      ],
    });
  }
  return materializeWhatsAppData(components, connection, bookingId, actorId);
}
export function mergeTemplateComponents(
  base: object[],
  overrides: Record<string, unknown>[],
) {
  const key = (c: Record<string, unknown>) =>
    [c.type, c.sub_type ?? "", c.index ?? ""].join(":").toLowerCase();
  const out = new Map(base.map((c) => [key(c as Record<string, unknown>), c]));
  for (const c of overrides) out.set(key(c), c);
  return [...out.values()];
}
