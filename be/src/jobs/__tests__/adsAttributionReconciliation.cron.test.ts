jest.mock('node-cron', () => ({ __esModule: true, default: { schedule: jest.fn() } }));
jest.mock('../../services/adsAttributionReconciliationService.js', () => ({ runAdsAttributionReconciliation: jest.fn() }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { error: jest.fn() } }));
import { runAdsAttributionTick, startAdsAttributionJob } from '../adsAttributionReconciliation.cron.js';
import { runAdsAttributionReconciliation } from '../../services/adsAttributionReconciliationService.js';
import cron from 'node-cron';
afterEach(() => { delete process.env.DISABLE_BACKGROUND_JOBS; jest.clearAllMocks(); });
it('honors development background-job suppression', async () => {
  process.env.DISABLE_BACKGROUND_JOBS = 'true'; await runAdsAttributionTick();
  expect(runAdsAttributionReconciliation).not.toHaveBeenCalled();
});
it('does not overlap and releases its guard after a rejected lookup', async () => {
  let reject!: (error: Error) => void;
  (runAdsAttributionReconciliation as jest.Mock).mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  const first = runAdsAttributionTick(); await Promise.resolve(); await runAdsAttributionTick();
  expect(runAdsAttributionReconciliation).toHaveBeenCalledTimes(1);
  reject(new Error('Unavailable')); await first; await runAdsAttributionTick();
  expect(runAdsAttributionReconciliation).toHaveBeenCalledTimes(2);
});
it('starts exactly one scheduler heartbeat without processing anything on import', () => {
  startAdsAttributionJob(); startAdsAttributionJob();
  expect(cron.schedule).toHaveBeenCalledTimes(1);
  expect(runAdsAttributionReconciliation).not.toHaveBeenCalled();
});
