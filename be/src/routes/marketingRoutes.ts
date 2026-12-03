import { Router } from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import { getMarketingOverviewController, getMarketingCatalogController } from '../controllers/marketingController.js';

const router = Router();

router.get('/catalog', authMiddleware, getMarketingCatalogController);
router.get('/overview', authMiddleware, getMarketingOverviewController);

export default router;
