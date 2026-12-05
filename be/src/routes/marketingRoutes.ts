import { requireRoles } from '../middleware/authorizationMiddleware.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { listAdsAttributionReconciliation, runAdsAttributionReconciliation, getBookingAttributionRecoveries } from '../services/adsAttributionReconciliationService.js';
import rateLimit from 'express-rate-limit';
import { Router } from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import { getMarketingOverviewController, getMarketingCatalogController } from '../controllers/marketingController.js';

const router = Router();

router.get('/catalog', authMiddleware, getMarketingCatalogController);
router.get('/overview', authMiddleware, getMarketingOverviewController);

router.get('/attribution', authMiddleware, requireRoles(['admin', 'owner']), async (req, res) => {
  const page = Number(req.query.page ?? 1);
  if (!Number.isSafeInteger(page) || page < 1 || page > 10000) { res.status(400).json({ message: 'Invalid page.' }); return; }
  try { res.json(await listAdsAttributionReconciliation(page)); }
  catch { res.status(503).json({ message: 'Unable to load attribution diagnostics.' }); }
});
router.post('/attribution/run', authMiddleware, requireRoles(['admin', 'owner']), rateLimit({ windowMs: 60000, max: 2, standardHeaders: true, legacyHeaders: false }), async (req: AuthenticatedRequest, res) => {
  try { res.json(await runAdsAttributionReconciliation('manual', req.authContext?.id ?? null)); }
  catch (error) { res.status(503).json({ message: error instanceof Error ? error.message : 'Attribution lookup unavailable.' }); }
});
router.get('/attribution/:bookingId/audit', authMiddleware, requireRoles(['admin', 'owner']), async (req, res) => {
  const bookingId = Number(req.params.bookingId);
  if (!Number.isSafeInteger(bookingId) || bookingId < 1) { res.status(400).json({ message: 'Invalid booking ID.' }); return; }
  try { res.json(await getBookingAttributionRecoveries(bookingId)); }
  catch { res.status(503).json({ message: 'Unable to load attribution audit.' }); }
});
export default router;
