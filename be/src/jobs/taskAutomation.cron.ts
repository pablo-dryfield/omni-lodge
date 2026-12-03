import cron from 'node-cron';
import logger from '../utils/logger.js';
import { processTaskAutomationQueue } from '../services/taskAutomationService.js';

let running = false, started = false;
export async function runTaskAutomationTick(): Promise<void> {
  if (running || process.env.DISABLE_BACKGROUND_JOBS === 'true') return;
  running = true;
  try { await processTaskAutomationQueue(); }
  catch (error) { logger.error('[task-automation] Synchronization failed', error); }
  finally { running = false; }
}
export function startTaskAutomationJob(): void {
  if (started) return;
  started = true;
  cron.schedule('* * * * *', () => { void runTaskAutomationTick(); }, { timezone: 'UTC' });
}
