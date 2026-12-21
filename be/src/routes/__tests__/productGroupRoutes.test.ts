import express from 'express';
import request from 'supertest';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import { getAllowedProductTypeIds } from '../../services/productScopeService.js';
import { hasModuleActionPermission } from '../../middleware/authorizationMiddleware.js';
import database from '../../config/database.js';
import adminGroups, { listStorefrontProductGroups } from '../productGroupRoutes.js';

jest.mock('../../config/database.js', () => ({
  __esModule: true, default: { query: jest.fn(), transaction: (run: () => Promise<unknown>) => run() },
}));
jest.mock('../../services/productScopeService.js', () => ({ getAllowedProductTypeIds: jest.fn() }));
jest.mock('../../middleware/authorizationMiddleware.js', () => ({ hasModuleActionPermission: jest.fn() }));
jest.mock('../../middleware/authMiddleware.js', () => ({
  __esModule: true, default: (req: AuthenticatedRequest, res: express.Response, next: express.NextFunction) => {
    if (!req.get('actor')) { res.sendStatus(401); return; }
    req.authContext = { id: 21, userTypeId: 1, roleSlug: 'owner' };
    next();
  },
}));

const app = express();
app.use(express.json());
const path = '/api/product-groups';
const publicPath = '/api/storefront/product-groups';
app.use(path, adminGroups);
app.get(publicPath, listStorefrontProductGroups);
const group = { key: 'recommended', name: 'Recommended', productIds: [48, 34], enabled: true };
const legacy = {
  groups: [group, { key: 'draft', name: 'Draft', enabled: false, productIds: [34] }],
  successRules: [], defaultGroupKey: group.key, version: 1,
};
const emailEditor = {
  ...legacy, emailDefaultGroupKey: group.key,
  emailRules: [{ minGuests: 3, maxGuests: null, groupKey: group.key }],
};
const config = { ...emailEditor, successPromotionId: 61, emailPromotionId: 74 };
const members = [{ id: 34 }, { id: 48 }];
const query = database.query as jest.Mock;
const permissions = hasModuleActionPermission as jest.Mock;
const scope = getAllowedProductTypeIds as jest.Mock;

beforeEach(() => {
  jest.resetAllMocks();
  permissions.mockResolvedValue(true);
  scope.mockResolvedValue(null);
});

test('rejects anonymous, product-scoped and unauthorized administration without reading group data', async () => {
  await request(app).get(path).expect(401);
  await request(app).put(path).send(config).expect(401);
  scope.mockResolvedValue([]);
  await request(app).get(path).set('actor', '1').expect(403);
  scope.mockResolvedValue([1]);
  await request(app).put(path).set('actor', '1').send(config).expect(403);
  scope.mockResolvedValue(null);
  permissions.mockResolvedValue(false);
  await request(app).get(path).set('actor', '1').expect(403);
  await request(app).put(path).set('actor', '1').send(config).expect(403);
  expect(query).not.toHaveBeenCalled();
});

test('private views include disabled groups, public reads filter inactive products and drafts', async () => {
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce([config]).mockResolvedValueOnce([{ id: 34 }]);
  await request(app).get(path).set('actor', '1').expect('Cache-Control', 'private, no-store').expect(200, config);
  expect(permissions).toHaveBeenCalledWith(expect.anything(), 'product-catalog', 'view');
  await request(app).get(publicPath).expect('Cache-Control', 'no-store').expect(200, {
    ...legacy, groups: [{ ...group, productIds: [34] }],
  });
  expect(permissions).toHaveBeenCalledTimes(1);
});

test('authorizes updates, records the authenticated actor and refuses stale versions', async () => {
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce(members).mockResolvedValueOnce([{ version: 2 }]);
  await request(app).put(path).set('actor', '1').send(config).expect(200, { ...config, version: 2 });
  expect(permissions).toHaveBeenCalledWith(expect.anything(), 'product-catalog', 'update');
  const [version, groups, rules, key, actor, emailRules, emailKey, successId, emailId] = query.mock.calls[2][1].bind;
  expect([version, JSON.parse(groups), JSON.parse(rules), key, actor, JSON.parse(emailRules), emailKey, successId, emailId])
    .toEqual([1, config.groups, [], group.key, 21, config.emailRules, config.emailDefaultGroupKey, 61, 74]);
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce(members).mockResolvedValueOnce([]);
  await request(app).put(path).set('actor', '1').send(config).expect(409);
});

