import express, { type RequestHandler, type Response } from 'express';
import request from 'supertest';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest';

jest.mock('../../middleware/authMiddleware.js', () => ({
  __esModule: true,
  default: ((req: AuthenticatedRequest, res: Response, next: () => void) => {
    if (!req.header('x-test-user')) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    req.authContext = { id: 9, userTypeId: 2, roleSlug: 'manager' };
    next();
  }) as RequestHandler,
}));

jest.mock('../../middleware/authorizationMiddleware.js', () => ({
  authorizeModuleAction: (moduleSlug: string, actionKey: string) => (
    req: AuthenticatedRequest,
    res: Response,
    next: () => void,
  ) => {
    const actions = String(req.header('x-test-actions') ?? '').split(',');
    if (moduleSlug !== 'social-media-content' || !actions.includes(actionKey)) {
      res.status(403).json([{ message: 'Forbidden' }]);
      return;
    }
    next();
  },
}));

jest.mock('../../controllers/socialMediaContentController.js', () => {
  const respond = jest.fn((_req: AuthenticatedRequest, res: Response) => res.status(204).send());
  return {
    archiveSocialMediaContent: jest.fn(respond),
    createSocialMediaContent: jest.fn(respond),
    previewSocialMediaContentMutation: jest.fn(respond),
    getSocialMediaContent: jest.fn(respond),
    listSelectableSocialMediaContent: jest.fn(respond),
    listSocialMediaContent: jest.fn(respond),
    removeSocialMediaThumbnail: jest.fn(respond),
    streamSocialMediaThumbnail: jest.fn(respond),
    updateSocialMediaContent: jest.fn(respond),
    uploadSocialMediaThumbnail: jest.fn(respond),
  };
});
jest.mock('../../controllers/socialMediaContributorPhotoController.js', () => ({
  streamSocialMediaContributorPhoto: jest.fn((_req: AuthenticatedRequest, res: Response) => res.status(204).send()),
}));

jest.mock('../../controllers/socialMediaWorkflowController.js', () => {
  const respond = jest.fn((_req: AuthenticatedRequest, res: Response) => res.status(204).send());
  return {
    checkSocialMediaProjectFolderHealth: jest.fn(respond),
    createSocialMediaProjectFolder: jest.fn(respond),
    finalizeSocialMediaAssetUpload: jest.fn(respond),
    initiateSocialMediaAssetUpload: jest.fn(respond),
    listSocialMediaAttributionUsers: jest.fn(respond),
    markSocialMediaReady: jest.fn(respond),
    planSocialMediaContent: jest.fn(respond),
    publishSocialMediaContent: jest.fn(respond),
    removeSocialMediaAsset: jest.fn(respond),
    startSocialMediaProduction: jest.fn(respond),
    updatePublishedSocialMediaLinks: jest.fn(respond),
    updateSocialMediaPublicationDate: jest.fn(respond),
    updateSocialMediaAttribution: jest.fn(respond),
    uploadSocialMediaAsset: jest.fn(respond),
  };
});

import {
  createSocialMediaContent,
  listSelectableSocialMediaContent,
  listSocialMediaContent,
  updateSocialMediaContent,
} from '../../controllers/socialMediaContentController';
import {
  checkSocialMediaProjectFolderHealth,
  createSocialMediaProjectFolder,
  finalizeSocialMediaAssetUpload,
  initiateSocialMediaAssetUpload,
  markSocialMediaReady,
  planSocialMediaContent,
  publishSocialMediaContent,
  removeSocialMediaAsset,
  startSocialMediaProduction,
  updatePublishedSocialMediaLinks,
  updateSocialMediaPublicationDate,
  updateSocialMediaAttribution,
  listSocialMediaAttributionUsers,
  uploadSocialMediaAsset,
} from '../../controllers/socialMediaWorkflowController';
import socialMediaRoutes from '../socialMediaRoutes';

const buildApp = () => {
  const app = express();
  app.use(express.json());
  app.use('/api/social-media', socialMediaRoutes);
  return app;
};

