import type { NextFunction, Response } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import HttpError from '../errors/HttpError.js';
import { getAllowedProductTypeIds } from '../services/productScopeService.js';
import { assertMessageAccess } from '../services/messageCenter/access.js';
import { cartFollowupHistory, cartFollowupSentPreview, previewCartFollowup, sendCartFollowup } from '../services/storefrontCartFollowupService.js';

// Global campaigns/history contain customer data across products. Keep them
// company-wide and administrator/owner-only, including every individual preview.
export const followupCompanyAccess = async (req: AuthenticatedRequest, _res: Response, next: NextFunction) => {
  try {
    if (await getAllowedProductTypeIds(req) !== null) throw new HttpError(403, 'Company-wide cart access is required.');
    next();
  } catch (error) { next(error); }
};
export const previewFollowup = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try { res.json({ data: await previewCartFollowup(req.params.publicId, req.method === 'POST' ? req.body?.settings : undefined) }); } catch (error) { next(error); }
};
export const historyFollowups = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    const page = Number(req.query.page ?? 1);
    if (!Number.isSafeInteger(page) || page < 1 || page > 100000) throw new HttpError(400, 'Invalid history page.');
    res.json({ data: await cartFollowupHistory(page) });
  } catch (error) { next(error); }
};
export const previewSentFollowup = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try { res.json({ data: await cartFollowupSentPreview(req.params.id) }); } catch (error) { next(error); }
};
export const sendFollowups = async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  try {
    // The operator requesting the batch and the configured sender each need permission.
    await assertMessageAccess(req, 'create');
    const carts = req.body?.carts as { publicId: string; version: string; code: string }[];
    if (!Array.isArray(carts) || !carts.length || carts.length > 200
      || new Set(carts.map(cart => cart?.publicId)).size !== carts.length
      || carts.some(cart => !cart || typeof cart.publicId !== 'string' || typeof cart.version !== 'string'
        || !/^[a-f0-9]{64}$/.test(cart.version) || typeof cart.code !== 'string' || !/^[A-Z0-9_-]{1,64}$/.test(cart.code))) throw new HttpError(400, 'Select up to 200 distinct carts with reviewed previews.');
    const results = [];
    for (const cart of carts) {
      try { results.push({ publicId: cart.publicId, ...await sendCartFollowup(cart.publicId, cart) }); }
      catch (error) { results.push({ publicId: cart.publicId, status: 'not_confirmed', error: error instanceof Error ? error.message : 'Delivery was not confirmed. Check its history before retrying.' }); }
    }
    res.json({ data: results });
  } catch (error) { next(error); }
};
