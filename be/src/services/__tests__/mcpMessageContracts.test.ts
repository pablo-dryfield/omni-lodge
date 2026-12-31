jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
import { messageCapabilities } from '../mcp/messageCapabilities';
import { callMcpApi } from '../mcp/gateway';

const uuid = '32e08e3c-fab5-4e8d-848a-f00a53120fc2';
const send = messageCapabilities.find(capability => capability.name === 'messages.send_saved_email')!;
const raw = { dispatchId: uuid, bookingId: 7, templateId: 3, reason: 'Reviewed actual customer reminder' };
beforeEach(() => jest.resetAllMocks());

test('retained message reads have fixed routes and reject refresh/send/actor injection', () => {
  for (const capability of messageCapabilities.filter(capability => capability.risk === 'read')) {
    expect(capability.pageAnyOf).toEqual(['message-center']);
    expect(capability.moduleAction).toEqual(['message-center-conversations', 'view']);
    const example = capability.name === 'messages.preview_saved_email' ? { templateId: 3, bookingId: 7 }
      : capability.name === 'messages.conversations' ? { channel: 'email' }
      : capability.name === 'messages.conversation' || capability.name === 'messages.conversation_bookings' || capability.name === 'messages.meta_reply_attempts' ? { conversationId: uuid }
      : capability.name === 'messages.booking_deliveries' ? { bookingId: 7, channel: 'email' }
      : capability.name === 'messages.booking_contact' ? { bookingId: 7 }
      : capability.name === 'messages.task_context' ? { taskId: 7 }
      : capability.name === 'messages.email_import' ? { emailId: 7 }
      : capability.name === 'messages.recipient_groups' ? { channel: 'email' }
      : capability.name === 'messages.automation_history' ? { automationId: uuid } : {};
    for (const forbidden of [{ refresh: true }, { actorId: 1 }, { confirmed: true }, { template: { bodyTemplate: 'new executable source' } }]) {
      expect(capability.input.safeParse({ ...example, ...forbidden }).success).toBe(false);
    }
    const request = capability.request!(capability.input.parse(example));
    expect(request.write).toBe(false); expect(request.path).toMatch(/^\/api\/message-center\//);
    expect(request.method).toBe(capability.name === 'messages.preview_saved_email' ? 'POST' : 'GET');
  }
});

test('saved-email actions cannot become arbitrary email/code inputs or bypass preview approval', () => {
  expect(send.risk).toBe('high-impact'); expect(send.moduleActions).toContainEqual(['message-center-conversations', 'create']);
  expect(send.recovery).toBe('transactional-database-receipt-v1');
  for (const forbidden of [{ payload: { text: 'unreviewed' } }, { actorId: 1 }, { approved: true }, { cc: 'another@example.test' }, { bodyTemplate: 'new code' }, { channel: 'whatsapp' }]) {
    expect(send.input.safeParse({ ...raw, ...forbidden }).success).toBe(false);
  }
});

test('preview resolves saved template and exact real recipient, preserving the fixed dispatch identity and rendered hash', async () => {
  const api = callMcpApi as jest.Mock;
  api.mockResolvedValueOnce({ status: 200, data: { count: 1, templates: [{ id: '3', templateType: 'plain_text', subjectTemplate: 'Hi {{guest_first_name}}', bodyTemplate: 'Reminder {{booking_id}}', isActive: true }] } })
    .mockResolvedValueOnce({ status: 200, data: { contact: { email: 'Customer@Example.Test' }, sourceDigest: 'b'.repeat(64) } })
    .mockResolvedValueOnce({ status: 200, data: { subject: 'Hi Alex', textBody: 'Reminder 7', htmlBody: null, previewHash: 'a'.repeat(64), sample: false } });
  const preview = await send.preview!('not-a-real-token', send.input.parse(raw));
  expect(preview.change).toMatchObject({ recipient: 'customer@example.test', subject: 'Hi Alex', textBody: 'Reminder 7' });
  expect(preview.request).toMatchObject({ capability: send.name, method: 'POST', path: '/api/message-center/campaigns', write: true,
    body: { id: uuid, kind: 'individual', channel: 'email', address: 'customer@example.test', payload: { mode: 'new', emailPreviewHash: 'a'.repeat(64), emailDraft: { templateId: 3, bookingId: 7 } } } });
  expect(api.mock.calls.every(([, request]) => request.write === false)).toBe(true);
  expect(send.input.parse(raw)).not.toHaveProperty('includeBookingQr');
  expect(api.mock.calls[2][1].body).not.toHaveProperty('includeBookingQr');
});

test('missing/inactive saved templates refuse before resolving or queuing any recipient', async () => {
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { count: 0, templates: [] } });
  await expect(send.preview!('not-a-real-token', raw)).rejects.toThrow('existing active email template');
  expect(callMcpApi).toHaveBeenCalledTimes(1);
});
