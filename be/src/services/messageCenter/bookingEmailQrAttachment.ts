import { createHash } from 'node:crypto';
import HttpError from '../../errors/HttpError.js';

export type BookingEmailQrAttachment = {
  bookingId: number; value: string; field: string; platform: string;
  filename: string; contentId: string; contentBase64: string; sha256: string;
};

export function bookingEmailQrBytes(attachment: BookingEmailQrAttachment): Buffer {
  if (!Number.isSafeInteger(attachment.bookingId) || attachment.bookingId < 1
    || attachment.filename !== `booking-${attachment.bookingId}-qr.png`
    || attachment.contentId !== `booking-qr-${attachment.bookingId}@omnilodge`
    || typeof attachment.contentBase64 !== 'string' || attachment.contentBase64.length > 2000000) {
    throw new HttpError(409, 'The saved booking QR attachment is invalid.');
  }
  const bytes = Buffer.from(attachment.contentBase64, 'base64');
  if (!bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
    || createHash('sha256').update(bytes).digest('hex') !== attachment.sha256) {
    throw new HttpError(409, 'The saved booking QR attachment could not be verified.');
  }
  return bytes;
}
