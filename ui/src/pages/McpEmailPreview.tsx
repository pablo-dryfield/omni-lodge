import { Alert, Card, Code, Stack, Text, Title } from '@mantine/core';

type Change = { recipient: string; account: string; bookingId: number; subject: string; textBody: string; htmlBody: string | null; reason: string;
  bookingQrAttachment?: { bookingId: number; value: string; field: string; platform: string; contentId: string; contentBase64: string } };
const record = (value: unknown): value is Record<string, unknown> => Boolean(value && typeof value === 'object' && !Array.isArray(value));
export function mcpEmailChange(value: unknown): Change | null {
  if (!record(value) || !['recipient', 'account', 'subject', 'textBody', 'reason'].every(key => typeof value[key] === 'string')
    || typeof value.bookingId !== 'number' || !Number.isSafeInteger(value.bookingId) || value.bookingId < 1
    || !(value.htmlBody === null || typeof value.htmlBody === 'string')) return null;
  if (value.bookingQrAttachment !== undefined) {
    const qr = value.bookingQrAttachment;
    if (!record(qr) || qr.bookingId !== value.bookingId || !['value', 'field', 'platform', 'contentId', 'contentBase64'].every(key => typeof qr[key] === 'string')) return null;
  }
  return value as Change;
}
export function mcpEmailPreviewDocument(change: Change): string {
  let html = change.htmlBody ?? '';
  const qr = change.bookingQrAttachment;
  if (record(qr) && qr.bookingId === change.bookingId && qr.contentId === `booking-qr-${change.bookingId}@omnilodge`
    && typeof qr.contentBase64 === 'string' && qr.contentBase64.length <= 2000000 && /^[A-Za-z0-9+/]+={0,2}$/.test(qr.contentBase64)) {
    html = html.split(`cid:${qr.contentId}`).join('data:image/png;base64,' + qr.contentBase64);
  }
  // No scripts, network, forms, framing or navigation privileges. The outer
  // sandbox also omits allow-same-origin; email content never enters our DOM.
  return '<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src data:; style-src \'unsafe-inline\'; form-action \'none\'; base-uri \'none\'; frame-src \'none\'; object-src \'none\'"><meta name="referrer" content="no-referrer"></head><body>' + html + '</body></html>';
}

export default function McpEmailPreview({ change }: { change: Change }) {
  return <Card withBorder radius="md"><Stack gap="md" ta="center">
    <Title order={3}>Email Preview</Title>
    <Text><strong>To:</strong> {change.recipient}</Text>
    <Text><strong>Subject:</strong> {change.subject}</Text>
    <Text size="sm">Booking #{change.bookingId} · {change.account} mailbox</Text>
    {change.htmlBody ? <iframe title="Reviewed Email Preview" sandbox="" referrerPolicy="no-referrer" srcDoc={mcpEmailPreviewDocument(change)} style={{ width: '100%', height: 600, border: 0, borderRadius: 8 }} />
      : <Code block style={{ textAlign: 'left', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{change.textBody}</Code>}
    {change.bookingQrAttachment && <Text size="sm">Booking QR: {change.bookingQrAttachment.value}</Text>}
    <Text size="sm">{change.reason}</Text>
    <Alert color="blue">Approval queues this email. Sending and delivery are recorded separately.</Alert>
  </Stack></Card>;
}
