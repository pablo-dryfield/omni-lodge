import express, { Router } from 'express';
import * as reviewController from '../controllers/reviewController.js'; // Adjust import path as necessary
import {readCivitatisPublicReviews,readFreeTourPublicReviews} from '../controllers/publicReviewReadController.js';
import {syncCivitatisReviews} from '../controllers/civitatisReviewArchiveController.js';
import authMiddleware from '../middleware/authMiddleware.js';
import { authorizeModuleAction, requireRoles } from '../middleware/authorizationMiddleware.js';
import {completeFastReviewSync,completeReviewSync,createManualReviewCredit,deleteManualReviewCredit,failReviewSync,getReviewCreditSummary,getReviewMonthLock,getReviewTrends,ingestReviewSyncPage,listArchivedReviews,lockReviewMonth,replaceReviewAssignments,startReviewSync,unlockReviewMonth,updateManualReviewCredit,updateReviewCreditMonth,updateReviewFlags} from '../controllers/reviewArchiveController.js';

const router: Router = express.Router();
const archiveView=authorizeModuleAction('review-counter-management','view');
const archiveCreate=authorizeModuleAction('review-counter-management','create');
const archiveUpdate=authorizeModuleAction('review-counter-management','update');
const archiveDelete=authorizeModuleAction('review-counter-management','delete');
const reviewManager=requireRoles(['owner','manager','assistant-manager','admin','administrator']);
router.get('/public/civitatis',authMiddleware,archiveView,readCivitatisPublicReviews);
router.get('/public/freetour',authMiddleware,archiveView,readFreeTourPublicReviews);

// Get all reviews
// router.get('/', reviewController.getAllReviews);

// // Get a single review by ID
// router.get('/:id', reviewController.getReviewById);

// // Create a new review
// router.post('/', reviewController.createReview);

router.get('/tripadvisorReviews', authMiddleware, reviewController.getTripAdvisorReviews);
router.get('/airbnbReviews', authMiddleware, reviewController.getAirbnbReviews);

// Google revies
router.get('/googleReviews', authMiddleware, reviewController.getAllGoogleReviews);
router.get('/getyourguideLink', authMiddleware, reviewController.getGetYourGuideReviewLink);
router.get('/getyourguideReviews', authMiddleware, reviewController.getGetYourGuideReviews);
router.get('/archive',authMiddleware,archiveView,listArchivedReviews);
router.post('/archive/civitatis/sync',authMiddleware,archiveView,syncCivitatisReviews);
router.get('/archive/trends',authMiddleware,archiveView,getReviewTrends);
router.post('/archive/sync/fast/start',authMiddleware,archiveView,startReviewSync);
router.post('/archive/sync/fast/:runId/page',authMiddleware,archiveView,ingestReviewSyncPage);
router.post('/archive/sync/fast/:runId/complete',authMiddleware,archiveView,completeFastReviewSync);
router.post('/archive/sync/fast/:runId/fail',authMiddleware,archiveView,failReviewSync);
router.post('/archive/sync/start',authMiddleware,reviewManager,archiveCreate,startReviewSync);
router.post('/archive/sync/:runId/page',authMiddleware,reviewManager,archiveCreate,ingestReviewSyncPage);
router.post('/archive/sync/:runId/complete',authMiddleware,reviewManager,archiveCreate,completeReviewSync);
router.post('/archive/sync/:runId/fail',authMiddleware,reviewManager,archiveCreate,failReviewSync);
router.put('/archive/:id/assignments',authMiddleware,reviewManager,archiveUpdate,replaceReviewAssignments);
router.put('/archive/:id/flags',authMiddleware,reviewManager,archiveUpdate,updateReviewFlags);
router.put('/archive/:id/credit-month',authMiddleware,reviewManager,archiveUpdate,updateReviewCreditMonth);
router.post('/archive/manual-credits',authMiddleware,reviewManager,archiveCreate,createManualReviewCredit);
router.patch('/archive/manual-credits/:id',authMiddleware,reviewManager,archiveUpdate,updateManualReviewCredit);
router.delete('/archive/manual-credits/:id',authMiddleware,reviewManager,archiveDelete,deleteManualReviewCredit);
router.get('/archive/month-lock',authMiddleware,archiveView,getReviewMonthLock);
router.put('/archive/month-lock',authMiddleware,reviewManager,archiveUpdate,lockReviewMonth);
router.delete('/archive/month-lock',authMiddleware,reviewManager,archiveUpdate,unlockReviewMonth);
router.get('/archive/summary',authMiddleware,archiveView,getReviewCreditSummary);

export default router;
