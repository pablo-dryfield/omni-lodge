import { createHash } from 'node:crypto';
import HttpError from '../../errors/HttpError.js';
import { escapeEmailHtml } from '../emailTemplates/visualEmail.js';
import { bookingQrPreview } from './whatsappMedia.js';
import { renderEmailDraft, type EmailDraft } from './emailTemplates.js';
import type { BookingEmailQrAttachment } from './bookingEmailQrAttachment.js';
const bookingQrSlot = /<div\s+id=["']omnilodge-booking-qr["']\s*>\s*<\/div>/i;

/** Freeze the existing scanner-compatible booking QR in the reviewed email.
 * It is generated locally, never fetched from a supplied URL or uploaded to Meta. */
export async function renderEmailDispatchDraft(draft: EmailDraft, includeBookingQr?: boolean, sample = false): Promise<Awaited<ReturnType<typeof renderEmailDraft>> & { bookingQrAttachment?: BookingEmailQrAttachment }> {
  return renderWithBookingQr(draft, includeBookingQr ?? 'slot', sample);
}

/** A named QR slot expresses the saved design's preview intent. Dispatches
 * retain an explicit automation/composer override; sample data gets no real QR. */
export async function renderEmailTemplatePreview(draft: EmailDraft, includeBookingQr?: boolean, sample = false): Promise<Awaited<ReturnType<typeof renderEmailDraft>> & { bookingQrAttachment?: BookingEmailQrAttachment }> {
  return renderWithBookingQr(draft, includeBookingQr ?? 'slot', sample);
}

async function renderWithBookingQr(draft: EmailDraft, option: boolean | 'slot', sample: boolean): Promise<Awaited<ReturnType<typeof renderEmailDraft>> & { bookingQrAttachment?: BookingEmailQrAttachment }> {
  const rendered = await renderEmailDraft(draft, undefined, sample);
  const includeBookingQr = option === 'slot' ? !sample && bookingQrSlot.test(rendered.htmlBody ?? '') : option;
  if (!includeBookingQr) return rendered;
  if (!draft.bookingId || sample) throw new HttpError(400, 'Choose an actual booking before adding its QR code.');
  return attachBookingEmailQr(rendered, draft.bookingId);
}

/** Use the same verified attachment for manual messages and scheduled reminders.
 * An empty named slot lets saved designs choose placement and localized copy. */
export async function attachBookingEmailQr<T extends { textBody: string; htmlBody: string | null }>(rendered: T, bookingId: number): Promise<T & { bookingQrAttachment: BookingEmailQrAttachment }> {
  const preview = await bookingQrPreview(bookingId);
  if (preview.qr.bookingId !== bookingId) throw new HttpError(409, 'The QR code does not belong to this booking.');
  const contentId = `booking-qr-${bookingId}@omnilodge`;
  const bookingQrAttachment: BookingEmailQrAttachment = {
    ...preview.qr, filename: `booking-${bookingId}-qr.png`, contentId,
    contentBase64: preview.buffer.toString('base64'), sha256: createHash('sha256').update(preview.buffer).digest('hex'),
  };
  if (rendered.htmlBody && bookingQrSlot.test(rendered.htmlBody)) {
    const image = `<img src="cid:${contentId}" alt="QR" width="256" height="256" style="display:block;margin:0 auto;width:256px;height:256px;max-width:100%;border:0"><p style="text-align:center">${escapeEmailHtml(preview.qr.value)}</p>`;
    return { ...rendered, htmlBody: rendered.htmlBody.replace(bookingQrSlot, () => image),
      textBody: rendered.textBody + `\n\nQR: ${preview.qr.value}`, bookingQrAttachment };
  }
  const html = `<div style="margin:24px auto;text-align:center"><p>Have this booking QR code ready for check-in.</p><img src="cid:${contentId}" alt="Booking QR code" width="256" height="256" style="display:block;margin:0 auto;width:256px;height:256px;max-width:100%;border:0"><p>${escapeEmailHtml(preview.qr.value)}</p></div>`;
  const body = rendered.htmlBody ?? `<div style="white-space:pre-wrap">${escapeEmailHtml(rendered.textBody)}</div>`;
  return { ...rendered, textBody: rendered.textBody + `\n\nBooking QR reference: ${preview.qr.value}\nHave the QR code in this email ready for check-in.`,
    htmlBody: /<\/body\s*>/i.test(body) ? body.replace(/<\/body\s*>/i, html + '</body>') : body + html, bookingQrAttachment };
}
