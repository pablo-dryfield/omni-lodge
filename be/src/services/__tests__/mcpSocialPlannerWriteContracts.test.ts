jest.mock('../mcp/gateway.js', () => ({ callMcpApi: jest.fn() }));
import { z } from 'zod';
import { socialPlannerWriteCapabilities } from '../mcp/socialPlannerWriteCapabilities.js';
import { callMcpApi } from '../mcp/gateway.js';
const find = (name: string) => socialPlannerWriteCapabilities.find(c => c.name === name)!;
beforeEach(() => jest.clearAllMocks());
test('planner writes declare exact native authority, atomic recovery and fixed routes', () => {
  expect(socialPlannerWriteCapabilities).toHaveLength(4);
  for (const c of socialPlannerWriteCapabilities) {
    expect(c.pageAnyOf).toEqual(['social-media']); expect(() => z.toJSONSchema(c.input)).not.toThrow();
    if (c.risk !== 'read') expect(c.recovery).toBe('transactional-database-receipt-v1');
  }
  expect(find('social_planner.archive').moduleAction).toEqual(['social-media-content','delete']);
  expect(find('social_planner.update_brief').moduleAction).toEqual(['social-media-content','update']);
});
test('brief inputs exclude publication, attribution, private locators and thumbnail replacement', () => {
  const c = find('social_planner.update_brief');
  for (const field of ['status','publishedBy','producedBy','scheduledAt','publishedAt','thumbnailUrl','thumbnailDriveFileId','platformLinks'])
    expect(c.input.safeParse({ id: 8, changes: { [field]: 'forged' }, reason: 'Synthetic rejection' }).success).toBe(false);
  expect(c.input.safeParse({ id: 8, changes: {}, reason: 'Synthetic rejection' }).success).toBe(false);
});
test('creation review binds its stable UUID and normalized intent without model-selectable workflow flags', async () => {
  const c = find('social_planner.create'), data = { title: 'Synthetic idea', idea: 'Synthetic brief' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before: null, proposed: { ...data, status: 'idea' }, recordDigest: null, previewOnly: true, persistedContent: false, effects: [] } });
  const input = { draftId: '4d8495d2-7674-4a14-8504-32dc251f8749', data, reason: 'Synthetic reviewed creation' };
  const p = await c.preview!('synthetic', input);
  expect(p.request).toMatchObject({ method: 'POST', path: '/api/social-media/content', write: true,
    body: { ...data, mcpDraftId: input.draftId, mcpReason: input.reason } });
  expect(c.intent!(input,p)).toEqual(c.intent!({ ...input, draftId: 'f33632e5-8432-4f90-bd7a-43a773717e77', reason: 'Another reason' },p));
  expect(c.input.safeParse({ ...input, data: { ...data, status: 'published' } }).success).toBe(false);
});
test('native revisions remain required and a refused preview cannot create an executable request', async () => {
  const c = find('social_planner.archive');
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before: { id: 8 }, proposed: { id: 8, status: 'archived' }, recordDigest: 'a'.repeat(64), previewOnly: true, persistedContent: false, effects: [] } });
  expect((await c.preview!('synthetic',{ id: 8, reason: 'Synthetic archive' })).request).toMatchObject({ method: 'DELETE', path: '/api/social-media/content/8', body: { expectedRecordDigest: 'a'.repeat(64) } });
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 409, data: {} });
  await expect(c.preview!('synthetic',{ id: 8, reason: 'Synthetic archive' })).rejects.toMatchObject({ status: 409 });
});