test('legacy saves preserve the current email rules and default, rejecting stale or destructive edits', async () => {
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce([{ id: 48 }, { id: 34 }]).mockResolvedValueOnce([{ version: 2 }]);
  await request(app).put(path).set('actor', '1').send({ ...legacy, defaultGroupKey: null })
    .expect(200, { ...config, defaultGroupKey: null, version: 2 });
  expect(query.mock.calls[2][1].bind.slice(5)).toEqual([JSON.stringify(config.emailRules), config.emailDefaultGroupKey, 61, 74]);
  query.mockResolvedValueOnce([config]);
  await request(app).put(path).set('actor', '1').send({ ...legacy, defaultGroupKey: null, groups: [] }).expect(400);
  query.mockResolvedValueOnce([{ ...config, version: 2 }]);
  await request(app).put(path).set('actor', '1').send(legacy).expect(409);
  expect(query).toHaveBeenCalledTimes(5);
});

test.each([legacy, emailEditor, config])('product-only editors can preserve both promotion references %#', async settings => {
  permissions.mockImplementation(async (_req, module) => module === 'product-catalog');
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce(members).mockResolvedValueOnce([{ version: 2 }]);
  await request(app).put(path).set('actor', '1').send(settings).expect(200, { ...config, version: 2 });
  expect(query.mock.calls[2][1].bind.slice(-2)).toEqual([61, 74]);
  expect(query.mock.calls.some(([sql]) => sql.includes('FROM storefront_promotions'))).toBe(false);
});

test.each([{ successPromotionId: 87 }, { emailPromotionId: 87 }, { emailPromotionId: null }])(
  'promotion permission is required before assigning or clearing either placement %#', async patch => {
    permissions.mockImplementation(async (_req, module) => module === 'product-catalog');
    query.mockResolvedValueOnce([config]);
    await request(app).put(path).set('actor', '1').send({ ...config, ...patch }).expect(403);
    expect(permissions).toHaveBeenCalledWith(expect.anything(), 'storefront-promotion-management', 'view');
    expect(query).toHaveBeenCalledTimes(1);
  });

test('only new promotion references are checked, shared promotion IDs are read once and clearing is independent', async () => {
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce([{ id: 87 }])
    .mockResolvedValueOnce(members).mockResolvedValueOnce([{ version: 2 }]);
  const both = { ...config, successPromotionId: 87, emailPromotionId: 87 };
  await request(app).put(path).set('actor', '1').send(both).expect(200, { ...both, version: 2 });
  expect(query.mock.calls[1][0]).toMatch(/SELECT id FROM storefront_promotions .* FOR KEY SHARE/);
  expect(query.mock.calls[1][1].bind).toEqual([[87]]);
  query.mockResolvedValueOnce([{ ...both, version: 2 }]).mockResolvedValueOnce(members).mockResolvedValueOnce([{ version: 3 }]);
  const cleared = { ...both, emailPromotionId: null, version: 2 };
  await request(app).put(path).set('actor', '1').send(cleared).expect(200, { ...cleared, version: 3 });
  expect(query.mock.calls[6][1].bind.slice(-2)).toEqual([87, null]);
});

test('a missing newly selected promotion rejects the whole assignment without inserting a revision', async () => {
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce([]);
  await request(app).put(path).set('actor', '1').send({ ...config, successPromotionId: 87 }).expect(400);
  expect(query.mock.calls[1][1].bind).toEqual([[87]]);
  expect(query).toHaveBeenCalledTimes(2);
});

test.each(['successPromotionId', 'emailPromotionId'])('excludes personal recovery codes at %s assignment', async field => {
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce([]);
  await request(app).put(path).set('actor', '1').send({ ...config, [field]: 87 }).expect(400);
  expect(query.mock.calls[1][0]).toContain("NOT jsonb_exists(COALESCE(metadata, '{}'::jsonb), 'cartFollowup')");
  expect(query.mock.calls[1][1].bind).toEqual([[87]]);
  expect(query).toHaveBeenCalledTimes(2);
});

test('invalid input, missing products and storage failures do not save or leak server details', async () => {
  await request(app).put(path).set('actor', '1').send({ ...config, createdBy: 8 }).expect(400);
  query.mockResolvedValueOnce([config]).mockResolvedValueOnce([{ id: 48 }]);
  await request(app).put(path).set('actor', '1').send(config).expect(400);
  expect(query).toHaveBeenCalledTimes(2);
  query.mockRejectedValue(new Error('private database details'));
  const response = await request(app).get(publicPath).expect(503);
  expect(response.text).not.toContain('private database details');
});
