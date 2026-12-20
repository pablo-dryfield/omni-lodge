import { getPendingExternalRefunds } from '../controllers/pendingExternalRefundController.js';
import {previewMerge,applyMerge,mergeHistory,quoteBookingBalance,receiveBookingCash,startBookingCardPayment,checkBookingBalance,cancelBookingCardPayment,listBookingBalanceHistory} from '../controllers/bookingBalanceController.js';
import { Router } from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import { authorizeModuleAction, requireRoles } from '../middleware/authorizationMiddleware.js';
import { MANAGER_ROLES } from './schedulingRoles.js';
import { requireBookingProductScope } from '../services/productScopeService.js';
import {
  backfillEcwidPaymentMetadata,
  fixEcwidOrderFromSource,
  fixEcwidOrderToExternal,
  fixEcwidOrdersFromSourceBulk,
  fixEcwidOrdersToExternalBulk,
  getSanityCheckEcwidComparison,
  getSanityCheckOmniSummary,
  reprocessEcwidSanityHints,
} from '../controllers/bookingSanityController.js';
import {
  listBookingEmails,
  listBookingMailboxEmails,
  getBookingEmailPreview,
  getMailboxEmailPreview,
  getBookingEmailTshirtAvailability,
  getBookingEmailTemplateGallery,
  renderBookingEmailPreview,
  sendBookingEmail,
  reprocessBookingEmail,
  reprocessBookingEmails,
  backfillBookingEmails,
  getManifest,
  ingestBookingEmails,
  getEcwidAmendPreview,
  getBookingDetails,
  getPartialRefundPreview,
  reconcileEcwidBooking,
  partialRefundEcwidBooking,
  amendEcwidBooking,
  amendXperiencePolandBooking,
  resendDirectFoodTourConfirmation,
  amendDirectFoodTourBooking,
  cancelDirectBooking,
  partialRefundDirectFoodTourBooking,
  cancelEcwidBooking,
  cancelCivitatisBooking,
  cancelXperiencePolandBooking,
  getEcwidRefundPreview,
  importEcwidBooking,
  updateBulkBookingAttendance,
  updateBookingAttendance,
  completeBookingAddonRefundAction,
  deleteBookingAddonRefundAction,
  counterBookingAddonRefund,
} from '../controllers/bookingController.js';
import { listBookingsWithSummary } from '../controllers/bookingSummaryController.js';
import { getBookingOriginRules } from '../controllers/bookingOriginReportController.js';
import { bookingPaymentDetails, bookingPaymentEvents } from '../controllers/bookingPaymentController.js';
import { previewLocalBookingAction, amendLocalBooking, cancelLocalBooking, getBookingAmendProducts } from '../controllers/localBookingActionController.js';

import { getBookingCounterReconciliation, applyBookingCounterReconciliation, applyBulkBookingCounterReconciliation } from '../controllers/bookingCounterReconciliationController.js';

const router = Router();
const balanceAccess=[authMiddleware,requireRoles(MANAGER_ROLES),authorizeModuleAction('booking-management','update'),requireBookingProductScope];
router.post('/:bookingId/merge/preview',...balanceAccess,previewMerge);
router.post('/:bookingId/merge',...balanceAccess,applyMerge);
router.get('/:bookingId/merge/history',authMiddleware,authorizeModuleAction('booking-management','view'),requireBookingProductScope,mergeHistory);
router.post('/:bookingId/balance/quote',...balanceAccess,quoteBookingBalance);
router.post('/:bookingId/balance/cash',...balanceAccess,receiveBookingCash);
router.post('/:bookingId/balance/card',...balanceAccess,startBookingCardPayment);
router.post('/:bookingId/balance/refresh',...balanceAccess,checkBookingBalance);
router.post('/:bookingId/balance/cancel-card',...balanceAccess,cancelBookingCardPayment);
router.get('/:bookingId/balance/history',authMiddleware,authorizeModuleAction('booking-management','view'),requireBookingProductScope,listBookingBalanceHistory);

