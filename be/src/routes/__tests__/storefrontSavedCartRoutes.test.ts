import express from 'express';
import request from 'supertest';
let mockAllowed = false;
const mockHandler = jest.fn((_req: unknown, res: any) => res.status(200).json({ ok: true }));
jest.mock('../../middleware/authMiddleware.js', () => ({ __esModule: true, default: (_req: unknown, _res: unknown, next: () => void) => next() }));
jest.mock('../../middleware/authorizationMiddleware.js', () => ({ authorizeModuleAction: (_module: string, action: string) =>
  (_req: unknown, res: any, next: () => void) => mockAllowed ? next() : res.status(403).json({ action }) }));
jest.mock('../../controllers/storefrontSavedCartController.js', () => ({
  createSavedCart: (...args: unknown[]) => mockHandler(...args as [any, any]),
  disableSavedCart: (...args: unknown[]) => mockHandler(...args as [any, any]),
  listSavedCarts: (...args: unknown[]) => mockHandler(...args as [any, any]),
  previewSavedCart: (...args: unknown[]) => mockHandler(...args as [any, any]),
  findUpgradeBookings: (...args: unknown[]) => mockHandler(...args as [any, any]),
  getPreparedUpgradeReview: (...args: unknown[]) => mockHandler(...args as [any, any]),
  confirmPreparedUpgradeReview: (...args: unknown[]) => mockHandler(...args as [any, any]),
}));
import routes from '../storefrontSavedCartRoutes';
const app = express(); app.use(express.json(), routes);
beforeEach(() => { mockAllowed = false; mockHandler.mockClear(); });
it.each([
  ['get', '/', 'view'], ['post', '/preview', 'create'], ['post', '/', 'create'], ['patch', '/prepared/disable', 'update'],
  ['get', '/upgrade-bookings?search=10', 'update'], ['get', '/prepared/upgrade-review', 'update'], ['post', '/prepared/upgrade-review', 'update'],
])('denies %s %s without the matching %s permission before accessing or changing a prepared price', async (method, path, action) => {
  const res = await (request(app) as any)[method](path).send({ amountBeforeDiscountOverride: 0.01 });
  expect(res.status).toBe(403); expect(res.body.action).toBe(action); expect(mockHandler).not.toHaveBeenCalled();
});
it('permits the authorized booking creator to use the prepared pricing endpoint', async () => {
  mockAllowed = true;
  const res = await request(app).post('/').send({ amountBeforeDiscountOverride: 500 });
  expect(res.status).toBe(200); expect(mockHandler).toHaveBeenCalledTimes(1);
});
