import type { Response } from 'express';
import HttpError from '../errors/HttpError.js';
import { affiliateLinkPhotoDownload, affiliateLinkPhotos, type PhotoChoices } from '../services/affiliateLinkPhotos.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';

export function affiliatePhotoControllers(loadChoices: (req: AuthenticatedRequest) => Promise<PhotoChoices>) {
  const handler = (download: boolean) => async (req: AuthenticatedRequest, res: Response): Promise<void> => {
    res.setHeader('Cache-Control', 'private, no-store');
    try {
      const choices = await loadChoices(req);
      if (download) {
        const { bytes, filename } = await affiliateLinkPhotoDownload(choices, req.query.destination, req.query.photoId);
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.attachment(filename).type('image/jpeg').send(bytes);
      } else {
        res.json({ photos: await affiliateLinkPhotos(choices, req.query.destination) });
      }
    } catch (error) {
      if (error instanceof HttpError) res.status(error.status).json({ message: error.message });
      else res.status(500).json({ message: 'Unable to load photos. Please try again.' });
    }
  };
  return { list: handler(false), download: handler(true) };
}
