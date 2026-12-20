import type { Response } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { syncCivitatisReviewArchive } from '../services/civitatisReviewArchiveService.js';

export async function syncCivitatisReviews(req: AuthenticatedRequest, res: Response) {
  const actorId = req.authContext?.id;
  if (!actorId) { res.status(401).json({ error: 'Authentication required' }); return; }
  try { res.json(await syncCivitatisReviewArchive(actorId)); }
  catch (error) { res.status(502).json({ error: error instanceof Error ? error.message : 'Civitatis reviews could not be saved.' }); }
}
