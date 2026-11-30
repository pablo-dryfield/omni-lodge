import cron from 'node-cron';
import { getConfigValue, refreshConfigCacheKeys } from '../services/configService.js';
import { pendingCounterSourceChanges, processCounterSourceChange, recordCounterSyncFailure } from '../services/bookingCounterReconciliationService.js';
import logger from '../utils/logger.js';

let running = false;
let started = false;
let lastRun = 0;
export async function syncBookingCounters(): Promise<void> {
  if (running || process.env.DISABLE_BACKGROUND_JOBS === 'true') return;
  running = true;
  try {
    await refreshConfigCacheKeys(['COUNTER_BOOKING_SYNC_ENABLED', 'COUNTER_BOOKING_SYNC_INTERVAL_MINUTES', 'COUNTER_BOOKING_SYNC_BATCH_SIZE']);
    if (getConfigValue('COUNTER_BOOKING_SYNC_ENABLED') !== true) return;
    const interval = Math.min(1440, Math.max(1, Number(getConfigValue('COUNTER_BOOKING_SYNC_INTERVAL_MINUTES')) || 1));
    if (Date.now() - lastRun < interval * 60000) return;
    lastRun = Date.now();
    const batch = Math.min(100, Math.max(1, Number(getConfigValue('COUNTER_BOOKING_SYNC_BATCH_SIZE')) || 25));
    const deadline = Date.now() + 45000;
    for (const q of await pendingCounterSourceChanges(batch)) {
      if (Date.now() >= deadline) break;
      try { await processCounterSourceChange(String(q.scope_date).slice(0, 10), q.product_id); }
      catch (error) {
        await recordCounterSyncFailure(q, error instanceof Error ? error.message : 'Counter synchronization failed.');
        logger.warn(`[counter-sync] ${q.scope_date} / product ${q.product_id} requires review.`);
      }
    }
  } finally { running = false; }
}
export function startBookingCounterReconciliationJob(): void {
  if (started) return;
  started = true;
  cron.schedule('* * * * *', () => { void syncBookingCounters().catch(error => logger.error('[counter-sync] Worker failed', error)); }, { timezone: 'UTC' });
}
