import { messageWorkflowCapabilities } from '../mcp/messageWorkflowCapabilities';
import { callMcpApi } from '../mcp/gateway';
jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
const find = (name: string) => messageWorkflowCapabilities.find(c => c.name === name)!;
const id = 'a625f40b-420e-44da-a3ad-e86cad568075';
const source = { group: { id, name: 'Saved selection', channel: 'email', criteria: { addonMatch: 'any' } }, campaigns: 4, sourceDigest: 'a'.repeat(64) };
beforeEach(() => jest.resetAllMocks());

test('message workflow contracts retain native page/action policy, strict inputs and bounded read paths', () => {
  expect(messageWorkflowCapabilities).toHaveLength(14);
  for (const c of messageWorkflowCapabilities) expect(c.pageAnyOf).toEqual(['message-center']);
  expect(find('messages.campaigns').request!({ channel: 'email', offset: 25 })).toMatchObject({ method: 'GET', path: '/api/message-center/campaigns?channel=email&offset=25', write: false });
  for (const bad of [{ channel: 'email', offset: -1 }, { channel: 'email', actorId: 7 }, { channel: 'email', offset: 100001 }]) expect(find('messages.campaigns').input.safeParse(bad).success).toBe(false);
  const audience = find('messages.audience_preview');
  for (const bad of [{ channel: 'email', criteria: { startDate: '2026-02-30' } }, { channel: 'email', criteria: { startDate: '2026-12-31', endDate: '2026-12-30' } }, { channel: 'email', criteria: { sql: 'forbidden' } }]) expect(audience.input.safeParse(bad).success).toBe(false);
  expect(audience.request!({ channel: 'whatsapp', criteria: { productIds: [2, 1, 2] } })).toMatchObject({ body: { criteria: { productIds: [1, 2], addonMatch: 'any' } }, write: false });
});

test('dispatch previews disclose in-flight delivery, do not retry uncertainty and refuse completed batches', async () => {
  for (const action of ['pause', 'resume', 'cancel']) {
    const c = find(`messages.${action}_dispatch`);
    const before = { id, status: 'queued', counts: { queued: 3, sending: 1, unknown: 2, failed: 1 }, sourceDigest: 'c'.repeat(64), payload: { text: 'Saved content' }, recipients: [] };
    jest.mocked(callMcpApi).mockResolvedValueOnce({ status: 200, data: before });
    const p = await c.preview!('synthetic', { campaignId: id, reason: 'Reviewed existing dispatch state' });
    expect(p.request).toMatchObject({ method: 'POST', path: `/api/message-center/campaigns/${id}/action`, body: { action, expectedSourceDigest: before.sourceDigest } });
    expect(p.effects.join(' ')).toContain('1 in-flight recipient(s)');
    expect(p.effects.join(' ')).toContain('never reset for retry');
    expect(c.moduleActions).toEqual([['message-center-conversations', 'update']]);
    jest.mocked(callMcpApi).mockResolvedValueOnce({ status: 200, data: { ...before, status: 'completed' } });
    await expect(c.preview!('synthetic', { campaignId: id, reason: 'Do not replay completed batches' })).rejects.toThrow('already finished');
  }
});

test('group previews normalize native criteria, prevent ID reuse and disclose unchanged campaigns', async () => {
  const create = find('messages.create_recipient_group');
  jest.mocked(callMcpApi).mockResolvedValueOnce({ status: 404, data: {} });
  const p = await create.preview!('synthetic', { groupId: id, name: 'New selection', channel: 'email', criteria: { bookingIds: [7, 7] }, reason: 'Reviewed saved selection' });
  expect(p.request).toMatchObject({ method: 'POST', path: '/api/message-center/groups', body: { id, criteria: { bookingIds: [7], addonMatch: 'any' } }, write: true });
  jest.mocked(callMcpApi).mockResolvedValueOnce({ status: 200, data: source });
  await expect(create.preview!('synthetic', { groupId: id, name: 'Duplicate identity', channel: 'email', criteria: {}, reason: 'Refuse identity reuse' })).rejects.toThrow('new recipient group');
  jest.mocked(callMcpApi).mockResolvedValueOnce({ status: 200, data: source });
  const update = await find('messages.update_recipient_group').preview!('synthetic', { groupId: id, name: 'Updated', criteria: {}, reason: 'Reviewed criteria update' });
  expect(update.request).toMatchObject({ method: 'PUT', body: { expectedSourceDigest: source.sourceDigest } });
  expect(update.effects.join(' ')).toContain('4 existing dispatches retain');
  jest.mocked(callMcpApi).mockResolvedValueOnce({ status: 200, data: source });
  const deletion = await find('messages.delete_recipient_group').preview!('synthetic', { groupId: id, reason: 'Reviewed saved selection removal' });
  expect(deletion.request).toMatchObject({ method: 'DELETE', body: { expectedSourceDigest: source.sourceDigest } });
  expect(deletion.effects.join(' ')).toContain('4 existing dispatch group references are set to null');
  for (const c of messageWorkflowCapabilities.filter(c => c.risk !== 'read')) expect(c.recovery).toBe('transactional-database-receipt-v1');
});

test('local read marker is previewed, actor-bound and never sends a provider receipt', async () => {
  const c = find('messages.mark_read');
  expect(c.moduleAction).toEqual(['message-center-conversations', 'view']);
  jest.mocked(callMcpApi).mockResolvedValueOnce({ status: 200, data: { id, channel: 'whatsapp', lastMessageAt: '2026-12-31T12:00:00Z', lastInboundAt: '2026-12-31T12:00:00Z', inboundMessageCount: '1', sourceDigest: 'b'.repeat(64) } });
  const p = await c.preview!('synthetic', { conversationId: id });
  expect(p.request).toEqual({ capability: c.name, method: 'POST', path: `/api/message-center/conversations/${id}/read`, body: { expectedSourceDigest: 'b'.repeat(64) }, write: true });
  expect(p.effects.join(' ')).toContain('No provider call');
  expect(c.input.safeParse({ conversationId: id, userId: 7 }).success).toBe(false);
  const first = c.intent!({ conversationId: id }, p);
  const next = c.intent!({ conversationId: id }, { ...p, before: { ...(p.before as object), lastMessageAt: '2026-12-31T12:01:00Z', lastInboundAt: '2026-12-31T12:01:00Z' } });
  expect(next).not.toEqual(first); // A later incoming message is a new legitimate read action.
  expect(c.intent!({ conversationId: id }, { ...p, before: { ...(p.before as object), inboundMessageCount: '2' } })).not.toEqual(first);
});
