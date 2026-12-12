import HttpError from "../../errors/HttpError.js";

export type WhatsAppMessageType =
  | "text"
  | "image"
  | "audio"
  | "document"
  | "video"
  | "sticker"
  | "location"
  | "contacts"
  | "reaction"
  | "interactive";
export type WhatsAppMessageDraft = {
  type: WhatsAppMessageType;
  content: Record<string, unknown> | Record<string, unknown>[];
};
export const WHATSAPP_MESSAGE_TYPES: WhatsAppMessageType[] = [
  "text",
  "image",
  "audio",
  "document",
  "video",
  "sticker",
  "location",
  "contacts",
  "reaction",
  "interactive",
];
const fail = (s: string): never => {
  throw new HttpError(400, s);
};
export function whatsappRecord(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== "object" || Array.isArray(v))
    return fail("Choose valid WhatsApp message content.");
  return v as Record<string, unknown>;
}
function json(v: unknown, depth = 0): unknown {
  if (depth > 12) return fail("WhatsApp content is too deeply nested.");
  if (v === null || typeof v === "boolean") return v;
  if (typeof v === "number")
    return Number.isFinite(v) ? v : fail("Invalid WhatsApp number.");
  if (typeof v === "string")
    return v.includes("\0") ? fail("Invalid WhatsApp text.") : v;
  if (Array.isArray(v)) return v.map((x) => json(x, depth + 1));
  const o = whatsappRecord(v),
    out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(o)) {
    if (
      !/^[a-zA-Z0-9_]{1,64}$/.test(k) ||
      ["__proto__", "prototype", "constructor"].includes(k)
    )
      return fail("Invalid WhatsApp content field.");
    out[k] = json(x, depth + 1);
  }
  return out;
}
const text = (
  v: unknown,
  label: string,
  max: number,
  required = true,
): string => {
  if (
    typeof v !== "string" ||
    v.length > max ||
    /[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(v) ||
    (required && !v.trim())
  )
    return fail(`${label} is required or exceeds ${max} characters.`);
  return v;
};
export function whatsappPublicUrl(v: unknown): string {
  const s = text(v, "Public HTTPS URL", 4096);
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return fail("Use a public HTTPS URL.");
  }
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    u.protocol !== "https:" ||
    u.username ||
    u.password ||
    (u.port && u.port !== "443") ||
    h === "localhost" ||
    h.endsWith(".localhost") ||
    h.endsWith(".local") ||
    h.endsWith(".internal") ||
    h.includes(":") ||
    /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))(?:\.|$)/.test(h) ||
    /^\d+$/.test(h)
  )
    return fail(
      "Use a public HTTPS URL without credentials or a private network address.",
    );
  return s;
}
export function normalizeWhatsAppMedia(
  v: unknown,
  options: { caption?: boolean; filename?: boolean } = {},
) {
  const c = whatsappRecord(json(v));
  const out: Record<string, unknown> = {};
  const sources = ["id", "link", "assetId", "bookingQr"].filter(
    (k) => c[k] !== undefined && c[k] !== "",
  );
  if (sources.length !== 1)
    return fail("Choose one uploaded file, Meta media ID or public media URL.");
  if (sources[0] === "bookingQr") {
    if (c.bookingQr !== true) return fail("Choose a booking QR code.");
    out.bookingQr = true;
  } else if (sources[0] === "id") {
    if (typeof c.id !== "string" || !/^\d{1,64}$/.test(c.id))
      return fail("Use a valid Meta media ID.");
    out.id = c.id;
  } else if (sources[0] === "assetId") {
    if (
      typeof c.assetId !== "string" ||
      !/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(
        c.assetId,
      )
    )
      return fail("Choose an uploaded media asset.");
    out.assetId = c.assetId;
  } else out.link = typeof c.link === "string" && /^\{\{\s*[a-zA-Z0-9_]+\s*\}\}$/.test(c.link) ? c.link : whatsappPublicUrl(c.link);
  if (c.caption !== undefined) {
    if (!options.caption)
      return fail("This message type does not support a caption.");
    out.caption = text(c.caption, "Caption", 1024, false);
  }
  if (c.filename !== undefined) {
    if (!options.filename)
      return fail("A filename is only supported for documents.");
    out.filename = text(c.filename, "Filename", 240);
    if (/[\\/\r\n]/.test(String(out.filename)))
      return fail("Use a filename without a path.");
  }
  return out;
}
export function normalizeWhatsAppLocation(v: unknown) {
  const c = whatsappRecord(v),
    latitude = Number(c.latitude),
    longitude = Number(c.longitude);
  if (
    !["number", "string"].includes(typeof c.latitude) ||
    !["number", "string"].includes(typeof c.longitude) ||
    c.latitude === null ||
    c.latitude === "" ||
    c.latitude === undefined ||
    c.longitude === null ||
    c.longitude === "" ||
    c.longitude === undefined ||
    !Number.isFinite(latitude) ||
    Math.abs(latitude) > 90 ||
    !Number.isFinite(longitude) ||
    Math.abs(longitude) > 180
  )
    return fail("Enter valid latitude and longitude coordinates.");
  return {
    latitude,
    longitude,
    ...(c.name ? { name: text(c.name, "Place name", 1000) } : {}),
    ...(c.address ? { address: text(c.address, "Address", 1000) } : {}),
  };
}
export function normalizeWhatsAppMessage(value: unknown): WhatsAppMessageDraft {
  const v = whatsappRecord(value),
    type = v.type as WhatsAppMessageType;
  if (!WHATSAPP_MESSAGE_TYPES.includes(type))
    return fail("Choose a supported WhatsApp message type.");
  if (Object.keys(v).some((k) => !["type", "content"].includes(k)))
    return fail(
      "Recipient, account and reply context are controlled by Message Center.",
    );
  if (Buffer.byteLength(JSON.stringify(value), "utf8") > 100000)
    return fail("WhatsApp message content is too large.");
  let content = json(v.content) as WhatsAppMessageDraft["content"];
  if (type === "contacts") {
    if (!Array.isArray(content) || content.length < 1 || content.length > 25)
      return fail("Add between 1 and 25 contacts.");
    for (const entry of content) {
      whatsappRecord(entry);
      const n = whatsappRecord(entry.name);
      text(n.formatted_name, "Contact name", 256);
      if (!n.first_name && !n.last_name)
        return fail("Add a first or last name for each contact.");
      for (const key of ["phones", "emails", "addresses", "urls"]) {
        if (entry[key] !== undefined) {
          const list = entry[key];
          if (!Array.isArray(list) || list.length > 20)
            return fail("Contact fields must be arrays of up to 20 entries.");
          for (const item of list) {
            const fields = whatsappRecord(item);
            for (const v of Object.values(fields))
              text(v, "Contact value", 1000, false);
          }
        }
      }
      for (const key of [
        "first_name",
        "last_name",
        "middle_name",
        "prefix",
        "suffix",
      ])
        if (n[key] !== undefined) text(n[key], "Contact name", 256, false);
    }
  } else {
    const c = whatsappRecord(content);
    if (type === "text")
      content = {
        body: text(c.body, "Message", 4096),
        preview_url: c.preview_url === true,
      };
    else if (
      ["image", "video", "audio", "document", "sticker"].includes(type)
    ) {
      content = normalizeWhatsAppMedia(c, {
        caption: ["image", "video", "document"].includes(type),
        filename: type === "document",
      });
      if ((content as Record<string, unknown>).bookingQr && type !== "image")
        return fail("Booking QR codes use the image format.");
    } else if (type === "location") content = normalizeWhatsAppLocation(c);
    else if (type === "reaction")
      content = {
        message_id: text(c.message_id, "Message to react to", 256),
        emoji: text(c.emoji, "Reaction", 32, false),
      };
    else if (type === "interactive") {
      const known = [
        "button",
        "list",
        "cta_url",
        "location_request_message",
        "flow",
        "product",
        "product_list",
        "catalog_message",
        "address_message",
        "voice_call",
      ];
      if (!known.includes(String(c.type)))
        return fail("Choose a supported interactive message type.");
      const action = whatsappRecord(c.action);
      if (c.body) text(whatsappRecord(c.body).text, "Message body", 1024);
      if (c.footer) text(whatsappRecord(c.footer).text, "Footer", 60, false);
      if (c.header) {
        const h = whatsappRecord(c.header),
          kind = String(h.type);
        if (kind === "text") text(h.text, "Header", 60);
        else if (["image", "video", "document"].includes(kind))
          h[kind] = normalizeWhatsAppMedia(h[kind], {
            filename: kind === "document",
          });
        else return fail("Choose a text, image, video or document header.");
      }
      if (c.type === "button") {
        const buttons = action.buttons;
        if (!Array.isArray(buttons) || buttons.length < 1 || buttons.length > 3)
          return fail("Add between 1 and 3 reply buttons.");
        const ids = new Set<string>();
        for (const b of buttons) {
          const reply = whatsappRecord(whatsappRecord(b).reply);
          const id = text(reply.id, "Reply ID", 256);
          text(reply.title, "Reply title", 20);
          if (ids.has(id)) return fail("Reply button IDs must be unique.");
          ids.add(id);
        }
      }
      if (c.type === "list") {
        text(action.button, "List button", 20);
        const sections = action.sections;
        if (
          !Array.isArray(sections) ||
          !sections.length ||
          sections.length > 10
        )
          return fail("Add between 1 and 10 list sections.");
        const ids = new Set<string>();
        for (const section of sections) {
          const rows = whatsappRecord(section).rows;
          if (!Array.isArray(rows) || !rows.length)
            return fail("Add list rows.");
          for (const row of rows) {
            const r = whatsappRecord(row),
              id = text(r.id, "List row ID", 200);
            text(r.title, "List row title", 24);
            if (r.description) text(r.description, "List row description", 72);
            if (ids.has(id)) return fail("List row IDs must be unique.");
            ids.add(id);
          }
        }
        if (ids.size > 10) return fail("A list can contain up to 10 rows.");
      }
      if (c.type === "cta_url") {
        if (action.name !== "cta_url")
          return fail("Choose the CTA URL action.");
        const p = whatsappRecord(action.parameters);
        text(p.display_text, "Link button", 20);
        whatsappPublicUrl(p.url);
      }
      if (["product", "product_list"].includes(String(c.type))) {
        text(action.catalog_id, "Catalog ID", 64);
        if (c.type === "product")
          text(action.product_retailer_id, "Product retailer ID", 256);
        else {
          if (
            !Array.isArray(action.sections) ||
            !action.sections.length ||
            action.sections.length > 10
          )
            return fail("Add between 1 and 10 product sections.");
          let total = 0;
          for (const section of action.sections) {
            const part = whatsappRecord(section);
            if (part.title) text(part.title, "Product section title", 24);
            if (
              !Array.isArray(part.product_items) ||
              !part.product_items.length
            )
              return fail("Add products to each section.");
            for (const item of part.product_items) {
              text(
                whatsappRecord(item).product_retailer_id,
                "Product retailer ID",
                256,
              );
              total++;
            }
          }
          if (total > 30)
            return fail("A product list can contain up to 30 products.");
        }
      }
      if (c.type === "catalog_message" && action.name !== "catalog_message")
        return fail("Choose the catalog action.");
      if (
        c.type === "location_request_message" &&
        action.name !== "send_location"
      )
        return fail("Choose the location-request action.");
      if (c.type === "flow") {
        if (action.name !== "flow") return fail("Choose the Flow action.");
        const p = whatsappRecord(action.parameters);
        text(p.flow_id, "Flow ID", 128);
        text(p.flow_cta, "Flow button", 20);
      }
    }
  }
  return { type, content };
}
export function whatsappMessageSummary(message: WhatsAppMessageDraft): string {
  if (message.type === "contacts")
    return (message.content as Record<string, unknown>[])
      .map((c) => String(whatsappRecord(c.name).formatted_name))
      .join(", ");
  const c = whatsappRecord(message.content);
  if (message.type === "text") return String(c.body);
  if (message.type === "location")
    return [c.name, c.address, `${c.latitude}, ${c.longitude}`]
      .filter(Boolean)
      .join(" · ");
  if (message.type === "reaction")
    return c.emoji ? `Reaction ${c.emoji}` : "Reaction removed";
  if (message.type === "interactive")
    return String(
      (c.body as Record<string, unknown> | undefined)?.text ?? `[${c.type}]`,
    );
  return String(c.caption ?? c.filename ?? `[${message.type}]`);
}

export const normalizeWhatsAppJson = (value: unknown) => json(value);
