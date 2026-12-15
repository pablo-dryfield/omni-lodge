import express from 'express';
import request from 'supertest';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest';
import { enforceExternalPortalApiBoundary } from '../externalPortalApiBoundary';

const setup = (role: string) => {
  const app = express();
  const handler = jest.fn((_req, res) => res.json({ reached: true }));
  app.use((req, res, next) => {
    (req as AuthenticatedRequest).authContext = { id: 7, roleSlug: role } as AuthenticatedRequest['authContext'];
    if (enforceExternalPortalApiBoundary(req as AuthenticatedRequest, res)) next();
  });
  app.use(handler);
  return { app, handler };
};

describe.each(['affiliate', 'partner'])('external %s API boundary', role => {
  it.each(['/api/counters', '/api/bookings', '/api/marketing/overview', '/api/venueNumbers', '/api/channelNumbers',
    '/api/social-media', '/api/message-center/conversations', '/api/notifications', '/api/users', '/api/users/7',
    '/api/config', '/api/finance/accounts', '/api/partners-extra', '/api/required-actions/actions'])('blocks internal read %s before its data handler', async path => {
    const { app, handler } = setup(role);
    const res = await request(app).get(path);
    expect(res.status).toBe(403);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(handler).not.toHaveBeenCalled();
  });
  it.each(['/api/counters/1', '/api/bookings/1', '/api/required-actions/actions', '/api/notifications/read-all'])('blocks crafted internal writes to %s', async path => {
    const { app, handler } = setup(role);
    expect((await request(app).post(path).send({ partnerId: 9 })).status).toBe(403);
    expect(handler).not.toHaveBeenCalled();
  });
  it.each(['/api/session', '/api/session/account', '/api/session/profile-photo', '/api/accessControl/me', '/api/partners/9/overview',
    '/api/affiliates/links?userId=7', '/api/required-actions/me'])('preserves guarded portal/session endpoint %s', async path => {
    const { app, handler } = setup(role);
    expect((await request(app).get(path)).status).toBe(200);
    expect(handler).toHaveBeenCalledTimes(1);
  });
  it('does not allow a query parameter to turn an internal route into a portal route', async () => {
    const { app } = setup(role);
    expect((await request(app).get('/api/counters?path=/api/partners/9')).status).toBe(403);
  });
  it('allows the restricted self-account update route while keeping the user directory blocked', async () => {
    const { app } = setup(role);
    expect((await request(app).put('/api/session/account')).status).toBe(200);
    expect((await request(app).put('/api/users/7')).status).toBe(403);
  });
});

it.each(['owner', 'admin', 'manager', 'assistant-manager', 'guide'])('retains the existing staff authorization chain for %s', async role => {
  const { app, handler } = setup(role);
  expect((await request(app).get('/api/counters')).status).toBe(200);
  expect(handler).toHaveBeenCalledTimes(1);
});
