import express, { type NextFunction, type Response } from 'express';
import HttpError from '../errors/HttpError.js';
import { requireProductAccess } from '../services/productScopeService.js';
import { videoAdmin } from '../services/productVideoAccess.js';
import { defaultProductVideo } from '../services/storefrontVideo.js';
import { videoStorage } from '../services/storefrontVideoStorage.js';
import { productVideoUploads, VIDEO_CHUNK_BYTES } from '../services/storefrontVideoUploads.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';

const router = express.Router({ mergeParams: true });
type Actor = { productId: number; userId: number };

function report(res: Response, error: unknown) {
  const known = error instanceof HttpError;
  res.status(known ? error.status : 503).json({
    message: known ? error.message : 'Product video storage is unavailable. Try again later.',
  });
}

// Authentication and positive ID validation run in the parent product router.
router.use(async (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
  res.setHeader('Cache-Control', 'private, no-store');
  try {
    const userId = await videoAdmin(req);
    const productId = Number(req.params.id);
    await requireProductAccess(req, productId);
    res.locals.actor = { userId, productId };
    next();
  } catch (error) {
    report(res, error);
  }
});

function handle(handler: (actor: Actor, req: AuthenticatedRequest) => unknown) {
  return async (req: AuthenticatedRequest, res: Response) => {
    try {
      const result = await handler(res.locals.actor, req);
      if (result === undefined) res.sendStatus(204);
      else res.json(result);
    } catch (error) {
      report(res, error);
    }
  };
}

router.get('/', handle(async actor => {
  const storage = videoStorage();
  try {
    return { assets: await storage.list(), defaultVideo: defaultProductVideo(actor.productId) };
  } finally {
    storage.close();
  }
}));
router.post('/', handle((actor, req) => productVideoUploads.start(actor, req.body?.sizeBytes)));
router.get('/:uploadId', handle((actor, req) => productVideoUploads.status(actor, req.params.uploadId)));
router.delete('/:uploadId', handle((actor, req) => productVideoUploads.cancel(actor, req.params.uploadId)));
router.put('/:uploadId/:index',
  express.raw({ type: 'application/octet-stream', limit: VIDEO_CHUNK_BYTES, inflate: false }),
  handle((actor, req) => productVideoUploads.write(actor, req.params.uploadId, req.params.index, req.body)),
);

export default router;
