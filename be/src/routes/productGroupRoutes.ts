import { Router, type Request, type Response } from 'express';
import HttpError from '../errors/HttpError.js';
import authMiddleware from '../middleware/authMiddleware.js';
import { hasModuleActionPermission } from '../middleware/authorizationMiddleware.js';
import { readProductGroups, readPublicProductGroups, saveProductGroups } from '../services/productGroupsService.js';
import { getAllowedProductTypeIds } from '../services/productScopeService.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';

const router = Router();

async function manageProductGroups(req: AuthenticatedRequest, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'private, no-store');
  const writing = req.method === 'PUT';
  try {
    const actor = req.authContext;
    if (!actor || !Number.isSafeInteger(actor.id) || actor.id < 1
      || (await getAllowedProductTypeIds(req)) !== null
      || !(await hasModuleActionPermission(req, 'product-catalog', writing ? 'update' : 'view'))) {
      throw new HttpError(403, 'Company-wide product permissions are required.');
    }
    if (writing) {
      const canViewPromotions = await hasModuleActionPermission(req, 'storefront-promotion-management', 'view');
      res.json(await saveProductGroups(req.body, actor.id, canViewPromotions));
    } else {
      res.json(await readProductGroups());
    }
  } catch (error) {
    if (error instanceof HttpError) res.status(error.status).json({ message: error.message });
    else res.status(503).json({ message: 'Product groups are temporarily unavailable.' });
  }
}

router.get('/', authMiddleware, manageProductGroups);
router.put('/', authMiddleware, manageProductGroups);

export async function listStorefrontProductGroups(_req: Request, res: Response): Promise<void> {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json(await readPublicProductGroups());
  } catch {
    res.status(503).json({ message: 'Product groups are temporarily unavailable.' });
  }
}

export default router;
