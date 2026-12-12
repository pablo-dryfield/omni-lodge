import { randomUUID, createHash } from "node:crypto";
import QRCode from "qrcode";
import sharp, { type Metadata } from "sharp";
import HttpError from "../../errors/HttpError.js";
import {
  getDriveClient,
  ensureFolderPath,
  uploadBuffer,
} from "../googleDrive.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";
import type { WhatsAppMetaGraphClient } from "../whatsappMetaGraphClient.js";
import { rows } from "./store.js";
import { seal, unseal, requireUuid } from "./policy.js";
import { bookingQrValue, parseBookingQrRules } from "./bookingQrPolicy.js";
import Booking from "../../models/Booking.js";
export type MediaConnection = {
  client: Pick<
    WhatsAppMetaGraphClient,
    "uploadMedia" | "uploadTemplateExample"
  >;
  token: string;
  phone: string;
  account: string;
};
type Stored = {
  filename: string;
  mimeType: string;
  size: number;
  sha256: string;
  driveId?: string;
  qr?: { value: string; field: string; bookingId: number; platform: string };
};
type Asset = {
  id: string;
  storage_encrypted: unknown;
  provider_encrypted: unknown;
};
const TYPES: Record<string, { kind: string; max: number }> = {
  "image/jpeg": { kind: "image", max: 5 * 1024 ** 2 },
  "image/png": { kind: "image", max: 5 * 1024 ** 2 },
  "image/webp": { kind: "sticker", max: 500 * 1024 },
  "audio/aac": { kind: "audio", max: 16 * 1024 ** 2 },
  "audio/amr": { kind: "audio", max: 16 * 1024 ** 2 },
  "audio/mpeg": { kind: "audio", max: 16 * 1024 ** 2 },
  "audio/mp4": { kind: "audio", max: 16 * 1024 ** 2 },
  "audio/ogg": { kind: "audio", max: 16 * 1024 ** 2 },
  "video/mp4": { kind: "video", max: 16 * 1024 ** 2 },
  "video/3gpp": { kind: "video", max: 16 * 1024 ** 2 },
  "application/pdf": { kind: "document", max: 100 * 1024 ** 2 },
  "text/plain": { kind: "document", max: 100 * 1024 ** 2 },
  "application/msword": { kind: "document", max: 100 * 1024 ** 2 },
  "application/vnd.ms-excel": { kind: "document", max: 100 * 1024 ** 2 },
  "application/vnd.ms-powerpoint": { kind: "document", max: 100 * 1024 ** 2 },
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
    kind: "document",
    max: 100 * 1024 ** 2,
  },
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": {
    kind: "document",
    max: 100 * 1024 ** 2,
  },
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": {
    kind: "document",
    max: 100 * 1024 ** 2,
  },
};
const mediaKeys = [
  "MESSAGE_CENTER_WHATSAPP_UPLOAD_MB",
  "MESSAGE_CENTER_WHATSAPP_UPLOAD_TIMEOUT_MS",
  "MESSAGE_CENTER_MEDIA_DRIVE_FOLDER",
  "MESSAGE_CENTER_BOOKING_QR_RULES",
];
const digest = (bytes: Buffer) =>
  createHash("sha256").update(bytes).digest("hex");
