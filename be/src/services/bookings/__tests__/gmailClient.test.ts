const mockGmailSend = jest.fn();
const mockGmailGet = jest.fn();
const mockGmailList = jest.fn();
const mockGmailSendAsList = jest.fn();
const mockGetAccessToken = jest.fn();
const mockConfigValues = new Map<string, unknown>();

jest.mock('googleapis', () => ({
  google: {
    auth: {
      OAuth2: jest.fn().mockImplementation(() => ({
        setCredentials: jest.fn(),
        getAccessToken: mockGetAccessToken,
      })),
    },
    gmail: jest.fn(() => ({
      users: {
        messages: {
          send: mockGmailSend,
          get: mockGmailGet,
          list: mockGmailList,
        },
        settings: {
          sendAs: {
            list: mockGmailSendAsList,
          },
        },
      },
    })),
  },
}));

jest.mock('../../configService.js', () => ({
  getConfigValue: jest.fn((key: string) => {
    if (mockConfigValues.has(key)) return mockConfigValues.get(key);
    if (key === 'GOOGLE_CLIENT_ID') return 'client-id';
    if (key === 'GOOGLE_CLIENT_SECRET') return 'client-secret';
    if (key === 'GOOGLE_REFRESH_TOKEN') return 'shared-refresh-token';
    return null;
  }),
}));

import {
  describeGmailApiError,
  isGmailRateLimitError,
  resolveGmailRetryAfterAt,
  listMessages,
  listMailboxMessages,
  fetchMessagePayload,
  sendMessage,
} from '../gmailClient';

describe('Gmail quota errors', () => {
  it('recognizes a Gmail 403 user-rate error as retryable quota pressure', () => {
    expect(
      isGmailRateLimitError({
        response: {
          status: 403,
          data: {
            error: {
              errors: [{ reason: 'userRateLimitExceeded', message: 'User-rate limit exceeded.' }],
            },
          },
        },
      }),
    ).toBe(true);
  });

  it('does not retry unrelated Gmail permission errors as quota pressure', () => {
    expect(
      isGmailRateLimitError({
        response: {
          status: 403,
          data: { error: { errors: [{ reason: 'domainPolicy' }] } },
        },
      }),
    ).toBe(false);
  });

  it('summarizes the HTTP status and Google reason without logging the response body', () => {
    expect(
      describeGmailApiError({
        response: {
          status: 429,
          data: {
            error: {
              status: 'RESOURCE_EXHAUSTED',
              errors: [{ reason: 'userRateLimitExceeded' }],
            },
          },
        },
      }),
    ).toBe('httpStatus=429 reason=userRateLimitExceeded apiStatus=RESOURCE_EXHAUSTED');
  });

  it('honors the absolute retry timestamp returned in a Gmail error message', () => {
    expect(
      resolveGmailRetryAfterAt({
        message:
          'User-rate limit exceeded. Retry after 2026-08-11T11:38:10.449Z',
      }),
    ).toBe(Date.parse('2026-08-11T11:38:10.449Z'));
  });

  it('honors a Retry-After header expressed in seconds', () => {
    const now = Date.parse('2026-08-11T11:23:10.000Z');
    expect(
      resolveGmailRetryAfterAt(
        { response: { headers: { 'retry-after': '900' } } },
        now,
      ),
    ).toBe(now + 900_000);
  });
});

