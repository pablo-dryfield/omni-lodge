import HttpError from "../../errors/HttpError.js";
export const WEEKDAYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const;
export type WhatsAppGroups = {
  groups: Array<{ id: string; name: string; url: string }>;
  weekdays: Record<string, string>;
  products: Record<string, Record<string, string>>;
};
export const EMPTY_WHATSAPP_GROUPS: WhatsAppGroups = {
  groups: [],
  weekdays: {},
  products: {},
};
const bad = (s: string): never => {
  throw new HttpError(400, s);
};
const object = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : bad("Use a WhatsApp group configuration object.");
export function parseWhatsAppGroups(input: unknown): WhatsAppGroups {
  let raw: unknown = input;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return bad("WhatsApp groups must be valid JSON.");
    }
  }
  if (raw === null || raw === undefined) return { ...EMPTY_WHATSAPP_GROUPS };
  const value = object(raw);
  if (!Array.isArray(value.groups) || value.groups.length > 100)
    return bad("Configure up to 100 WhatsApp groups.");
  const ids = new Set<string>();
  const groups = value.groups.map((x) => {
    const g = object(x);
    if (
      typeof g.id !== "string" ||
      !/^[a-zA-Z0-9_-]{1,64}$/.test(g.id) ||
      ids.has(g.id)
    )
      return bad("WhatsApp group IDs must be unique.");
    ids.add(g.id);
    if (typeof g.name !== "string" || !g.name.trim() || g.name.length > 160)
      return bad("Each WhatsApp group needs a name.");
    let url: URL;
    try {
      url = new URL(String(g.url));
    } catch {
      return bad("Use a WhatsApp group invite URL.");
    }
    if (
      url.protocol !== "https:" ||
      url.hostname !== "chat.whatsapp.com" ||
      url.username ||
      url.password ||
      url.port ||
      !/^\/[A-Za-z0-9_-]{10,128}\/?$/.test(url.pathname)
    )
      return bad("Use an HTTPS chat.whatsapp.com group invite URL.");
    return {
      id: g.id,
      name: g.name.trim(),
      url: `https://chat.whatsapp.com/${url.pathname.split("/")[1]}`,
    };
  });
  const mapping = (raw: unknown) => {
    const v = object(raw ?? {}),
      out: Record<string, string> = {};
    for (const [k, x] of Object.entries(v)) {
      if (
        !(WEEKDAYS as readonly string[]).includes(k) ||
        typeof x !== "string" ||
        !ids.has(x)
      )
        return bad("Map each weekday to a configured WhatsApp group ID.");
      out[k] = x;
    }
    return out;
  };
  const weekdays = mapping(value.weekdays),
    products: Record<string, Record<string, string>> = {};
  for (const [k, v] of Object.entries(object(value.products ?? {}))) {
    if (!/^[1-9]\d*$/.test(k))
      return bad("Product group overrides need positive product IDs.");
    products[k] = mapping(v);
  }
  return { groups, weekdays, products };
}
export function bookingWhatsAppGroup(
  config: WhatsAppGroups,
  booking: {
    productId?: unknown;
    experienceDate?: unknown;
    experienceStartAt?: unknown;
  },
) {
  const raw =
    booking.experienceDate instanceof Date
      ? booking.experienceDate.toISOString().slice(0, 10)
      : String(booking.experienceDate ?? "");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T12:00:00Z`)
    : booking.experienceStartAt
      ? new Date(String(booking.experienceStartAt))
      : null;
  if (!date || !Number.isFinite(date.getTime())) return null;
  const day = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Europe/Warsaw",
    weekday: "long",
  })
    .format(date)
    .toLowerCase();
  const id =
    config.products[String(booking.productId)]?.[day] ?? config.weekdays[day];
  const group = config.groups.find((g) => g.id === id);
  return group
    ? { ...group, code: group.url.split("/").at(-1)!, weekday: day }
    : null;
}
