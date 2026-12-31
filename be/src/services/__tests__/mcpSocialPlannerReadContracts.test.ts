jest.mock('../mcp/gateway.js', () => ({ callMcpApi: jest.fn() }));
import { z } from 'zod';
import { socialPlannerReadCapabilities } from '../mcp/socialPlannerReadCapabilities.js';
const find = (name: string) => socialPlannerReadCapabilities.find(c => c.name === name)!;
test('all planner contracts are native read-only metadata with current page/module authority', () => {
  expect(socialPlannerReadCapabilities).toHaveLength(5);
  for (const c of socialPlannerReadCapabilities) {
    expect(c.risk).toBe('read'); expect(c.pageAnyOf).toEqual(['social-media']); expect(c.preview).toBeUndefined();
    expect(() => z.toJSONSchema(c.input)).not.toThrow();
    expect(c.moduleAction).toEqual(['social-media-content', c.name.endsWith('contributors') ? 'update' : 'view']);
  }
  expect(find('social_planner.contributors').roles).toEqual(['admin','owner','manager']);
});
test('planner pages preserve archive/stage/search choices and always request bounded pagination', () => {
  const request = find('social_planner.content').request!({ search: 'pub crawl', status: 'published', includeArchived: true, platform: 'instagram', limit: 2 });
  expect(request.write).toBe(false); expect(request.method).toBe('GET');
  const url = new URL(request.path, 'https://example.invalid');
  expect(url.pathname).toBe('/api/social-media/content'); expect(url.searchParams.get('offset')).toBe('0');
  expect(url.searchParams.get('limit')).toBe('2'); expect(url.searchParams.get('search')).toBe('pub crawl');
  expect(url.searchParams.get('includeArchived')).toBe('true');
  const summary = new URL(find('social_planner.content_summary').request!({ search: 'pub crawl' }).path, 'https://example.invalid');
  expect(summary.searchParams.get('summaryOnly')).toBe('true');
  expect(summary.searchParams.has('limit')).toBe(false);
});
test('planner inputs accept only fixed metadata routes and existing business filter fields', () => {
  const c = find('social_planner.content');
  for (const extra of [{ url: 'https://example.invalid' }, { write: true }, { limit: 201 }, { offset: -1 }, { status: 'payroll' }])
    expect(c.input.safeParse(extra).success).toBe(false);
  expect(find('social_planner.content_details').request!({ id: 8 })).toMatchObject({ method: 'GET', path: '/api/social-media/content/8', write: false });
  expect(find('social_planner.selectable_content').input.safeParse({ includeArchived: true }).success).toBe(false);
});
