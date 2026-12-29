import { createHash, createHmac } from "node:crypto";
import HttpError from "../../errors/HttpError.js";
import { encryptSecret, decryptSecret } from "../configEncryptionService.js";
import type { AudienceCriteria, MessageChannel, InboxChannel } from "./types.js";

export const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const requireUuid = (value: unknown): string => {
  if (typeof value !== "string" || !UUID.test(value))
    throw new HttpError(400, "Invalid Message Center identifier.");
  return value;
};
export const channelOf = (value: unknown): MessageChannel => {
  if (value !== "email" && value !== "whatsapp")
    throw new HttpError(400, "Choose Email or WhatsApp.");
  return value;
};
export const inboxChannelOf = (value: unknown): InboxChannel => {
  if (value === 'messenger' || value === 'instagram') return value;
  return channelOf(value);
};
export const textField = (
  value: unknown,
  limit: number,
  label: string,
  required = false,
): string => {
  if (value === undefined || value === null) value = "";
  if (typeof value !== "string" || value.length > limit || value.includes("\0"))
    throw new HttpError(400, `${label} is invalid or too long.`);
  if (required && !value.trim())
    throw new HttpError(400, `${label} is required.`);
  return value.trim();
};
export const normalizeAddress = (
  channel: InboxChannel,
  value: unknown,
): string | null => {
  const raw = String(value ?? "").trim();
  if (channel === 'messenger' || channel === 'instagram')
    return /^[1-9]\d{0,39}$/.test(raw) ? raw : null;
  if (channel === "email")
    return /^[^\s<>@,;\r\n]+@[^\s<>@,;\r\n]+\.[^\s<>@,;\r\n]+$/.test(raw) &&
      raw.length <= 254
      ? raw.toLowerCase()
      : null;
  const phone = raw.replace(/[\s().-]/g, "");
  return /^\+[1-9]\d{7,14}$/.test(phone) ? phone : null;
};
export const contactKey = (
  channel: InboxChannel,
  address: string,
): string => {
  const secret = process.env.CONFIG_ENCRYPTION_KEY;
  if (!secret)
    throw new HttpError(503, "Message Center encryption is not configured.");
  return createHmac("sha256", secret)
    .update(`${channel}:${address}`)
    .digest("hex");
};
export const seal = (value: unknown): string =>
  JSON.stringify(encryptSecret(JSON.stringify(value)));
export const unseal = <T>(value: unknown): T =>
  JSON.parse(
    decryptSecret(
      typeof value === "string"
        ? JSON.parse(value)
        : (value as Parameters<typeof decryptSecret>[0]),
    ),
  ) as T;
export const payloadHash = (value: unknown): string =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export const withinReplyWindow = (
  lastInboundAt: string | Date | null,
  now = Date.now(),
): boolean => {
  const time = lastInboundAt ? new Date(lastInboundAt).getTime() : Number.NaN;
  return (
    Number.isFinite(time) && time <= now && now - time < 24 * 60 * 60 * 1000
  );
};
const ids = (
  value: unknown,
  label: string,
  max = 5000,
): number[] | undefined => {
  if (value === undefined || value === null) return undefined;
  if (
    !Array.isArray(value) ||
    value.length > max ||
    value.some((x) => !Number.isSafeInteger(x) || Number(x) <= 0)
  )
    throw new HttpError(400, `${label} must contain valid IDs.`);
  return [...new Set(value as number[])].sort((a, b) => a - b);
};
export const normalizeCriteria = (raw: unknown): AudienceCriteria => {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw new HttpError(400, "Audience filters are required.");
  const x = raw as Record<string, unknown>;
  const out: AudienceCriteria = {};
  for (const key of ["startDate", "endDate"] as const)
    if (x[key]) {
      const value = String(x[key]);
      const parsed = new Date(`${value}T00:00:00Z`);
      if (
        !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== value
      )
        throw new HttpError(400, "Choose valid experience dates.");
      out[key] = value;
    }
  if (out.startDate && out.endDate && out.startDate > out.endDate)
    throw new HttpError(400, "The end date must follow the start date.");
  for (const key of [
    "productIds",
    "productTypeIds",
    "bookingIds",
    "addonIds",
  ] as const)
    out[key] = ids(x[key], key);
  if (x.startTimes !== undefined) {
    if (
      !Array.isArray(x.startTimes) ||
      x.startTimes.length > 48 ||
      x.startTimes.some(
        (v) => typeof v !== "string" || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v),
      )
    )
      throw new HttpError(400, "Choose valid experience start times.");
    out.startTimes = [...new Set(x.startTimes as string[])];
  }
  for (const key of ["platforms", "statuses", "paymentStatuses"] as const)
    if (x[key] !== undefined) {
      if (
        !Array.isArray(x[key]) ||
        x[key].length > 30 ||
        x[key].some(
          (v) => typeof v !== "string" || !/^[a-z0-9_-]{1,40}$/.test(v),
        )
      )
        throw new HttpError(400, `${key} is invalid.`);
      out[key] = [...new Set(x[key] as string[])];
    }
  if (
    x.addonMatch !== undefined &&
    !["any", "all"].includes(String(x.addonMatch))
  )
    throw new HttpError(400, "Choose any or all add-ons.");
  out.addonMatch = x.addonMatch === "all" ? "all" : "any";
  if (x.search) out.search = textField(x.search, 120, "Booking search");
  return out;
};
