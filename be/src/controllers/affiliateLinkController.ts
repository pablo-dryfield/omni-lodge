import type { Response } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import HttpError from '../errors/HttpError.js';
import { affiliatePreviewActor } from '../services/affiliatePreviewService.js';
import { affiliatePhotoControllers } from './affiliatePhotoController.js';
import { checkAffiliateLink, getAffiliateLinkChoices, getAffiliateLinks, saveAffiliateLink, type AffiliateLinkActor, type AffiliateLinkInput } from '../services/affiliateLinkService.js';
const actor = (req: AuthenticatedRequest): AffiliateLinkActor => ({ id: req.authContext?.id ?? 0, roleSlug: req.authContext?.roleSlug ?? null });
export const affiliatePhotos = affiliatePhotoControllers(req => getAffiliateLinkChoices(actor(req)));
const error = (res: Response, cause: unknown) => res.status(cause instanceof HttpError ? cause.status : 500).json({ message: cause instanceof Error ? cause.message : 'Unable to load affiliate links.' });
const input = (req: AuthenticatedRequest): AffiliateLinkInput => ({
  id: typeof req.body?.id === 'string' ? req.body.id : undefined,
  version: typeof req.body?.version === 'string' ? req.body.version : undefined,
  userId: req.body?.userId == null ? undefined : Number(req.body.userId),
  label: req.body?.label, destinationUrl: req.body?.destinationUrl,
  utmSource: req.body?.utmSource, utmMedium: req.body?.utmMedium, utmCampaign: req.body?.utmCampaign,
});
export const affiliateLinkChoicesController = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try { res.json(await getAffiliateLinkChoices(actor(req))); } catch (e) { error(res, e); }
};
export const getAffiliateLinksController = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try { const id = req.query.userId == null ? undefined : Number(req.query.userId); res.json(await getAffiliateLinks(await affiliatePreviewActor(actor(req), req.query.viewAsAffiliate), id)); } catch (e) { error(res,e); }
};
export const checkAffiliateLinkController = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try { if (req.query.viewAsAffiliate != null) throw new HttpError(403,'Affiliate preview is read only.'); res.json(await checkAffiliateLink(actor(req), input(req))); } catch (e) { error(res,e); }
};
export const saveAffiliateLinkController = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try { if (req.query.viewAsAffiliate != null) throw new HttpError(403,'Affiliate preview is read only.'); res.json(await saveAffiliateLink(actor(req), input(req))); } catch (e) { error(res,e); }
};
