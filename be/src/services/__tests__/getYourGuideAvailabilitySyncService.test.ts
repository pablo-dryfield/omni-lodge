jest.mock('../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../getYourGuideIntegrationService.js', () => ({ getGygMappings: jest.fn(), getGetYourGuideAvailabilities: jest.fn() }));
jest.mock('../getYourGuideOutboundService.js', () => ({ notifyAvailabilityUpdate: jest.fn() }));
import database from '../../config/database.js';
import { getConfigValue } from '../configService.js';
import { getGygMappings, getGetYourGuideAvailabilities } from '../getYourGuideIntegrationService.js';
import { notifyAvailabilityUpdate } from '../getYourGuideOutboundService.js';
import { processGygAvailabilityChanges } from '../getYourGuideAvailabilitySyncService.js';
import HttpError from '../../errors/HttpError.js';
const change = { external_product_id: '28', scope_date: '2027-01-04', times: ['18:00', '21:00'], revision: '7', attempts: 0 };
beforeEach(() => {
  jest.resetAllMocks(); delete process.env.DISABLE_BACKGROUND_JOBS;
  (getConfigValue as jest.Mock).mockImplementation(key => key === 'GYG_API_AVAILABILITY_PUSH_ENABLED' ? true : key.includes('BATCH') ? 1 : 'Europe/Warsaw');
  (getGygMappings as jest.Mock).mockResolvedValue([{ externalProductId: '28', startTimes: ['21:00'] }]);
  (database.query as jest.Mock).mockImplementation(async sql => sql.includes('RETURNING q.') ? [change] : []);
  (getGetYourGuideAvailabilities as jest.Mock).mockResolvedValue({ availabilities: [{ productId: '28', dateTime: '2027-01-04T21:00:00+01:00', vacancies: 5, cutoffSeconds: 0 }] });
  (notifyAvailabilityUpdate as jest.Mock).mockResolvedValue({ statusCode: 202 });
});
it('keeps sending disabled by default and respects the global development switch', async () => {
  (getConfigValue as jest.Mock).mockReturnValue(false);
  expect(await processGygAvailabilityChanges()).toBe(0);
  process.env.DISABLE_BACKGROUND_JOBS = 'true';
  expect(await processGygAvailabilityChanges()).toBe(0);
  expect(database.query).not.toHaveBeenCalled();
});
it('delivers only claimed dates, explicitly closes removed departures and acknowledges only the claimed revision', async () => {
  expect(await processGygAvailabilityChanges()).toBe(1);
  expect(notifyAvailabilityUpdate).toHaveBeenCalledWith({ data: { productId: '28', availabilities: [
    { dateTime: '2027-01-04T18:00:00+01:00', vacancies: 0 }, { dateTime: '2027-01-04T21:00:00+01:00', vacancies: 5 },
  ] } }, 'prod');
  expect(database.query).toHaveBeenLastCalledWith(expect.stringContaining('GREATEST(processed_revision,:revision)'), expect.objectContaining({ replacements: expect.objectContaining({ revision: '7' }) }));
});
it('keeps provider failures pending with a safe error and retry delay', async () => {
  (notifyAvailabilityUpdate as jest.Mock).mockRejectedValue(new HttpError(403, 'Private request auth-secret'));
  expect(await processGygAvailabilityChanges()).toBe(0);
  expect(database.query).toHaveBeenLastCalledWith(expect.stringContaining('next_attempt_at=now()'), expect.objectContaining({ replacements: expect.objectContaining({ delay: 1, message: 'GetYourGuide availability update failed (HTTP 403).' }) }));
  expect(JSON.stringify((database.query as jest.Mock).mock.calls)).not.toContain('auth-secret');
});
it('closes availability when the product has been disabled', async () => {
  (getGetYourGuideAvailabilities as jest.Mock).mockRejectedValue(new HttpError(400, 'Disabled', { errorCode: 'INVALID_PRODUCT' }));
  await processGygAvailabilityChanges();
  expect((notifyAvailabilityUpdate as jest.Mock).mock.calls[0][0].data.availabilities.every((s: { vacancies: number }) => s.vacancies === 0)).toBe(true);
});
it('preserves category availability on pushes and closes every category for removed departures', async () => {
  (getGygMappings as jest.Mock).mockResolvedValue([{ externalProductId: '28', startTimes: ['21:00'], availabilityMode: 'byCategory', categories: ['ADULT', 'CHILD'] }]);
  (getGetYourGuideAvailabilities as jest.Mock).mockResolvedValue({ availabilities: [{ productId: '28', dateTime: '2027-01-04T21:00:00+01:00', vacanciesByCategory: [{ category: 'ADULT', vacancies: 5 }, { category: 'CHILD', vacancies: 5 }] }] });
  await processGygAvailabilityChanges();
  const slots = (notifyAvailabilityUpdate as jest.Mock).mock.calls[0][0].data.availabilities;
  expect(slots[0].vacanciesByCategory).toEqual([{ category: 'ADULT', vacancies: 0 }, { category: 'CHILD', vacancies: 0 }]);
  expect(slots[1].vacanciesByCategory).toEqual([{ category: 'ADULT', vacancies: 5 }, { category: 'CHILD', vacancies: 5 }]);
  expect(slots.every((slot: Record<string, unknown>) => !('vacancies' in slot))).toBe(true);
});
afterEach(() => { delete process.env.DISABLE_BACKGROUND_JOBS; });
