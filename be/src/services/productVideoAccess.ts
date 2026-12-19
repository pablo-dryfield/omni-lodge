import { isDeepStrictEqual } from 'node:util';
import HttpError from '../errors/HttpError.js';
import { hasModuleActionPermission } from '../middleware/authorizationMiddleware.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import type { StorefrontProductConfig } from '../types/storefront.js';
import { getAllowedProductTypeIds } from './productScopeService.js';
import { validVideo } from './storefrontVideo.js';
import { videoStorage } from './storefrontVideoStorage.js';

export async function videoAdmin(req: AuthenticatedRequest): Promise<number> {
  const user = req.authContext;
  if (!user || !Number.isSafeInteger(user.id) || user.id <= 0 ||
    !['admin', 'administrator', 'owner'].includes(user.roleSlug?.toLowerCase() ?? '') ||
    (await getAllowedProductTypeIds(req)) !== null ||
    !(await hasModuleActionPermission(req, 'product-catalog', 'update'))) {
    throw new HttpError(403, 'Only company-wide product administrators may manage videos.');
  }
  return user.id;
}

// This must also guard normal create/update. A client can bypass the video editor.
export async function verifyProductVideo(
  req: AuthenticatedRequest,
  payload: Record<string, unknown>,
  previous?: StorefrontProductConfig,
): Promise<void> {
  const config = payload.storefrontConfig as StorefrontProductConfig | undefined;
  if (config === undefined) return;
  delete config.highlightVideoReadyId;
  delete config.highlightVideoDurationMs;
  const old = previous?.content?.highlightVideo;
  const next = config.content?.highlightVideo;
  if (isDeepStrictEqual(next, old)) {
    if (validVideo(old) && previous?.highlightVideoReadyId === old.assetId) {
      config.highlightVideoReadyId = old.assetId;
      config.highlightVideoDurationMs = previous.highlightVideoDurationMs;
    }
    return;
  }
  await videoAdmin(req);
  // Missing restores the product default. Explicit null keeps it detached.
  if (next === undefined || next === null) return;
  if (!validVideo(next)) throw new HttpError(400, 'Choose a library MP4 and use plain button labels up to 48 characters.');
  // Hiding or editing an existing video must still work during a storage outage.
  if (validVideo(old) && old.assetId === next.assetId && previous?.highlightVideoReadyId === next.assetId) {
    config.highlightVideoDurationMs = previous.highlightVideoDurationMs;
  } else {
    const storage = videoStorage();
    try {
      config.highlightVideoDurationMs = await storage.duration(next.assetId);
    } catch (error) {
      if (error instanceof HttpError) throw error;
      throw new HttpError(503, 'Unable to verify this video in the KTK media library.');
    } finally {
      storage.close();
    }
  }
  config.highlightVideoReadyId = next.assetId;
}
