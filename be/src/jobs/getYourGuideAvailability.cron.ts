import cron from 'node-cron';
import logger from '../utils/logger.js';
import { processGygAvailabilityChanges } from '../services/getYourGuideAvailabilitySyncService.js';
let started = false, running = false;
export async function runGygAvailabilityTick(): Promise<void> {
  if (running || process.env.DISABLE_BACKGROUND_JOBS === 'true') return;
  running = true;
  try { await processGygAvailabilityChanges(); }
  catch { logger.error('[getyourguide-api] Availability synchronization failed. Check integration status.'); }
  finally { running = false; }
}
export function startGygAvailabilityJob(): void {
  if (started) return;
  started = true;
  cron.schedule('* * * * *', () => { void runGygAvailabilityTick(); }, { timezone: 'UTC' });
}
