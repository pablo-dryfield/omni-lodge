jest.mock("../bookings/gmailClient.js", () => ({
  getGmailClient: jest.fn(),
  hasBackupGmailAccount: jest.fn(() => true),
  fetchMessagePayload: jest.fn(),
  sendMessage: jest.fn(),
}));
jest.mock("../bookings/customerEmailActionService.js", () => ({
  resolveCustomerEmailActionsForReply: jest.fn().mockResolvedValue([]),
}));
jest.mock("./store.js", () => ({
  archiveMessage: jest.fn(),
  conversation: jest.fn(),
  rows: jest.fn(),
}));
jest.mock("../configService.js", () => ({
  getConfigValue: jest.fn(() => 8),
  refreshConfigCacheKeys: jest.fn(),
}));
import {
  getGmailClient,
  fetchMessagePayload,
  sendMessage,
} from "../bookings/gmailClient.js";
import { archiveMessage, conversation, rows } from "./store.js";
import { sendEmail, addressList, emailInbox } from "./email.js";
import { createHash } from 'node:crypto';
const send = sendMessage as jest.Mock,
  fetchPayload = fetchMessagePayload as jest.Mock;
beforeEach(() => {
  jest.clearAllMocks();
  (getGmailClient as jest.Mock).mockReturnValue({
    users: {
      getProfile: jest
        .fn()
        .mockResolvedValue({ data: { emailAddress: "team@example.test" } }),
      settings: {
        sendAs: {
          list: jest
            .fn()
            .mockRejectedValue(new Error("settings scope not granted")),
        },
      },
      messages: {
        attachments: {
          get: jest
            .fn()
            .mockResolvedValue({
              data: { data: Buffer.from("attachment").toString("base64url") },
            }),
        },
      },
    },
  });
  (conversation as jest.Mock).mockResolvedValue({
    id: "c",
    channel: "email",
    account_key: "backup",
    provider_thread_id: "abc123",
  });
  (rows as jest.Mock).mockResolvedValue([{ provider_message_id: "def456" }]);
  (archiveMessage as jest.Mock).mockResolvedValue({ id: "new-conversation" });
  fetchPayload.mockResolvedValue({
    message: { threadId: "abc123", payload: {} },
    headers: {
      from: "Guest <guest@example.test>",
      to: "team@example.test, another@example.test",
      cc: "cc@example.test, team@example.test",
      subject: "Original subject",
      "message-id": "<original@example.test>",
      references: "<root@example.test>",
      date: "Friday",
    },
    textBody: "Original message",
    htmlBody: null,
  });
  send.mockResolvedValue({
    id: "998877",
    threadId: "abc123",
    from: "team@example.test",
  });
});
it("keeps backup replies in the original thread and computes reply-all without the sending mailbox", async () => {
  await sendEmail({
    payload: {
      mode: "reply-all",
      text: "My reply",
      subject: "Ignored draft title",
      conversationId: "c",
    },
    address: "guest@example.test",
    account: "backup",
    rfcId: "<unique@omni-lodge.com>",
    actorId: 7,
  });
  expect(fetchPayload).toHaveBeenCalledWith("backup:def456");
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      account: "backup",
      singleAttempt: true,
      threadAccount: "backup",
      threadId: "abc123",
      subject: "Original subject",
      to: "guest@example.test",
      cc: "another@example.test, cc@example.test",
      inReplyTo: "<original@example.test>",
      references: "<root@example.test>",
    }),
  );
});
it("forwards into a new thread and preserves the original message", async () => {
  await sendEmail({
    payload: {
      mode: "forward",
      text: "Please review",
      subject: "Original subject",
      conversationId: "c",
    },
    address: "forward@example.test",
    account: "backup",
    rfcId: "<forward@omni-lodge.com>",
    actorId: 7,
  });
  expect(send).toHaveBeenCalledWith(
    expect.objectContaining({
      to: "forward@example.test",
      subject: "Fwd: Original subject",
      threadId: undefined,
      textBody: expect.stringContaining("Original message"),
    }),
  );
});
it("rejects a message from another thread and rejects recipient header injection", async () => {
  fetchPayload.mockResolvedValue({
    message: { threadId: "different" },
    headers: {},
  });
  await expect(
    sendEmail({
      payload: {
        mode: "reply",
        text: "Hello",
        subject: "",
        conversationId: "c",
      },
      address: "guest@example.test",
      account: "backup",
      rfcId: "<test@omni-lodge.com>",
      actorId: 7,
    }),
  ).rejects.toMatchObject({ status: 400 });
  expect(send).not.toHaveBeenCalled();
  expect(() => addressList("a@example.test\nBcc:b@example.test")).toThrow();
});

it('uses all mail when no Gmail folder is specified', async () => {
  const list=jest.fn().mockResolvedValue({data:{threads:[]}});
  (getGmailClient as jest.Mock).mockReturnValue({users:{threads:{list}}});
  expect(await emailInbox('primary','')).toEqual({ids:[],nextCursor:null});
  expect(list).toHaveBeenCalledWith({userId:'me',q:undefined,maxResults:10,pageToken:undefined});
});

it("preserves a designed introduction and a plain-text original when forwarding", async()=>{
  const original=await fetchPayload();fetchPayload.mockResolvedValue({...original,htmlBody:null,textBody:"Original <body> & details"});
  await sendEmail({payload:{mode:"forward",subject:"Original subject",text:"Designed introduction",html:"<h1>Designed introduction</h1>",conversationId:"c"},address:"forward@example.test",account:"backup",rfcId:"<designed-forward@omni-lodge.com>",actorId:7});
  expect(send).toHaveBeenCalledWith(expect.objectContaining({htmlBody:expect.stringContaining("<h1>Designed introduction</h1>")}));
  expect(send.mock.calls[0][0].htmlBody).toContain("Original &lt;body&gt; &amp; details");
});
it('sends the frozen booking QR as an inline related attachment and refuses changed bytes', async () => {
  const bytes = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from('synthetic-unit-attachment')]);
  const qr = { bookingId: 7, value: 'GYG-SYNTHETIC', field: 'platform_booking_id', platform: 'getyourguide', filename: 'booking-7-qr.png', contentId: 'booking-qr-7@omnilodge',
    contentBase64: bytes.toString('base64'), sha256: createHash('sha256').update(bytes).digest('hex') };
  const input = { payload: { mode: 'new' as const, text: 'Reminder', subject: 'Your booking', html: '<p>Reminder</p><img src="cid:booking-qr-7@omnilodge">',
    emailDraft: { templateType: 'plain_text' as const, subjectTemplate: 'Your booking', bodyTemplate: 'Reminder', bookingId: 7 }, bookingQrAttachment: qr },
    address: 'guest@example.test', account: 'primary', rfcId: '<synthetic-qr@omni-lodge.com>', actorId: 7 };
  await sendEmail(input);
  expect(send).toHaveBeenCalledWith(expect.objectContaining({ singleAttempt: true, attachments: [{ filename: qr.filename, content: bytes, contentType: 'image/png', contentId: qr.contentId }] }));
  send.mockClear();
  await expect(sendEmail({ ...input, payload: { ...input.payload, bookingQrAttachment: { ...qr, sha256: '0'.repeat(64) } } })).rejects.toThrow('could not be verified');
  expect(send).not.toHaveBeenCalled();
});
