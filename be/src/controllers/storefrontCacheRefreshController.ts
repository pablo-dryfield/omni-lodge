import type { Request, Response } from 'express';
import { cacheRefreshStatus, retryCacheRefresh } from '../services/storefrontCacheRefreshStore.js';
import { kickStorefrontCacheRefresh } from '../jobs/storefrontCacheRefresh.cron.js';

export const getStorefrontCacheRefreshStatus = async (_req: Request, res: Response): Promise<void> => {
  try { res.json({ targets: await cacheRefreshStatus() }); }
  catch { res.status(503).json({ message: 'Cache refresh status is unavailable.' }); }
};
export const retryStorefrontCacheRefresh = async (req: Request, res: Response): Promise<void> => {
  const environment = req.body?.environment;
  if (environment !== 'production' && environment !== 'staging') { res.status(400).json({ message: 'Select production or staging.' }); return; }
  try {
    await retryCacheRefresh(environment);
    kickStorefrontCacheRefresh();
    res.status(202).json({ message: 'Pending cache refresh may retry. Active worker leases are preserved.' });
  } catch { res.status(503).json({ message: 'Cache refresh retry is unavailable.' }); }
};