async function settings() {
  await refreshConfigCacheKeys(mediaKeys);
  return {
    max:
      Number(getConfigValue("MESSAGE_CENTER_WHATSAPP_UPLOAD_MB") ?? 16) *
      1024 ** 2,
    timeout: Number(
      getConfigValue("MESSAGE_CENTER_WHATSAPP_UPLOAD_TIMEOUT_MS") ?? 60000,
    ),
    folder: String(
      getConfigValue("MESSAGE_CENTER_MEDIA_DRIVE_FOLDER") ??
        "Message Center/Media",
    ),
  };
}
export async function whatsAppUploadLimit(){return (await settings()).max;}
export async function validateWhatsAppUpload(data: Buffer, mime: string) {
  const config = await settings();
  const rule = TYPES[mime];
  if (!rule)
    throw new HttpError(
      400,
      "Choose a WhatsApp-supported image, audio, video, document or WebP sticker.",
    );
  if (!data.length || data.length > Math.min(config.max, rule.max))
    throw new HttpError(
      400,
      `This ${rule.kind} exceeds the configured or Meta file-size limit.`,
    );
  if (rule.kind === "image" || rule.kind === "sticker") {
    let meta: Metadata;
    try {
      meta = await sharp(data, { limitInputPixels: 40_000_000 }).metadata();
    } catch {
      throw new HttpError(
        400,
        "The image or sticker file could not be decoded.",
      );
    }
    const expected =
      mime === "image/jpeg" ? "jpeg" : mime === "image/png" ? "png" : "webp";
    if (meta.format !== expected)
      throw new HttpError(
        400,
        "The file contents do not match its image format.",
      );
    if (
      rule.kind === "sticker" &&
      (meta.width !== 512 ||
        meta.height !== 512 ||
        ((meta.pages ?? 1) === 1 && data.length > 100 * 1024))
    )
      throw new HttpError(
        400,
        "WhatsApp stickers must be 512 × 512 pixels; static stickers must be at most 100 KiB.",
      );
  }
  return rule.kind;
}
export async function storeWhatsAppMedia(
  file: { buffer: Buffer; mimetype: string; originalname: string },
  actorId: number,
) {
  const kind = await validateWhatsAppUpload(file.buffer, file.mimetype);
  const config = await settings();
  const id = randomUUID();
  const filename =
    file.originalname.replace(/[\\/\u0000-\u001f]/g, "_").slice(-200) ||
    "media";
  const folder = await ensureFolderPath(config.folder);
  const result = await uploadBuffer({
    name: `${id}-${filename}`,
    mimeType: file.mimetype,
    buffer: file.buffer,
    parents: [folder.id],
  });
  const stored: Stored = {
    filename,
    mimeType: file.mimetype,
    size: file.buffer.length,
    sha256: digest(file.buffer),
    driveId: result.id,
  };
  try {
    await rows(
      "INSERT INTO message_center_media(id,created_by,storage_encrypted) VALUES(:id,:actor,CAST(:storage AS jsonb)) RETURNING id",
      { id, actor: actorId, storage: seal(stored) },
    );
  } catch (error) {
    try {
      await (
        await getDriveClient()
      ).files.delete({ fileId: result.id, supportsAllDrives: true });
    } catch {}
    throw error;
  }
  return {
    id,
    filename,
    mimeType: file.mimetype,
    size: file.buffer.length,
    kind,
    url: `/api/message-center/whatsapp/media/${id}`,
  };
}
async function asset(id: string) {
  const [a] = await rows<Asset>(
    "SELECT * FROM message_center_media WHERE id=:id",
    { id: requireUuid(id) },
  );
  if (!a) throw new HttpError(404, "WhatsApp media was not found.");
  return a;
}
async function bytes(stored: Stored) {
  let value: Buffer;
  if (stored.qr)
    value = await QRCode.toBuffer(stored.qr.value, {
      type: "png",
      width: 768,
      margin: 4,
      errorCorrectionLevel: "M",
    });
  else {
    if (
      !Number.isSafeInteger(stored.size) ||
      stored.size < 1 ||
      stored.size > 100 * 1024 ** 2
    )
      throw new HttpError(409, "Stored media size is invalid.");
    if (!stored.driveId)
      throw new HttpError(409, "This media asset has no stored file.");
    const drive = await getDriveClient();
    const r = await drive.files.get(
      { fileId: stored.driveId, alt: "media", supportsAllDrives: true },
      {
        responseType: "arraybuffer",
        timeout: 60000,
        maxContentLength: stored.size,
      },
    );
    value = Buffer.from(r.data as ArrayBuffer);
  }
  if (value.length > 100 * 1024 ** 2 || digest(value) !== stored.sha256)
    throw new HttpError(
      409,
      "The stored media file changed. Upload it again before sending.",
    );
  return value;
}
export async function readWhatsAppMedia(id: string) {
  const a = await asset(id),
    metadata = unseal<Stored>(a.storage_encrypted);
  return { metadata, buffer: await bytes(metadata) };
}
export async function resolveWhatsAppMediaId(
  id: string,
  connection: MediaConnection,
  expectedKind?: string,
) {
  const a = await asset(id),
    stored = unseal<Stored>(a.storage_encrypted);
  if (expectedKind && TYPES[stored.mimeType]?.kind !== expectedKind)
    throw new HttpError(400, `Choose ${expectedKind} media for this message.`);
  const cached = a.provider_encrypted
    ? unseal<{ account: string; id: string; expiresAt: number }>(
        a.provider_encrypted,
      )
    : null;
  if (cached?.account === connection.account && cached.expiresAt > Date.now())
    return cached.id;
  const config = await settings();
  const data = await bytes(stored);
  const mediaId = await connection.client.uploadMedia(
    connection.token,
    connection.phone,
    {
      data,
      mimeType: stored.mimeType,
      filename: stored.filename,
      timeoutMs: config.timeout,
    },
  );
  await rows(
    "UPDATE message_center_media SET provider_encrypted=CAST(:provider AS jsonb),last_used_at=now() WHERE id=:id RETURNING id",
    {
      id,
      provider: seal({
        account: connection.account,
        id: mediaId,
        expiresAt: Date.now() + 25 * 86400000,
      }),
    },
  );
  return mediaId;
}
export async function templateMediaExample(
  id: string,
  connection: MediaConnection,
) {
  const stored = await readWhatsAppMedia(id);
  const config = await settings();
  return connection.client.uploadTemplateExample(connection.token, {
    data: stored.buffer,
    mimeType: stored.metadata.mimeType,
    filename: stored.metadata.filename,
    timeoutMs: config.timeout,
  });
}
export async function bookingQrPreview(bookingId: number) {
  if (!Number.isSafeInteger(bookingId) || bookingId <= 0)
    throw new HttpError(400, "Choose a booking for its QR code.");
  await settings();
  const booking = await Booking.findByPk(bookingId, {
    attributes: ["id", "platform", "platformBookingId"],
  });
  if (!booking) throw new HttpError(404, "Booking not found.");
  const qr = bookingQrValue(
    booking,
    parseBookingQrRules(getConfigValue("MESSAGE_CENTER_BOOKING_QR_RULES")),
  );
  const buffer = await QRCode.toBuffer(qr.value, {
    type: "png",
    width: 768,
    margin: 4,
    errorCorrectionLevel: "M",
  });
  return {
    qr,
    buffer,
    dataUrl: `data:image/png;base64,${buffer.toString("base64")}`,
  };
}
export async function bookingQrAsset(bookingId: number, actorId: number) {
  const preview = await bookingQrPreview(bookingId),
    key = digest(Buffer.from(JSON.stringify(preview.qr)));
  const stored: Stored = {
    filename: `booking-${bookingId}.png`,
    mimeType: "image/png",
    size: preview.buffer.length,
    sha256: digest(preview.buffer),
    qr: preview.qr,
  };
  const [a] = await rows<{ id: string }>(
    "INSERT INTO message_center_media(id,cache_key,created_by,storage_encrypted) VALUES(:id,:key,:actor,CAST(:storage AS jsonb)) ON CONFLICT(cache_key) DO UPDATE SET last_used_at=now() RETURNING id",
    { id: randomUUID(), key, actor: actorId, storage: seal(stored) },
  );
  return a!.id;
}

export async function bookingQrReviewExample(connection: MediaConnection) {
  const config = await settings();
  const data = await QRCode.toBuffer("12345", {
    type: "png",
    width: 768,
    margin: 4,
    errorCorrectionLevel: "M",
  });
  return connection.client.uploadTemplateExample(connection.token, {
    data,
    mimeType: "image/png",
    filename: "booking-qr-example.png",
    timeoutMs: config.timeout,
  });
}
