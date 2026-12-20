import type { Response } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { getAllowedProductTypeIds } from '../services/productScopeService.js';
import { hasModuleActionPermission } from '../middleware/authorizationMiddleware.js';
import { counterReviewWindow, reconciliationReport, reconcileCounter, reconcileCounters, validateReconciliationRange } from '../services/bookingCounterReconciliationService.js';
import { getConfigValue, refreshConfigCacheKeys } from '../services/configService.js';
import HttpError from '../errors/HttpError.js';
import logger from '../utils/logger.js';

const reportError = (error: unknown, res: Response, fallback = 'Unable to load counter reconciliation. Try refreshing in a moment.') => {
  if (!(error instanceof HttpError)) logger.error('[counter-reconciliation] Request failed', error);
  res.status(error instanceof HttpError ? error.status : 500).json({ message: error instanceof HttpError ? error.message : fallback });
};
export async function getBookingCounterReconciliation(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const { start, end } = validateReconciliationRange(req.query.startDate, req.query.endDate);
    const scope = await getAllowedProductTypeIds(req);
    let selected: number[] | null = null;
    if (req.query.productTypeIds !== undefined) {
      const value = req.query.productTypeIds;
      if (typeof value !== 'string' || (value && !/^[1-9]\d*(,[1-9]\d*)*$/.test(value))) throw new HttpError(400, 'Invalid product type selection.');
      selected = value ? [...new Set(value.split(',').map(Number))] : [];
      if (selected.some(n => !Number.isSafeInteger(n))) throw new HttpError(400, 'Invalid product type selection.');
    }
    const allowed = scope === null ? selected : selected === null ? scope : selected.filter(id => scope.includes(id));
    await refreshConfigCacheKeys(['COUNTER_BOOKING_SYNC_ENABLED', 'COUNTER_BOOKING_SYNC_INTERVAL_MINUTES', 'COUNTER_RECONCILIATION_BULK_LIMIT',
      'COUNTER_RECONCILIATION_REVIEW_TIME', 'COUNTER_RECONCILIATION_REVIEW_TIMEZONE']);
    const reviewWindow = req.query.actionableOnly === 'true' ? counterReviewWindow(
      String(getConfigValue('COUNTER_RECONCILIATION_REVIEW_TIME') ?? '22:20'),
      String(getConfigValue('COUNTER_RECONCILIATION_REVIEW_TIMEZONE') ?? 'Europe/Warsaw'),
    ) : undefined;
    const result = await reconciliationReport(start, end, allowed, scope === null, reviewWindow);
    const role = req.authContext?.roleSlug?.toLowerCase().replace(/[ _]/g, '-') ?? '';
    const manager = ['admin', 'administrator', 'owner', 'manager', 'assistant-manager'].includes(role);
    res.json({ ...result, bulkLimit: Number(getConfigValue('COUNTER_RECONCILIATION_BULK_LIMIT')) || 100, autoSync: { enabled: getConfigValue('COUNTER_BOOKING_SYNC_ENABLED') === true
      && process.env.DISABLE_BACKGROUND_JOBS !== 'true' && !['deployment-candidate', 'dry-run'].includes(process.env.APP_RUNTIME_MODE ?? ''),
      intervalMinutes: Number(getConfigValue('COUNTER_BOOKING_SYNC_INTERVAL_MINUTES')) || 1 }, canReconcile: manager && await hasModuleActionPermission(req, 'booking-management', 'update') });
  } catch (error) { reportError(error, res); }
}

export async function applyBulkBookingCounterReconciliation(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    await refreshConfigCacheKeys(['COUNTER_RECONCILIATION_BULK_LIMIT']);
    const limit = Number(getConfigValue('COUNTER_RECONCILIATION_BULK_LIMIT')) || 100;
    res.json(await reconcileCounters(req.body?.items, req.body?.reason, req.authContext?.id ?? 0,
      await getAllowedProductTypeIds(req), limit));
  } catch (error) { reportError(error, res, 'Unable to confirm bulk reconciliation. Refresh the comparison before retrying.'); }
}
export async function applyBookingCounterReconciliation(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    const id = Number(req.params.counterId), actorId = req.authContext?.id;
    const fingerprint = req.body?.fingerprint, reason = req.body?.reason;
    if (!Number.isSafeInteger(id) || id < 1 || !actorId) throw new HttpError(400, 'Invalid counter or session.');
    if (typeof fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(fingerprint)) throw new HttpError(400, 'Refresh the preview before reconciling.');
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000) throw new HttpError(400, 'Enter a reason between 5 and 1,000 characters.');
    res.json(await reconcileCounter(id, fingerprint, reason.trim(), actorId, await getAllowedProductTypeIds(req)));
  } catch (error) { reportError(error, res); }
}
