jest.mock('../mcp/gateway.js', () => ({ callMcpApi: jest.fn() }));
import { z } from 'zod';
import { socialPlannerStageCapabilities } from '../mcp/socialPlannerStageCapabilities.js';
import { callMcpApi } from '../mcp/gateway.js';
import { assertUnpublishedSocialMediaStage, prepareSocialMediaPlan, prepareSocialMediaProduction } from '../socialMediaStagePreparation.js';

const find = (name: string) => socialPlannerStageCapabilities.find(c => c.name === name)!;
beforeEach(() => jest.clearAllMocks());

test('stage actions use native update authority, exact routes and transactional recovery', () => {
  expect(socialPlannerStageCapabilities).toHaveLength(2);
  for (const c of socialPlannerStageCapabilities) {
    expect(c.pageAnyOf).toEqual(['social-media']);
    expect(c.moduleAction).toEqual(['social-media-content', 'update']);
    expect(c.recovery).toBe('transactional-database-receipt-v1');
    expect(() => z.toJSONSchema(c.input)).not.toThrow();
    expect(c.input.safeParse({ id: 8, reason: 'Reviewed stage', producedBy: 9 }).success).toBe(false);
  }
});

test('plan preview binds a real native planning date and exact source revision', async () => {
  const c = find('social_planner.plan'), input = { id: 8, scheduledDate: '2026-12-31', reason: 'Reviewed planning date' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before: { id: 8, status: 'idea' }, proposed: { status: 'planned', scheduledAt: input.scheduledDate }, recordDigest: 'a'.repeat(64), previewOnly: true, persistedContent: false, effects: [] } });
  const p = await c.preview!('synthetic', input);
  expect(callMcpApi).toHaveBeenCalledWith('synthetic', expect.objectContaining({ write: false, body: { mode: 'plan', id: 8, scheduledDate: input.scheduledDate } }));
  expect(p.request).toMatchObject({ method: 'POST', path: '/api/social-media/content/8/plan', write: true,
    body: { scheduledDate: input.scheduledDate, expectedRecordDigest: 'a'.repeat(64), mcpReason: input.reason } });
  expect(c.input.safeParse({ ...input, scheduledDate: '2026-02-30' }).success).toBe(false);
});

test('production uses the authenticated actor and save clock, without accepting attribution or clock inputs', async () => {
  const c = find('social_planner.start_production'), input = { id: 8, reason: 'Reviewed production start' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before: { id: 8, status: 'planned' }, proposed: { status: 'in_production', producedBy: 3, productionStartedAtGeneratedAtSave: true }, recordDigest: 'b'.repeat(64), previewOnly: true, persistedContent: false, effects: [] } });
  const p = await c.preview!('synthetic', input);
  expect(p.request).toMatchObject({ method: 'POST', path: '/api/social-media/content/8/start-production', body: { expectedRecordDigest: 'b'.repeat(64), mcpReason: input.reason } });
  expect(p.request.body).not.toHaveProperty('producedBy');
  expect(p.request.body).not.toHaveProperty('productionStartedAt');
  expect(c.intent!(input, p)).toEqual(c.intent!({ ...input, reason: 'Another reason' }, p));
  for (const extra of [{ producedBy: 1 }, { productionStartedAt: '2026-01-01' }, { status: 'published' }]) expect(c.input.safeParse({ ...input, ...extra }).success).toBe(false);
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 409, data: {} });
  await expect(c.preview!('synthetic', input)).rejects.toMatchObject({ status: 409 });
});

test('shared preparation preserves native planning and production restrictions', () => {
  const idea = { status: 'idea' as const, scheduledAt: null, onVideoCaptions: 'Caption', platformCaption: 'Platform caption', hashtags: ['krakow'] };
  expect(prepareSocialMediaPlan(idea, '2026-12-31')).toEqual({ values: { status: 'planned', scheduledAt: '2026-12-31' }, syncPublishedTask: false });
  expect(() => prepareSocialMediaPlan({ ...idea, hashtags: [] }, '2026-12-31')).toThrow('hashtags');
  expect(prepareSocialMediaPlan({ ...idea, status: 'published' }, '2026-12-31').syncPublishedTask).toBe(true);
  expect(() => assertUnpublishedSocialMediaStage({ status: 'planned', publishedAt: null, publishedTaskLogId: 7 })).toThrow('separate published-content');
  expect(() => prepareSocialMediaProduction(idea, new Date())).toThrow('Only planned');
  const clock = new Date('2026-12-31T12:00:00Z');
  expect(prepareSocialMediaProduction({ status: 'planned' }, clock)).toEqual({ status: 'in_production', productionStartedAt: clock });
  expect(prepareSocialMediaProduction({ status: 'in_production' }, clock)).toBeNull();
});
