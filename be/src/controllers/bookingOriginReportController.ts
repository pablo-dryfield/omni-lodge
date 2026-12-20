import type { Response } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { BOOKING_ORIGIN_RULES_KEY, parseBookingOriginRules } from '../config/bookingOriginReportConfig.js';
import { getConfigValue, refreshConfigCacheKeys } from '../services/configService.js';
import logger from '../utils/logger.js';

export async function getBookingOriginRules(req: AuthenticatedRequest, res: Response): Promise<void> {
  try {
    await refreshConfigCacheKeys([BOOKING_ORIGIN_RULES_KEY]);
    const rules = parseBookingOriginRules(getConfigValue(BOOKING_ORIGIN_RULES_KEY));
    // Saving uses the existing administrator-only Control Panel endpoint and audit.
    const role = req.authContext?.roleSlug?.trim().toLowerCase();
    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ rules, configKey: BOOKING_ORIGIN_RULES_KEY, canManage: role === 'admin' || role === 'administrator' });
  } catch (error) {
    logger.error('[booking-origin-report] Unable to load combined origins', error);
    res.status(503).json({ message: 'Combined origin rules could not be loaded. Refresh before using this report.' });
  }
}
