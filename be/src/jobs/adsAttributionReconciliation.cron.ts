import cron from 'node-cron';
import logger from '../utils/logger.js';
import { runAdsAttributionReconciliation } from '../services/adsAttributionReconciliationService.js';
let started = false, running = false;
export async function runAdsAttributionTick(): Promise<void> {
  if (running || process.env.DISABLE_BACKGROUND_JOBS === 'true') return;
  running = true;
  try { await runAdsAttributionReconciliation(); }
  catch (error) { logger.error('[ads-attribution] ' + (error instanceof Error ? error.message : 'Worker failed.')); }
  finally { running = false; }
}
export function startAdsAttributionJob(): void {
  if (started) return;
  started = true;
  // Heartbeat reads editable time/timezone each minute; DB claim is durable.
  cron.schedule('* * * * *', () => { void runAdsAttributionTick(); }, { timezone: 'UTC' });
}
