import cron, { type ScheduledTask } from 'node-cron';
import logger from '../utils/logger.js';
let task: ScheduledTask | null = null;
const run = (force=false): void => { void import('../services/storefrontCacheRefreshService.js').then(module => module.runStorefrontCacheRefresh(force)).catch(() => logger.error('[storefront-cache] Background refresh failed; inspect configuration and queue status.')); };
export const kickStorefrontCacheRefresh = (): void => { if (task) setImmediate(() => run(true)); };
export const startStorefrontCacheRefreshJob = (): void => {
  if (task) return;
  task=cron.schedule('* * * * *',()=>run(),{timezone:'UTC'});
  run(true);
};