describe('Gmail threaded replies', () => {
  it('pins an explicitly selected mailbox and never changes sender accounts after a quota failure', async () => {
    // Quota cooldowns are intentionally process state; isolate this rejection
    // from the existing success/threading tests in this file.
    await jest.isolateModulesAsync(async () => {
      const { sendMessage: pinnedSend } = await import('../gmailClient');
      mockConfigValues.set('GMAIL_SEND_REFRESH_TOKEN', 'backup-user-token');
      const failure = { response: { status: 429, data: { error: { status: 'RESOURCE_EXHAUSTED', errors: [{ reason: 'userRateLimitExceeded' }] } } } };
      mockGmailSend.mockRejectedValueOnce(failure);
      await expect(pinnedSend({ account: 'primary', singleAttempt: true, to: 'customer@example.test', subject: 'Reply', textBody: 'Local test', threadId: 'original-thread', threadAccount: 'primary' })).rejects.toEqual(failure);
      expect(mockGmailSend).toHaveBeenCalledTimes(1);
    });
  });
  beforeEach(() => {
    jest.clearAllMocks();
    mockConfigValues.clear();
    mockGetAccessToken.mockResolvedValue('access-token');
    mockGmailSend.mockResolvedValue({
      data: { id: 'sent-message-id', threadId: 'gmail-thread-id', labelIds: ['SENT'] },
    });
    mockGmailGet.mockResolvedValue({
      data: {
        id: 'sent-message-id',
        threadId: 'gmail-thread-id',
        labelIds: ['SENT'],
        payload: { headers: [{ name: 'Message-ID', value: '<sent-message@example.com>' }] },
      },
    });
    mockGmailSendAsList.mockResolvedValue({
      data: {
        sendAs: [
          {
            sendAsEmail: 'pubthroughkrakow@gmail.com',
            verificationStatus: 'accepted',
          },
        ],
      },
    });
  });

  it('adds optional enquiry Cc/Reply-To while leaving default order headers absent', async () => {
    await sendMessage({to:'team@example.test',subject:'Enquiry',textBody:'Local only',cc:'activities@example.test',replyTo:'guest@example.test',singleAttempt:true});
    let raw=Buffer.from(mockGmailSend.mock.calls[0][0].requestBody.raw,'base64url').toString('utf8');
    expect(raw).toContain('Cc: activities@example.test\r\n');expect(raw).toContain('Reply-To: guest@example.test\r\n');
    mockGmailSend.mockClear();await sendMessage({to:'customer@example.test',subject:'Order',textBody:'Existing caller'});
    raw=Buffer.from(mockGmailSend.mock.calls[0][0].requestBody.raw,'base64url').toString('utf8');
    expect(raw).not.toMatch(/^Cc:/m);expect(raw).not.toMatch(/^Reply-To:/m);
  });
  it.each(['cc','replyTo'] as const)('rejects injection into optional %s before Gmail sends',async key=>{
    await expect(sendMessage({to:'team@example.test',subject:'Enquiry',textBody:'Local only',[key]:'a@example.test\r\nBcc: other@example.test'})).rejects.toThrow('Invalid '+key+' header');
    expect(mockGmailSend).not.toHaveBeenCalled();
  });
  it('uses one enquiry send attempt and reconciles uncertainty without sending again or using backup',async()=>{
    mockGmailList.mockResolvedValue({data:{messages:[]}});
    mockGmailSend.mockRejectedValue({response:{status:500},message:'Uncertain transport'});
    mockConfigValues.set('GMAIL_SEND_REFRESH_TOKEN','backup-user-token');
    jest.useFakeTimers();
    try {
      const result=expect(sendMessage({to:'team@example.test',subject:'Enquiry',textBody:'Local only',rfcMessageId:'<local-enquiry@example.test>',singleAttempt:true})).rejects.toBeDefined();
      await jest.runAllTimersAsync();await result;expect(mockGmailSend).toHaveBeenCalledTimes(1);
    }finally{jest.useRealTimers();}
  });
  it('uses persistent backup message references when reading the forwarded mailbox', async () => {
    mockConfigValues.set('GMAIL_SEND_REFRESH_TOKEN', 'backup-user-token');
    mockGmailList.mockResolvedValueOnce({
      data: { messages: [{ id: 'gmail-backup-id', threadId: 'backup-thread-id' }] },
    });

    const listed = await listMessages({ maxResults: 10 }, 'backup');
    expect(listed.messages[0]?.id).toBe('backup:gmail-backup-id');

    await fetchMessagePayload('backup:gmail-backup-id');
    expect(mockGmailGet).toHaveBeenLastCalledWith(
      expect.objectContaining({ id: 'gmail-backup-id', userId: 'me' }),
    );
  });

  it('uses persistent backup message references in customer mailbox results', async () => {
    mockConfigValues.set('GMAIL_SEND_REFRESH_TOKEN', 'backup-user-token');
    mockGmailList.mockResolvedValueOnce({
      data: { messages: [{ id: 'backup-customer-message', threadId: 'backup-thread' }] },
    });
    mockGmailGet.mockResolvedValueOnce({
      data: {
        id: 'backup-customer-message',
        threadId: 'backup-thread',
        internalDate: '1786464552128',
        labelIds: ['INBOX'],
        payload: {
          headers: [
            { name: 'From', value: 'Customer <customer@example.com>' },
            { name: 'To', value: 'pubthroughkrakow@gmail.com' },
            { name: 'Subject', value: 'Booking question' },
          ],
        },
      },
    });

    const result = await listMailboxMessages({ email: 'customer@example.com' }, 'backup');

    expect(result.account).toBe('backup');
    expect(result.messages[0]?.messageId).toBe('backup:backup-customer-message');
  });

  it('supplies Gmail thread metadata and RFC reply headers', async () => {
    await sendMessage({
      to: 'customer@example.com',
      subject: 'Booking information',
      textBody: 'Thanks for getting back to us.',
      threadId: 'gmail-thread-id',
      inReplyTo: '<customer-reply@example.com>',
      references: '<original-message@example.com> <customer-reply@example.com>',
    });

    expect(mockGmailSend).toHaveBeenCalledTimes(1);
    const request = mockGmailSend.mock.calls[0][0];
    expect(request.requestBody).toEqual({
      raw: expect.any(String),
      threadId: 'gmail-thread-id',
    });
    expect(request.media).toBeUndefined();

    const rawMessage = Buffer.from(request.requestBody.raw, 'base64url').toString('utf-8');
    expect(rawMessage).toContain('From: "Krawl Through Krakow" <pubthroughkrakow@gmail.com>');
    expect(rawMessage).toContain('Subject: Booking information\r\n');
    expect(rawMessage).not.toContain('Subject: =?UTF-8?');
    expect(rawMessage).toContain('In-Reply-To: <customer-reply@example.com>');
    expect(rawMessage).toContain(
      'References: <original-message@example.com> <customer-reply@example.com>',
    );
  });

  it('embeds a barcode inside the HTML related part and preserves ordinary attachments', async () => {
    await sendMessage({
      to: 'customer@example.com', subject: 'Booking confirmed',
      textBody: 'Booking reference: 41001',
      htmlBody: '<img src="cid:booking-41001@omnilodge" alt="Booking 41001">',
      attachments: [
        { filename: 'booking-41001.png', content: Buffer.from('barcode-png'), contentType: 'image/png', contentId: 'booking-41001@omnilodge' },
        { filename: 'receipt.pdf', content: Buffer.from('receipt-pdf'), contentType: 'application/pdf' },
      ],
    });
    const raw = Buffer.from(mockGmailSend.mock.calls[0][0].requestBody.raw, 'base64url').toString('utf-8');
    expect(raw).toContain('Content-Type: multipart/mixed;');
    expect(raw).toContain('Content-Type: multipart/alternative;');
    expect(raw).toContain('Content-Type: multipart/related;');
    expect(raw).toContain('Content-ID: <booking-41001@omnilodge>');
    expect(raw).toContain('Content-Disposition: inline; filename="booking-41001.png"');
    expect(raw).toContain('Content-Disposition: attachment; filename="receipt.pdf"');
    expect(raw).toContain(Buffer.from('barcode-png').toString('base64'));
    expect(raw).toContain(Buffer.from('receipt-pdf').toString('base64'));
    // The image is related to the HTML, not to the plain-text alternative.
    expect(raw.indexOf('text/plain')).toBeLessThan(raw.indexOf('multipart/related'));
    expect(raw.indexOf('multipart/related')).toBeLessThan(raw.indexOf('text/html'));
    expect(raw.indexOf('text/html')).toBeLessThan(raw.indexOf('Content-ID:'));
  });

  it('rejects header injection in inline image identifiers before sending', async () => {
    await expect(sendMessage({
      to: 'customer@example.com', subject: 'Booking confirmed', htmlBody: '<p>Booking</p>',
      attachments: [{ filename: 'booking.png', content: 'image', contentId: 'bad\r\nBcc: other@example.com' }],
    })).rejects.toThrow('Invalid inline attachment Content-ID');
    expect(mockGmailSend).not.toHaveBeenCalled();
  });

  it('RFC 2047-encodes non-ASCII subjects without changing their text', async () => {
    const subject = 'New paid storefront order - Lina Račiūnaitė - PLN\u00a0240.00';

    await sendMessage({
      to: 'team@example.com',
      subject,
      textBody: 'A paid storefront order was confirmed.',
    });

    const request = mockGmailSend.mock.calls[0][0];
    const rawMessage = Buffer.from(request.requestBody.raw, 'base64url').toString('utf-8');
    const foldedSubject = rawMessage.match(/^Subject: ([^\r\n]*(?:\r\n[ \t]+[^\r\n]*)*)/m)?.[1];
    const encodedSubject = foldedSubject?.replace(/\r\n[ \t]+/g, ' ');

    expect(foldedSubject).toBeDefined();
    expect(encodedSubject).toBeDefined();
    expect(encodedSubject).toMatch(
      /^(?:=\?UTF-8\?B\?[A-Za-z0-9+/]+={0,2}\?=)(?: (?:=\?UTF-8\?B\?[A-Za-z0-9+/]+={0,2}\?=))*$/i,
    );
    const encodedWordMatches = Array.from(encodedSubject!.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/gi));
    expect(encodedWordMatches.length).toBeGreaterThan(1);
    expect(encodedWordMatches.every((match) => match[0].length <= 75)).toBe(true);
    expect(
      `Subject: ${foldedSubject}`
        .split('\r\n')
        .every((line) => Buffer.byteLength(line, 'ascii') <= 78),
    ).toBe(true);
    expect(
      encodedWordMatches
        .map((match) => Buffer.from(match[1], 'base64').toString('utf-8'))
        .join(''),
    ).toBe(subject);
  });

  it('fails over to the backup Gmail user on a primary-account quota error', async () => {
    mockConfigValues.set('GMAIL_SEND_REFRESH_TOKEN', 'backup-user-token');
    mockGmailSend
      .mockRejectedValueOnce({
        response: {
          status: 429,
          data: {
            error: {
              status: 'RESOURCE_EXHAUSTED',
              errors: [{ reason: 'userRateLimitExceeded' }],
            },
          },
        },
      })
      .mockResolvedValueOnce({
        data: { id: 'backup-message-id', threadId: 'backup-thread-id', labelIds: ['SENT'] },
      });

    const sent = await sendMessage({
      returnAccountReference: true,
      to: 'customer@example.com',
      subject: 'Booking information',
      textBody: 'Thanks for getting back to us.',
      threadId: 'thread-from-ingestion-mailbox',
      inReplyTo: '<customer-reply@example.com>',
      references: '<customer-reply@example.com>',
    });

    expect(mockGmailSend).toHaveBeenCalledTimes(2);
    expect(sent.id).toBe('backup:backup-message-id');
    const request = mockGmailSend.mock.calls[1][0];
    expect(request.requestBody).toEqual({ raw: expect.any(String) });
    const rawMessage = Buffer.from(request.requestBody.raw, 'base64url').toString('utf-8');
    expect(rawMessage).toContain('From: "Krawl Through Krakow" <pubthroughkrakow@gmail.com>');
    expect(rawMessage).toContain('In-Reply-To: <customer-reply@example.com>');
  });
});