router.get(['/', ''], authMiddleware, listBookingsWithSummary);
router.get('/origin-rules', authMiddleware, authorizeModuleAction('booking-management', 'view'), getBookingOriginRules);
router.get('/pending-external-refunds', authMiddleware, requireRoles(MANAGER_ROLES), authorizeModuleAction('booking-management', 'view'), getPendingExternalRefunds);
router.get('/counter-reconciliation', authMiddleware, authorizeModuleAction('booking-management', 'view'), getBookingCounterReconciliation);
router.post('/counter-reconciliation/bulk', authMiddleware, requireRoles(MANAGER_ROLES), authorizeModuleAction('booking-management', 'update'), applyBulkBookingCounterReconciliation);
router.post('/counter-reconciliation/:counterId', authMiddleware, requireRoles(MANAGER_ROLES), authorizeModuleAction('booking-management', 'update'), applyBookingCounterReconciliation);
router.get('/emails', authMiddleware, listBookingEmails);
router.get('/emails/mailbox', authMiddleware, listBookingMailboxEmails);
router.get('/emails/tshirt-availability', authMiddleware, getBookingEmailTshirtAvailability);
router.get('/emails/template-gallery', authMiddleware, getBookingEmailTemplateGallery);
router.get('/emails/:messageId/preview', authMiddleware, getBookingEmailPreview);
router.get('/emails/gmail/:messageId/preview', authMiddleware, getMailboxEmailPreview);
router.post('/emails/render-preview', authMiddleware, renderBookingEmailPreview);
router.post('/emails/send', authMiddleware, sendBookingEmail);
router.post('/emails/reprocess', authMiddleware, reprocessBookingEmails);
router.post('/emails/:messageId/reprocess', authMiddleware, reprocessBookingEmail);
router.post('/emails/backfill', authMiddleware, backfillBookingEmails);
router.get(['/manifest', 'manifest'], authMiddleware, getManifest);
// These company-wide diagnostics and repair actions are not booking-manager tools.
router.use('/sanity-check', authMiddleware, requireRoles(['owner', 'admin']));
router.get('/sanity-check/omni', getSanityCheckOmniSummary);
router.get('/sanity-check/ecwid', getSanityCheckEcwidComparison);
router.post('/sanity-check/ecwid/reprocess-hints', reprocessEcwidSanityHints);
router.post('/sanity-check/ecwid/fix-order', fixEcwidOrderFromSource);
router.post('/sanity-check/ecwid/fix-orders', fixEcwidOrdersFromSourceBulk);
router.post('/sanity-check/ecwid/fix-to-ecwid', fixEcwidOrderToExternal);
router.post('/sanity-check/ecwid/fix-to-ecwid-bulk', fixEcwidOrdersToExternalBulk);
router.post('/sanity-check/ecwid/backfill-payment-metadata', backfillEcwidPaymentMetadata);
router.post('/ingest-emails', authMiddleware, ingestBookingEmails);
router.post('/import-ecwid', authMiddleware, importEcwidBooking);
router.patch('/attendance/bulk', authMiddleware, updateBulkBookingAttendance);
router.patch('/:bookingId/attendance', authMiddleware, requireBookingProductScope, updateBookingAttendance);
router.post('/:bookingId/counter-addon-refunds/:operation', authMiddleware, requireRoles(MANAGER_ROLES), requireBookingProductScope, counterBookingAddonRefund);
router.patch('/:bookingId/addon-refund-actions/:actionId', authMiddleware, requireRoles(MANAGER_ROLES), authorizeModuleAction('booking-management', 'update'), requireBookingProductScope, completeBookingAddonRefundAction);
router.delete('/:bookingId/addon-refund-actions/:actionId', authMiddleware, requireRoles(MANAGER_ROLES), authorizeModuleAction('booking-management', 'update'), requireBookingProductScope, deleteBookingAddonRefundAction);
router.get('/:bookingId/details', authMiddleware, requireBookingProductScope, getBookingDetails);
router.get('/:bookingId/payments', authMiddleware, requireBookingProductScope, bookingPaymentDetails);
router.get('/:bookingId/payments/events', authMiddleware, requireBookingProductScope, bookingPaymentEvents);
router.get('/:bookingId/amend-products', authMiddleware, requireBookingProductScope, getBookingAmendProducts);
router.get('/:bookingId/local-actions/preview', authMiddleware, requireBookingProductScope, previewLocalBookingAction);
router.post('/:bookingId/local-actions/amend', authMiddleware, requireBookingProductScope, amendLocalBooking);
router.post('/:bookingId/local-actions/cancel', authMiddleware, requireBookingProductScope, cancelLocalBooking);
router.get('/:bookingId/amend-ecwid-preview', authMiddleware, requireBookingProductScope, getEcwidAmendPreview);
router.post('/:bookingId/reconcile-ecwid', authMiddleware, requireBookingProductScope, reconcileEcwidBooking);
router.post('/:bookingId/amend-ecwid', authMiddleware, requireBookingProductScope, amendEcwidBooking);
router.post('/:bookingId/amend-xperience', authMiddleware, requireBookingProductScope, amendXperiencePolandBooking);
router.post('/:bookingId/direct-actions/confirmation', authMiddleware, requireBookingProductScope, resendDirectFoodTourConfirmation);
router.post('/:bookingId/direct-actions/amend', authMiddleware, requireBookingProductScope, amendDirectFoodTourBooking);
router.post('/:bookingId/direct-actions/cancellation', authMiddleware, requireBookingProductScope, cancelDirectBooking);
router.post('/:bookingId/direct-actions/partial-refund', authMiddleware, requireBookingProductScope, partialRefundDirectFoodTourBooking);
router.get('/:bookingId/refund-preview', authMiddleware, requireBookingProductScope, getEcwidRefundPreview);
router.get('/:bookingId/partial-refund-preview', authMiddleware, requireBookingProductScope, getPartialRefundPreview);
router.post('/:bookingId/partial-refund', authMiddleware, requireBookingProductScope, partialRefundEcwidBooking);
router.post('/:bookingId/cancel-ecwid', authMiddleware, requireBookingProductScope, cancelEcwidBooking);
router.post('/:bookingId/cancel-civitatis', authMiddleware, requireBookingProductScope, cancelCivitatisBooking);
router.post('/:bookingId/cancel-xperience', authMiddleware, requireBookingProductScope, cancelXperiencePolandBooking);

export default router;
