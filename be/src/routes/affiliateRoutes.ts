import { Router } from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import { getAffiliateLinksController, checkAffiliateLinkController, saveAffiliateLinkController } from '../controllers/affiliateLinkController.js';
import { authorizeModuleAction, requireRoles } from '../middleware/authorizationMiddleware.js';
import {
  getAffiliateOverviewController,
  updateAffiliateAssignmentsController,
  createAffiliatePayoutController,
  undoAffiliatePayoutController,
} from '../controllers/affiliateController.js';

const router = Router();
const linkRoles = requireRoles(['affiliate', 'admin', 'administrator', 'owner', 'manager']);
router.get('/links', authMiddleware, authorizeModuleAction('affiliate-overview', 'view'), linkRoles, getAffiliateLinksController);
router.post('/links/check', authMiddleware, authorizeModuleAction('affiliate-overview', 'update'), linkRoles, checkAffiliateLinkController);
router.post('/links', authMiddleware, authorizeModuleAction('affiliate-overview', 'update'), linkRoles, saveAffiliateLinkController);

router.get('/overview', authMiddleware, authorizeModuleAction('affiliate-overview', 'view'), getAffiliateOverviewController);
router.put(
  '/assignments',
  authMiddleware,
  requireRoles(['owner', 'admin', 'administrator', 'manager']),
  updateAffiliateAssignmentsController,
);
router.post(
  '/payouts',
  authMiddleware,
  requireRoles(['owner', 'admin', 'administrator', 'manager']),
  createAffiliatePayoutController,
);
router.delete(
  '/payouts/:id',
  authMiddleware,
  requireRoles(['owner', 'admin', 'administrator', 'manager']),
  undoAffiliatePayoutController,
);

export default router;
