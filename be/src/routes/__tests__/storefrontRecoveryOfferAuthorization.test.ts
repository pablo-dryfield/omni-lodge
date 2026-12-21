import express, { type Response } from 'express';
import request from 'supertest';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest';

jest.mock('../../middleware/authMiddleware.js', () => ({ __esModule: true, default: (req: AuthenticatedRequest, res: Response, next: () => void) => {
  const role = req.header('x-test-role');
  if (!role) { res.status(401).send(); return; }
  req.authContext = { id: 9, userTypeId: 2, roleSlug: role }; next();
} }));
jest.mock('../../services/productScopeService.js', () => ({ getAllowedProductTypeIds: async (req: AuthenticatedRequest) => req.header('x-test-scoped') ? [1] : null }));
jest.mock('../../services/messageCenter/access.js', () => ({ assertMessageAccess: jest.fn(async () => {}) }));
jest.mock('../../services/storefrontCartFollowupService.js', () => ({
  previewCartFollowup: jest.fn(async () => ({ subject: 'Preview' })),
  cartFollowupHistory: jest.fn(async () => ({ deliveries: [], total: 0 })),
  cartFollowupSentPreview: jest.fn(async () => ({ subject: 'Saved preview' })),
  sendCartFollowup: jest.fn(async () => ({ status: 'sent' })),
}));
jest.mock('../../controllers/storefrontOngoingCartController.js', () => {
  const respond = (_req: unknown, res: Response) => res.status(204).send();
  return { dismissOngoingCart: respond, getOngoingCartActivity: respond, listOngoingCarts: respond, listRecoveredCarts: respond,
    previewOngoingCartRecoveryEmail: respond, sendOngoingCartRecoveryEmail: respond,
    listRecoveryCoupons: jest.fn(respond), updateCartRecoveryOffer: jest.fn(respond) };
});
import routes from '../storefrontOngoingCartRoutes';
import { updateCartRecoveryOffer } from '../../controllers/storefrontOngoingCartController';
import { sendCartFollowup } from '../../services/storefrontCartFollowupService';
import { assertMessageAccess } from '../../services/messageCenter/access';
import HttpError from '../../errors/HttpError';
const app = express(); app.use(express.json()); app.use('/carts', routes);
beforeEach(() => jest.clearAllMocks());
it('requires authentication for recovery offer changes', async () => {
  expect((await request(app).put('/carts/cart-id/recovery-offer').send({ mode: 'none' })).status).toBe(401);
  expect(updateCartRecoveryOffer).not.toHaveBeenCalled();
});
it.each(['guide', 'volunteer', 'assistant-manager', 'food-tour-owner'])('denies coupon overrides to %s', async role => {
  expect((await request(app).put('/carts/cart-id/recovery-offer').set('x-test-role', role).send({ mode: 'coupon', promotionId: 1 })).status).toBe(403);
  expect((await request(app).get('/carts/recovery-coupons').set('x-test-role', role)).status).toBe(403);
  expect(updateCartRecoveryOffer).not.toHaveBeenCalled();
});
it.each(['admin', 'owner', 'manager'])('allows %s to manage recovery offers', async role => {
  expect((await request(app).put('/carts/cart-id/recovery-offer').set('x-test-role', role).send({ mode: 'none' })).status).toBe(204);
  expect((await request(app).get('/carts/recovery-coupons').set('x-test-role', role)).status).toBe(204);
});
it.each(['manager', 'assistant-manager', 'guide', 'affiliate', 'partner'])('restricts global personal follow-up actions for %s', async role => {
  expect((await request(app).get('/carts/followups').set('x-test-role', role)).status).toBe(403);
  expect((await request(app).get('/carts/cart-id/followup-preview').set('x-test-role', role)).status).toBe(403);
  expect((await request(app).post('/carts/followups/send').set('x-test-role', role).send({ carts: [] })).status).toBe(403);
  expect(sendCartFollowup).not.toHaveBeenCalled();
});
it('denies a product-scoped administrator access to company-wide follow-up history', async () => {
  expect((await request(app).get('/carts/followups').set('x-test-role', 'admin').set('x-test-scoped', 'true')).status).toBe(403);
});
it.each([403, 503])('stops the entire manual batch when the initiating operator fails Message Center access (%i)', async status => {
  const carts = ['1', '2'].map(id => ({
    publicId: '00000000-0000-4000-8000-00000000000' + id, version: 'a'.repeat(64), code: 'TEST' + id,
  }));
  jest.mocked(assertMessageAccess).mockRejectedValueOnce(new HttpError(status, 'Unavailable'));
  await request(app).post('/carts/followups/send').set('x-test-role', 'admin').send({ carts }).expect(status);
  expect(assertMessageAccess).toHaveBeenCalledWith(
    expect.objectContaining({ authContext: expect.objectContaining({ id: 9, roleSlug: 'admin' }) }), 'create',
  );
  expect(sendCartFollowup).not.toHaveBeenCalled();
});
it('requires valid, distinct reviewed cart previews before sending a selected batch', async () => {
  expect((await request(app).post('/carts/followups/send').set('x-test-role', 'admin').send({ carts: [] })).status).toBe(400);
  expect(sendCartFollowup).not.toHaveBeenCalled();
  const cart = { publicId: '00000000-0000-4000-8000-000000000001', version: 'a'.repeat(64), code: 'PABLO-DISCOUNT' };
  expect((await request(app).post('/carts/followups/send').set('x-test-role', 'owner').send({ carts: [cart, cart] })).status).toBe(400);
  expect((await request(app).post('/carts/followups/send').set('x-test-role', 'owner').send({ carts: [cart] })).status).toBe(200);
  expect(assertMessageAccess).toHaveBeenLastCalledWith(
    expect.objectContaining({ authContext: expect.objectContaining({ id: 9, roleSlug: 'owner' }) }), 'create',
  );
  expect(sendCartFollowup).toHaveBeenCalledTimes(1);
  expect(sendCartFollowup).toHaveBeenCalledWith(cart.publicId, cart);
});
