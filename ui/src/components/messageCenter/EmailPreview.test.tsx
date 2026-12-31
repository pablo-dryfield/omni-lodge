import { render, screen } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import EmailPreview, { templatePreviewDocument } from './EmailPreview';

const qr = { contentId: 'booking-qr-12652@omnilodge', contentBase64: 'iVBORw0KGgoAAAANSUhEUg==' };
const html = `<p>Booking #12652</p><img src="cid:${qr.contentId}">`;
beforeEach(() => {
  window.matchMedia = jest.fn().mockImplementation(() => ({ matches: false, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() }));
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});

test('the actual template iframe renders the locally attached booking PNG in its existing sandbox', () => {
  render(<MantineProvider><EmailPreview value={{ subject: 'NYE reminder', textBody: 'Booking #12652', htmlBody: html, bookingQrAttachment: qr, sample: false, previewHash: 'synthetic' }} /></MantineProvider>);
  const frame = screen.getByTitle('Email template preview');
  expect(frame).toHaveAttribute('sandbox', '');
  expect(frame).toHaveAttribute('referrerpolicy', 'no-referrer');
  expect(frame.getAttribute('srcdoc')).toContain(`src="data:image/png;base64,${qr.contentBase64}"`);
  expect(frame.getAttribute('srcdoc')).not.toContain('src="cid:');
});

test('only the exact verified-style booking CID is replaced; malformed or oversized data stays blocked', () => {
  for (const bad of [{ ...qr, contentId: 'arbitrary-attachment' }, { ...qr, contentBase64: 'javascript:alert(1)' }, { ...qr, contentBase64: 'iVBORw0KGgo' + 'A'.repeat(2000000) }]) {
    expect(templatePreviewDocument(html, bad)).not.toContain('src="data:');
  }
  expect(templatePreviewDocument(html, { ...qr, contentId: 'booking-qr-8@omnilodge' })).toContain(`src="cid:${qr.contentId}"`);
  expect(templatePreviewDocument(html, qr)).toContain("default-src 'none'");
});
