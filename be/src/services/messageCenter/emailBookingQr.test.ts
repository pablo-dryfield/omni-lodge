jest.mock('./whatsappMedia.js', () => ({ bookingQrPreview: jest.fn() }));
jest.mock('./emailTemplates.js', () => ({ renderEmailDraft: jest.fn() }));
import QRCode from 'qrcode';
import { bookingQrPreview } from './whatsappMedia';
import { renderEmailDraft } from './emailTemplates';
import { renderEmailDispatchDraft, renderEmailTemplatePreview } from './emailBookingQr';
import { bookingEmailQrBytes } from './bookingEmailQrAttachment';

const draft = { templateType: 'plain_text' as const, subjectTemplate: 'Reminder', bodyTemplate: 'Hello', bookingId: 7 };
beforeEach(() => { jest.resetAllMocks(); (renderEmailDraft as jest.Mock).mockResolvedValue({ templateType: 'plain_text', subject: 'Reminder', textBody: 'Hello <customer>', htmlBody: null }); });

test('ordinary drafts retain their exact prior rendering without a QR read', async () => {
  const rendered = await renderEmailDispatchDraft(draft);
  expect(rendered).toEqual({ templateType: 'plain_text', subject: 'Reminder', textBody: 'Hello <customer>', htmlBody: null });
  expect(bookingQrPreview).not.toHaveBeenCalled();
});

test('booking QR is a frozen CID attachment using the existing platform identifier, not a remote image', async () => {
  const buffer = await QRCode.toBuffer('BR-SYNTHETIC-7');
  (bookingQrPreview as jest.Mock).mockResolvedValue({ qr: { value: 'BR-SYNTHETIC-7', field: 'platform_booking_id', platform: 'viator', bookingId: 7 }, buffer });
  const rendered = await renderEmailDispatchDraft(draft, true);
  expect(rendered.htmlBody).toContain('cid:booking-qr-7@omnilodge');
  expect(rendered.htmlBody).toContain('Hello &lt;customer&gt;');
  expect(rendered.htmlBody).not.toContain('src="https://');
  expect(rendered.textBody).toContain('BR-SYNTHETIC-7');
  expect('bookingQrAttachment' in rendered).toBe(true);
  if (!rendered.bookingQrAttachment) throw new Error('Missing QR');
  expect(rendered.bookingQrAttachment).toMatchObject({ bookingId: 7, field: 'platform_booking_id', filename: 'booking-7-qr.png' });
  expect(bookingEmailQrBytes(rendered.bookingQrAttachment)).toEqual(buffer);
  expect(() => bookingEmailQrBytes({ ...rendered.bookingQrAttachment, sha256: '0'.repeat(64) })).toThrow('could not be verified');
  expect(() => bookingEmailQrBytes({ ...rendered.bookingQrAttachment, filename: '../../another-file.png' })).toThrow('invalid');
});

test('sample or cross-booking QR content cannot enter a customer email', async () => {
  await expect(renderEmailDispatchDraft(draft, true, true)).rejects.toThrow('actual booking');
  (bookingQrPreview as jest.Mock).mockResolvedValue({ qr: { bookingId: 8 } });
  await expect(renderEmailDispatchDraft(draft, true)).rejects.toThrow('does not belong');
});

test('a designed QR slot preserves the language and puts the inline image inside the branded card', async () => {
  const htmlBody = '<body><table><tr><td><p>Ten listo tu código para el registro.</p><div id="omnilodge-booking-qr"></div></td></tr></table></body>';
  (renderEmailDraft as jest.Mock).mockResolvedValue({ subject: 'Recordatorio', textBody: 'Ten listo tu código.', htmlBody });
  const buffer = await QRCode.toBuffer('SYNTHETIC-7');
  (bookingQrPreview as jest.Mock).mockResolvedValue({ qr: { value: 'SYNTHETIC-7', field: 'id', bookingId: 7 }, buffer });
  const rendered = await renderEmailDispatchDraft(draft, true);
  expect(rendered.htmlBody).toMatch(/Ten listo[\s\S]*cid:booking-qr-7@omnilodge[\s\S]*<\/td>/);
  expect(rendered.htmlBody).not.toContain('omnilodge-booking-qr');
  expect(rendered.htmlBody).not.toContain('Have this booking');
  expect(rendered.textBody).toBe('Ten listo tu código.\n\nQR: SYNTHETIC-7');
});

test('real-booking template previews and manual dispatches fill their named QR slot unless explicitly disabled', async () => {
  (renderEmailDraft as jest.Mock).mockResolvedValue({ subject: 'Reminder', textBody: 'Booking 7', htmlBody: '<div id="omnilodge-booking-qr"></div>' });
  const buffer = await QRCode.toBuffer('7');
  (bookingQrPreview as jest.Mock).mockResolvedValue({ qr: { value: '7', field: 'id', bookingId: 7 }, buffer });
  const preview = await renderEmailTemplatePreview(draft);
  expect(preview.htmlBody).toContain('cid:booking-qr-7@omnilodge');
  expect(preview.bookingQrAttachment?.contentBase64).toBe(buffer.toString('base64'));
  expect((await renderEmailDispatchDraft(draft)).htmlBody).toContain('cid:booking-qr-7@omnilodge');
  (bookingQrPreview as jest.Mock).mockClear();
  expect((await renderEmailDispatchDraft(draft, false)).htmlBody).toContain('omnilodge-booking-qr');
  expect((await renderEmailTemplatePreview(draft, false)).htmlBody).toContain('omnilodge-booking-qr');
  expect((await renderEmailTemplatePreview({ ...draft, bookingId: undefined }, undefined, true)).htmlBody).toContain('omnilodge-booking-qr');
  await expect(renderEmailDispatchDraft({ ...draft, bookingId: undefined })).rejects.toThrow('actual booking');
  expect(bookingQrPreview).not.toHaveBeenCalled();
});
