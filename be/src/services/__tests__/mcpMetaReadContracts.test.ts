import { metaReadCapabilities } from '../mcp/metaReadCapabilities';
jest.mock('../../config/database.js', () => ({ __esModule: true, default: {} }));
const find = (name: string) => metaReadCapabilities.find(cap => cap.name === name)!;
const operationId = 'c0d0f49c-a465-47d3-8efc-b06b77d42b03', eventId = 'a'.repeat(64);

test('Meta read surfaces inherit native page, module and company-management gates', () => {
  expect(metaReadCapabilities).toHaveLength(7);
  for (const cap of metaReadCapabilities) {
    expect(cap.risk).toBe('read'); expect(cap.roles).toEqual(['admin', 'owner']);
    expect(cap.pageAnyOf).toEqual(['social-media']); expect(cap.moduleActions).toEqual([['meta-api-control', 'view']]);
  }
});

test('all Meta reads compile fixed GETs and reject caller authority, credentials or arbitrary operations', () => {
  const cases: Array<[string, Record<string, unknown>]> = [ ['meta.status', {}], ['meta.resources', { feature: 'pages', assetId: '12345', credential: 'page' }],
    ['meta.operations', { page: 1, limit: 25, direction: 'desc' }], ['meta.operation', { operationId }], ['meta.webhooks', { page: 1, limit: 25 }],
    ['meta.webhook', { eventId }], ['meta.gallery_cache_plan', { environment: 'production' }] ];
  for (const [name, input] of cases) {
    const cap = find(name), request = cap.request!(input);
    expect(request.method).toBe('GET'); expect(request.write).toBe(false); expect(request.path.startsWith('/api/meta-api/')).toBe(true);
    for (const extra of [{ accessToken: 'forged' }, { actorId: 1 }, { confirmed: true }, { method: 'POST' }, { body: { message: 'publish' } }, { url: 'https://other.invalid' }, { sql: 'SELECT 1' }]) expect(cap.input.safeParse({ ...input, ...extra }).success).toBe(false);
  }
});

test('native history filters, pagination and credential selection remain explicit and bounded', () => {
  expect(find('meta.operations').request!({ page: 2, limit: 10, feature: 'threads', status: 'uncertain', search: 'replies', direction: 'asc' }).path)
    .toBe('/api/meta-api/operations?page=2&limit=10&feature=threads&status=uncertain&search=replies&direction=asc');
  for (const input of [{ page: 0 }, { limit: 101 }, { status: 'succeeded' }, { feature: 'arbitrary-graph' }]) expect(find('meta.operations').input.safeParse(input).success).toBe(false);
  for (const assetId of ['https://graph.facebook.com/me', '../me', '123/permissions']) expect(find('meta.resources').input.safeParse({ feature: 'pages', assetId }).success).toBe(false);
  expect(find('meta.resources').input.safeParse({ feature: 'threads', assetId: 'me' }).success).toBe(true);
  expect(find('meta.operation').input.safeParse({ operationId: eventId }).success).toBe(false);
  expect(find('meta.webhook').input.safeParse({ eventId: operationId }).success).toBe(false);
});
