import { Router } from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import { authorizeModuleAction } from '../middleware/authorizationMiddleware.js';
import {
  createSavedCart,
  disableSavedCart,
  listSavedCarts,
  previewSavedCart,
  findUpgradeBookings,
  getPreparedUpgradeReview,
  confirmPreparedUpgradeReview,
} from '../controllers/storefrontSavedCartController.js';

const router = Router();

router.use(authMiddleware);
router.get('/', authorizeModuleAction('booking-management', 'view'), listSavedCarts);
router.get('/upgrade-bookings', authorizeModuleAction('booking-management', 'update'), findUpgradeBookings);
router.post('/preview', authorizeModuleAction('booking-management', 'create'), previewSavedCart);
router.post('/', authorizeModuleAction('booking-management', 'create'), createSavedCart);
router.patch('/:publicId/disable', authorizeModuleAction('booking-management', 'update'), disableSavedCart);
router.get('/:publicId/upgrade-review', authorizeModuleAction('booking-management', 'update'), getPreparedUpgradeReview);
router.post('/:publicId/upgrade-review', authorizeModuleAction('booking-management', 'update'), confirmPreparedUpgradeReview);

export default router;
