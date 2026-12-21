import { Router } from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import { followupCompanyAccess, historyFollowups, previewFollowup, previewSentFollowup, sendFollowups } from '../controllers/storefrontCartFollowupController.js';
import { requireRoles } from '../middleware/authorizationMiddleware.js';
import {
  dismissOngoingCart,
  getOngoingCartActivity,
  listOngoingCarts,
  listRecoveredCarts,
  previewOngoingCartRecoveryEmail,
  sendOngoingCartRecoveryEmail,
  listRecoveryCoupons,
  updateCartRecoveryOffer,
} from '../controllers/storefrontOngoingCartController.js';

const router = Router();

router.use(authMiddleware);
router.get('/', listOngoingCarts);
router.get('/recovered', listRecoveredCarts);
router.get('/followups', requireRoles(['admin', 'owner']), followupCompanyAccess, historyFollowups);
router.get('/followups/:id/preview', requireRoles(['admin', 'owner']), followupCompanyAccess, previewSentFollowup);
router.post('/followups/send', requireRoles(['admin', 'owner']), followupCompanyAccess, sendFollowups);
router.get('/:publicId/followup-preview', requireRoles(['admin', 'owner']), followupCompanyAccess, previewFollowup);
router.post('/:publicId/followup-preview', requireRoles(['admin', 'owner']), followupCompanyAccess, previewFollowup);
router.get('/recovery-coupons', requireRoles(['admin', 'owner', 'manager']), listRecoveryCoupons);
router.put('/:publicId/recovery-offer', requireRoles(['admin', 'owner', 'manager']), updateCartRecoveryOffer);
router.get('/:publicId/activity', getOngoingCartActivity);
router.get('/:publicId/recovery-preview', previewOngoingCartRecoveryEmail);
router.post('/:publicId/send-recovery', sendOngoingCartRecoveryEmail);
router.patch('/:publicId/dismiss', dismissOngoingCart);

export default router;