describe('Social Media route authorization', () => {
  beforeEach(() => jest.clearAllMocks());

  it('requires update access for attribution changes and contributor options', async () => {
    const app = buildApp();
    for (const actions of ['view', 'update']) {
      const results = await Promise.all([
        request(app).patch('/api/social-media/content/41/attribution'),
        request(app).get('/api/social-media/attribution-users'),
      ].map((pending) => pending.set('x-test-user', '9').set('x-test-actions', actions)));
      expect(results.map((result) => result.status)).toEqual(actions === 'update' ? [204, 204] : [403, 403]);
    }
    expect(updateSocialMediaAttribution).toHaveBeenCalledTimes(1);
    expect(listSocialMediaAttributionUsers).toHaveBeenCalledTimes(1);
  });

  it('uses Social Media view permission for contributor avatars, without granting user-directory access', async () => {
    const app = buildApp();
    const forbidden = await request(app).get('/api/social-media/users/9/profile-photo').set('x-test-user', '9');
    const allowed = await request(app).get('/api/social-media/users/9/profile-photo')
      .set('x-test-user', '9').set('x-test-actions', 'view');
    expect(forbidden.status).toBe(403);
    expect(allowed.status).toBe(204);
  });

  it('requires an authenticated session before checking permissions', async () => {
    const response = await request(buildApp()).get('/api/social-media/content');
    expect(response.status).toBe(401);
    expect(listSocialMediaContent).not.toHaveBeenCalled();
  });

  it('requires the view action for board and selector reads', async () => {
    const forbidden = await request(buildApp())
      .get('/api/social-media/content')
      .set('x-test-user', '9');
    expect(forbidden.status).toBe(403);

    const board = await request(buildApp())
      .get('/api/social-media/content')
      .set('x-test-user', '9')
      .set('x-test-actions', 'view');
    const selector = await request(buildApp())
      .get('/api/social-media/content/selectable')
      .set('x-test-user', '9')
      .set('x-test-actions', 'view');
    expect(board.status).toBe(204);
    expect(selector.status).toBe(204);
    expect(listSocialMediaContent).toHaveBeenCalledTimes(1);
    expect(listSelectableSocialMediaContent).toHaveBeenCalledTimes(1);
  });

  it('uses separate create and update permissions for mutations', async () => {
    const createForbidden = await request(buildApp())
      .post('/api/social-media/content')
      .set('x-test-user', '9')
      .set('x-test-actions', 'view')
      .send({});
    expect(createForbidden.status).toBe(403);

    const createAllowed = await request(buildApp())
      .post('/api/social-media/content')
      .set('x-test-user', '9')
      .set('x-test-actions', 'create')
      .send({});
    const updateAllowed = await request(buildApp())
      .patch('/api/social-media/content/41')
      .set('x-test-user', '9')
      .set('x-test-actions', 'update')
      .send({});
    expect(createAllowed.status).toBe(204);
    expect(updateAllowed.status).toBe(204);
    expect(createSocialMediaContent).toHaveBeenCalledTimes(1);
    expect(updateSocialMediaContent).toHaveBeenCalledTimes(1);
  });

  it('requires update permission for every production workflow endpoint', async () => {
    const app = buildApp();
    const forbidden = await Promise.all([
      request(app).post('/api/social-media/content/41/plan'),
      request(app).post('/api/social-media/content/41/start-production'),
      request(app).post('/api/social-media/content/41/project-folder/check'),
      request(app).post('/api/social-media/content/41/project-folder'),
      request(app).post('/api/social-media/content/41/assets/resumable-session'),
      request(app).post('/api/social-media/content/41/assets/resumable-complete'),
      request(app).post('/api/social-media/content/41/assets'),
      request(app).delete('/api/social-media/content/41/assets/91'),
      request(app).post('/api/social-media/content/41/ready'),
      request(app).post('/api/social-media/content/41/publish'),
      request(app).patch('/api/social-media/content/41/publication-links'),
      request(app).patch('/api/social-media/content/41/publication-date'),
    ].map((pendingRequest) => pendingRequest
      .set('x-test-user', '9')
      .set('x-test-actions', 'view')));

    expect(forbidden.map((response) => response.status)).toEqual([
      403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403, 403,
    ]);
    expect(planSocialMediaContent).not.toHaveBeenCalled();
    expect(startSocialMediaProduction).not.toHaveBeenCalled();
    expect(checkSocialMediaProjectFolderHealth).not.toHaveBeenCalled();
    expect(createSocialMediaProjectFolder).not.toHaveBeenCalled();
    expect(initiateSocialMediaAssetUpload).not.toHaveBeenCalled();
    expect(finalizeSocialMediaAssetUpload).not.toHaveBeenCalled();
    expect(uploadSocialMediaAsset).not.toHaveBeenCalled();
    expect(removeSocialMediaAsset).not.toHaveBeenCalled();
    expect(markSocialMediaReady).not.toHaveBeenCalled();
    expect(publishSocialMediaContent).not.toHaveBeenCalled();
    expect(updatePublishedSocialMediaLinks).not.toHaveBeenCalled();
    expect(updateSocialMediaPublicationDate).not.toHaveBeenCalled();

    const allowed = await Promise.all([
      request(app).post('/api/social-media/content/41/plan'),
      request(app).post('/api/social-media/content/41/start-production'),
      request(app).post('/api/social-media/content/41/project-folder/check'),
      request(app).post('/api/social-media/content/41/project-folder'),
      request(app).post('/api/social-media/content/41/assets/resumable-session'),
      request(app).post('/api/social-media/content/41/assets/resumable-complete'),
      request(app).post('/api/social-media/content/41/assets'),
      request(app).delete('/api/social-media/content/41/assets/91'),
      request(app).post('/api/social-media/content/41/ready'),
      request(app).post('/api/social-media/content/41/publish'),
      request(app).patch('/api/social-media/content/41/publication-links'),
      request(app).patch('/api/social-media/content/41/publication-date'),
    ].map((pendingRequest) => pendingRequest
      .set('x-test-user', '9')
      .set('x-test-actions', 'update')));

    expect(allowed.map((response) => response.status)).toEqual([
      204, 204, 204, 204, 204, 204, 204, 204, 204, 204, 204, 204,
    ]);
    expect(planSocialMediaContent).toHaveBeenCalledTimes(1);
    expect(startSocialMediaProduction).toHaveBeenCalledTimes(1);
    expect(checkSocialMediaProjectFolderHealth).toHaveBeenCalledTimes(1);
    expect(createSocialMediaProjectFolder).toHaveBeenCalledTimes(1);
    expect(initiateSocialMediaAssetUpload).toHaveBeenCalledTimes(1);
    expect(finalizeSocialMediaAssetUpload).toHaveBeenCalledTimes(1);
    expect(uploadSocialMediaAsset).toHaveBeenCalledTimes(1);
    expect(removeSocialMediaAsset).toHaveBeenCalledTimes(1);
    expect(markSocialMediaReady).toHaveBeenCalledTimes(1);
    expect(publishSocialMediaContent).toHaveBeenCalledTimes(1);
    expect(updatePublishedSocialMediaLinks).toHaveBeenCalledTimes(1);
    expect(updateSocialMediaPublicationDate).toHaveBeenCalledTimes(1);
  });
});
