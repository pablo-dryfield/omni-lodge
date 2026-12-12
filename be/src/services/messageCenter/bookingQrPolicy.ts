import HttpError from "../../errors/HttpError.js";
export type BookingQrRules = {
  default: "id" | "platform_booking_id";
  platforms: Record<string, "id" | "platform_booking_id">;
  fallbackToId: boolean;
};
export const DEFAULT_BOOKING_QR_RULES: BookingQrRules = {
  default: "id",
  platforms: {
    viator: "platform_booking_id",
    getyourguide: "platform_booking_id",
    airbnb: "platform_booking_id",
    civitatis: "platform_booking_id",
    xperiencepoland: "platform_booking_id",
    freetour: "platform_booking_id",
  },
  fallbackToId: true,
};
export function parseBookingQrRules(v: unknown): BookingQrRules {
  let raw = v;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      throw new HttpError(400, "Booking QR rules must be valid JSON.");
    }
  }
  if (raw === undefined || raw === null) return DEFAULT_BOOKING_QR_RULES;
  const c = raw as Record<string, unknown>;
  if (
    !c ||
    typeof c !== "object" ||
    Array.isArray(c) ||
    !["id", "platform_booking_id"].includes(String(c.default)) ||
    typeof c.fallbackToId !== "boolean" ||
    !c.platforms ||
    typeof c.platforms !== "object" ||
    Array.isArray(c.platforms)
  )
    throw new HttpError(
      400,
      "Configure a default QR field, platform mappings and fallbackToId.",
    );
  const platforms: BookingQrRules["platforms"] = {};
  for (const [k, x] of Object.entries(c.platforms)) {
    if (
      !/^[a-z0-9_]{1,64}$/.test(k) ||
      !["id", "platform_booking_id"].includes(String(x))
    )
      throw new HttpError(
        400,
        "QR mappings use platform keys and id or platform_booking_id.",
      );
    platforms[k] = x as "id" | "platform_booking_id";
  }
  return {
    default: c.default as BookingQrRules["default"],
    platforms,
    fallbackToId: c.fallbackToId,
  };
}
export function bookingQrValue(
  booking: { id?: unknown; platform?: unknown; platformBookingId?: unknown },
  rules: BookingQrRules,
) {
  const platform = String(booking.platform ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_]/g, "");
  const requested = rules.platforms[platform] ?? rules.default;
  let field = requested;
  let value = String(
    requested === "id" ? (booking.id ?? "") : (booking.platformBookingId ?? ""),
  ).trim();
  if (!value && requested === "platform_booking_id" && rules.fallbackToId) {
    field = "id";
    value = String(booking.id ?? "").trim();
  }
  if (
    !value ||
    value.length > 192 ||
    !/^[-a-zA-Z0-9._/]+$/.test(value) ||
    /[\s\u0000-\u001f]/.test(value) ||
    /^[a-z]+:\/\//i.test(value) ||
    (field === "id" && !/^[1-9]\d*$/.test(value))
  )
    throw new HttpError(
      409,
      "This booking does not have a usable QR identifier.",
    );
  return { value, field, platform, bookingId: Number(booking.id) };
}
