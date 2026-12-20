jest.mock('../../services/getYourGuideIntegrationService.js', () => ({ ingestGetYourGuidePayload: jest.fn(), getGetYourGuideAvailabilities: jest.fn(), fetchGetYourGuideBooking: jest.fn() }));
jest.mock('../../services/getYourGuideFeatureService.js', () => ({ getGygProductList: jest.fn(), getGygProductDetails: jest.fn(), getGygPricingCategories: jest.fn(), getGygAddons: jest.fn(), getGygCertificationAddons: jest.fn(), recordGygNotification: jest.fn() }));
jest.mock('../../services/configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
import express from 'express';
import request from 'supertest';
import router from '../../routes/getYourGuideRoutes.js';
import { getConfigValue, refreshConfigCacheKeys } from '../../services/configService.js';
import { ingestGetYourGuidePayload, getGetYourGuideAvailabilities } from '../../services/getYourGuideIntegrationService.js';
import HttpError from '../../errors/HttpError.js';
import { getGygProductList, getGygProductDetails, getGygPricingCategories, getGygAddons, getGygCertificationAddons, recordGygNotification } from '../../services/getYourGuideFeatureService.js';

const app = express(); app.use(express.json()); app.use('/api/gyg', router);
beforeEach(() => {
  jest.resetAllMocks();
  (getConfigValue as jest.Mock).mockImplementation(key => key.includes('USERNAME') ? (key.includes('TEST') ? 'sandbox' : 'live') : (key.includes('TEST') ? 'sandbox-secret' : 'live-secret'));
});

it('rejects missing and invalid Basic credentials with the provider error shape', async () => {
  for (const auth of ['', 'Basic '+Buffer.from('wrong:wrong').toString('base64')]) {
    const r = await request(app).get('/api/gyg/1/get-availabilities/').set('Authorization', auth);
    expect(r.status).toBe(401); expect(r.body.errorCode).toBe('AUTHORIZATION_FAILURE');
  }
  expect(getGetYourGuideAvailabilities).not.toHaveBeenCalled();
});
it('returns persisted expiry and an identical scanner-compatible collective QR ticket', async () => {
  (ingestGetYourGuidePayload as jest.Mock).mockResolvedValue({ reservationReference: 'res123', bookingReference: 'bk123', reservationExpiration: '2027-01-04T20:45:00+00:00' });
  const reserve = await request(app).post('/api/gyg/1/reserve/').auth('live', 'live-secret').send({ data: { gygBookingReference: 'GYG123' } });
  expect(reserve.body).toEqual({ data: { reservationReference: 'res123', reservationExpiration: '2027-01-04T20:45:00+00:00' } });
  const booked = await request(app).post('/api/gyg/1/book/').auth('live', 'live-secret').send({ data: { gygBookingReference: 'GYG123' } });
  expect(booked.body).toEqual({ data: { bookingReference: 'bk123', tickets: [{ category: 'COLLECTIVE', ticketCode: 'GYG123', ticketCodeType: 'QR_CODE' }] } });
});
it('sends sandbox requests to isolated storage and separates cart cancellations from booking cancellations', async () => {
  (ingestGetYourGuidePayload as jest.Mock).mockResolvedValue({});
  await request(app).post('/api/gyg/1/cancel-reservation/').auth('sandbox', 'sandbox-secret').send({ data: {} });
  expect(ingestGetYourGuidePayload).toHaveBeenLastCalledWith({ data: {} }, expect.objectContaining({ operation: 'cancel-reservation', mode: 'test' }));
  await request(app).post('/api/gyg/1/cancel-booking/').auth('live', 'live-secret').send({ data: {} });
  expect(ingestGetYourGuidePayload).toHaveBeenLastCalledWith({ data: {} }, expect.objectContaining({ operation: 'cancel', mode: 'prod' }));
});
it('refreshes credentials and refuses ambiguous shared credentials', async () => {
  (getConfigValue as jest.Mock).mockImplementation(key => key.includes('USERNAME') ? 'same' : 'same-password');
  const r = await request(app).get('/api/gyg/health').auth('same', 'same-password');
  expect(r.status).toBe(503); expect(r.body.errorMessage).toContain('distinct'); expect(refreshConfigCacheKeys).toHaveBeenCalled();
});
it('returns provider error codes without leaking an internal database error', async () => {
  (ingestGetYourGuidePayload as jest.Mock).mockRejectedValueOnce(new HttpError(400, 'Expired', { errorCode: 'INVALID_RESERVATION' }));
  const r = await request(app).post('/api/gyg/1/book/').auth('live', 'live-secret').send({ data: {} });
  expect(r.status).toBe(200); expect(r.body.errorCode).toBe('INVALID_RESERVATION');
  (ingestGetYourGuidePayload as jest.Mock).mockRejectedValueOnce(new Error('database connection private-details'));
  const failed = await request(app).post('/api/gyg/1/book/').auth('live', 'live-secret').send({ data: {} });
  expect(failed.body.errorCode).toBe('INTERNAL_SYSTEM_FAILURE'); expect(JSON.stringify(failed.body)).not.toContain('private-details');
});
it('authenticates every additional feature endpoint and propagates sandbox mode', async () => {
  for (const [path, fn] of [['suppliers/264786/products/', getGygProductList], ['products/28/', getGygProductDetails], ['products/28/pricing-categories/', getGygPricingCategories], ['products/28/addons/', getGygAddons]] as const) {
    expect((await request(app).get('/api/gyg/1/'+path)).status).toBe(401);
    (fn as jest.Mock).mockResolvedValue({ test: true });
    const r = await request(app).get('/api/gyg/1/'+path).auth('sandbox', 'sandbox-secret');
    expect(r.status).toBe(200); expect(r.body).toEqual({ data: { test: true } }); expect(fn).toHaveBeenLastCalledWith(path.includes('suppliers') ? '264786' : '28', 'test');
  }
  (recordGygNotification as jest.Mock).mockResolvedValue({});
  expect((await request(app).post('/api/gyg/1/notify/').send({ data: {} })).status).toBe(401);
  expect((await request(app).post('/api/gyg/1/notify/').auth('sandbox', 'sandbox-secret').send({ data: {} })).body).toEqual({ data: {} });
  expect(recordGygNotification).toHaveBeenLastCalledWith({ data: {} }, 'test');
  expect((await request(app).post('/api/gyg/1/products/28/addons/').auth('sandbox', 'sandbox-secret')).body).toEqual({ data: { test: true } });
});
it('keeps the certification namespace authenticated and read-only with either existing credential pair', async () => {
  const path = '/api/gyg/certification/1/products/28/addons/';
  expect((await request(app).post(path)).status).toBe(401);
  (getGygCertificationAddons as jest.Mock).mockResolvedValue({ addons: [{ addonDescription: 'KTK T-shirt' }] });
  for (const [user, password] of [['live', 'live-secret'], ['sandbox', 'sandbox-secret']]) {
    expect((await request(app).post(path).auth(user, password)).body).toEqual({ data: { addons: [{ addonDescription: 'KTK T-shirt' }] } });
    expect((await request(app).get(path).auth(user, password)).status).toBe(200);
    for (const operation of ['book', 'reserve', 'cancel-booking', 'cancel-reservation', 'notify']) {
      expect((await request(app).post('/api/gyg/certification/1/'+operation+'/').auth(user, password).send({ data: {} })).status).toBe(404);
    }
  }
  expect(getGygAddons).not.toHaveBeenCalled(); expect(ingestGetYourGuidePayload).not.toHaveBeenCalled(); expect(recordGygNotification).not.toHaveBeenCalled();
});
