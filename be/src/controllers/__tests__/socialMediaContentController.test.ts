jest.mock('../../services/socialMediaContentMutationService.js', () => ({
  socialContentRecordDigest: jest.fn(),
  withSocialContentMutation: async (_req: unknown, mode: string, id: number | null, apply: Function) => {
    const content = mode === 'create' ? null : await require('../../models/SocialMediaContent.js').default.findByPk(id);
    return (await apply(undefined, content, new Date())).item;
  },
}));
jest.mock('../../models/SocialMediaContent.js', () => ({
  __esModule: true,
  SOCIAL_MEDIA_CONTENT_STATUSES: [
    'idea',
    'planned',
    'in_production',
    'ready',
    'published',
    'archived',
  ],
  default: {
    create: jest.fn(),
    findAll: jest.fn(),
    findByPk: jest.fn(),
  },
}));
jest.mock('../../models/User.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/SocialMediaContentAsset.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../services/socialMediaThumbnailStorageService.js', () => ({
  SocialMediaThumbnailUnsafeContentError: class SocialMediaThumbnailUnsafeContentError extends Error {},
  SocialMediaThumbnailValidationError: class SocialMediaThumbnailValidationError extends Error {},
  deleteSocialMediaThumbnail: jest.fn(),
  openSocialMediaThumbnailStream: jest.fn(),
  storeSocialMediaThumbnail: jest.fn(),
}));
jest.mock('../../utils/logger.js', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn() },
}));

import type { Response } from 'express';
import { Op } from 'sequelize';
import SocialMediaContent from '../../models/SocialMediaContent';
import {
  openSocialMediaThumbnailStream,
  SocialMediaThumbnailUnsafeContentError,
  SocialMediaThumbnailValidationError,
  storeSocialMediaThumbnail,
} from '../../services/socialMediaThumbnailStorageService';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest';
import {
  archiveSocialMediaContent,
  createSocialMediaContent,
  listSelectableSocialMediaContent,
  serializeSocialMediaContent,
  serializeSocialMediaUser,
  streamSocialMediaThumbnail,
  updateSocialMediaContent,
  uploadSocialMediaThumbnail,
} from '../socialMediaContentController';

const mockCreate = SocialMediaContent.create as jest.Mock;
const mockFindAll = SocialMediaContent.findAll as jest.Mock;
const mockFindByPk = SocialMediaContent.findByPk as jest.Mock;
const mockStoreThumbnail = storeSocialMediaThumbnail as jest.Mock;
const mockOpenThumbnailStream = openSocialMediaThumbnailStream as jest.Mock;

const createResponse = () => {
  const response = {
    status: jest.fn(),
    json: jest.fn(),
    setHeader: jest.fn(),
    end: jest.fn(),
    headersSent: false,
  };
  response.status.mockReturnValue(response);
  response.json.mockReturnValue(response);
  return response as unknown as Response & { status: jest.Mock; json: jest.Mock };
};

const buildRecord = (overrides: Record<string, unknown> = {}) => {
  const record: Record<string, unknown> = {
    id: 41,
    title: 'Krakow nightlife in 15 seconds',
    idea: 'Cut from the square to the first bar and finish on the dance floor.',
    onVideoCaptions: 'POV: your first night in Krakow',
    platformCaption: 'One night. Four bars. A lot of new friends.',
    hashtags: ['krakow', 'nightlife'],
    targetPlatforms: ['instagram', 'tiktok'],
    status: 'planned',
    scheduledAt: null,
    publishedAt: null,
    driveProjectUrl: null,
    platformLinks: {},
    thumbnailUrl: null,
    thumbnailDriveFileId: null,
    thumbnailOriginalName: null,
    thumbnailMimeType: null,
    archivedAt: null,
    createdBy: 7,
    updatedBy: 7,
    createdByUser: null,
    updatedByUser: null,
    createdAt: new Date('2026-09-01T08:00:00.000Z'),
    updatedAt: new Date('2026-09-01T08:00:00.000Z'),
    ...overrides,
  };
  record.update = jest.fn(async (values: Record<string, unknown>) => {
    Object.assign(record, values);
    return record;
  });
  return record;
};

const completeBody = (overrides: Record<string, unknown> = {}) => ({
  title: 'Krakow nightlife in 15 seconds',
  idea: 'Cut from the square to the first bar and finish on the dance floor.',
  onVideoCaptions: 'POV: your first night in Krakow',
  platformCaption: 'One night. Four bars. A lot of new friends.',
  hashtags: ['#Krakow', 'nightlife', '#KRAKOW'],
  targetPlatforms: ['Instagram', 'TikTok'],
  status: 'planned',
  platformLinks: {
    Instagram: 'https://www.instagram.com/reel/example',
    TikTok: 'https://www.tiktok.com/@example/video/123',
  },
  ...overrides,
});

describe('Social Media content controller', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('stores bare deduplicated hashtags and owns the initial workflow defaults', async () => {
    const record = buildRecord({
      hashtags: ['krakow', 'nightlife'],
      status: 'idea',
      platformLinks: {},
    });
    mockCreate.mockResolvedValue(record);
    mockFindByPk.mockResolvedValue(record);
    const response = createResponse();

    await createSocialMediaContent(
      {
        body: completeBody(),
        authContext: { id: 7 },
      } as unknown as AuthenticatedRequest,
      response,
    );

    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      hashtags: ['krakow', 'nightlife'],
      targetPlatforms: ['instagram', 'tiktok'],
      status: 'idea',
      scheduledAt: null,
      publishedAt: null,
      platformLinks: {},
      createdBy: 7,
      updatedBy: 7,
    }));
    expect(response.status).toHaveBeenCalledWith(201);
    expect(response.json).toHaveBeenCalledWith(expect.objectContaining({
      item: expect.objectContaining({
        hashtags: ['krakow', 'nightlife'],
        platformLinks: {},
      }),
    }));
    expect((response.json.mock.calls[0][0] as { item: Record<string, unknown> }).item).not.toHaveProperty(
      'thumbnailDriveFileId',
    );
  });

  it('allows an idea draft while planning requirements are still incomplete', async () => {
    const record = buildRecord({
      status: 'idea',
      onVideoCaptions: '',
      hashtags: [],
      targetPlatforms: ['instagram', 'tiktok'],
    });
    mockCreate.mockResolvedValue(record);
    mockFindByPk.mockResolvedValue(record);
    const response = createResponse();

    await createSocialMediaContent(
      {
        body: completeBody({ onVideoCaptions: '', hashtags: [] }),
        authContext: { id: 7 },
      } as unknown as AuthenticatedRequest,
      response,
    );

    expect(response.status).toHaveBeenCalledWith(201);
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      status: 'idea',
      onVideoCaptions: '',
      hashtags: [],
      targetPlatforms: ['instagram', 'tiktok'],
    }));
  });

  it('ignores client attempts to create content in a later workflow stage', async () => {
    const idea = buildRecord({
      status: 'idea',
      publishedAt: null,
      platformLinks: {},
    });
    mockCreate.mockResolvedValue(idea);
    mockFindByPk.mockResolvedValue(idea);
    const response = createResponse();
    await createSocialMediaContent(
      {
        body: completeBody({
          status: 'published',
          publishedAt: '2026-09-01T10:00:00.000Z',
          platformLinks: {
            instagram: 'https://www.instagram.com/reel/example',
            tiktok: 'https://www.tiktok.com/@example/video/123',
          },
        }),
        authContext: { id: 7 },
      } as unknown as AuthenticatedRequest,
      response,
    );
    expect(mockCreate).toHaveBeenCalledWith(expect.objectContaining({
      status: 'idea',
      publishedAt: null,
      platformLinks: {},
    }));
  });

  it('attributes a new idea to the authenticated creator despite forged identity fields', async () => {
    const record = buildRecord({ status: 'idea', producedBy: null, publishedBy: null });
    mockCreate.mockResolvedValue(record);
    mockFindByPk.mockResolvedValue(record);
    const response = createResponse();
    await createSocialMediaContent({
      body: completeBody({
        createdBy: 44,
        producedBy: 45,
        publishedBy: 46,
        updatedBy: 47,
        productionStartedAt: '2026-08-01T12:00:00Z',
        readyAt: '2026-08-02T12:00:00Z',
        publishedAt: '2026-08-03T12:00:00Z',
        createdByUser: { id: 44, firstName: 'Forged creator' },
      }),
      authContext: { id: 7 },
    } as unknown as AuthenticatedRequest, response);

    expect(response.status).toHaveBeenCalledWith(201);
    const createdValues = mockCreate.mock.calls[0][0];
    expect(createdValues).toEqual(expect.objectContaining({ createdBy: 7, updatedBy: 7, publishedAt: null }));
    for (const key of ['producedBy', 'publishedBy', 'productionStartedAt', 'readyAt', 'createdByUser']) {
      expect(createdValues).not.toHaveProperty(key);
    }
  });

  it.each(['createdBy', 'producedBy', 'publishedBy'])('rejects generic edits to %s attribution', async (field) => {
    const record = buildRecord({ status: 'ready', producedBy: 8, publishedBy: null });
    mockFindByPk.mockResolvedValue(record);
    const response = createResponse();

    await updateSocialMediaContent({
      params: { id: '41' },
      body: { title: 'Revised title', [field]: 44 },
      authContext: { id: 99, roleSlug: 'owner' },
    } as unknown as AuthenticatedRequest, response);

    expect(response.status).toHaveBeenCalledWith(400);
    expect(record.update).not.toHaveBeenCalled();
  });

  it('returns creator, producer, and publisher identities with safe photo metadata and workflow timestamps', () => {
    const user = (id: number, overrides: Record<string, unknown> = {}) => ({
      id, firstName: `Person ${id}`, lastName: 'Staff', username: `user-${id}`,
      profilePhotoUrl: `https://images.example/user-${id}.jpg`,
      profilePhotoPath: `private/profile-photos/${id}/original.jpg`,
      password: 'private-password-hash', email: `private-${id}@example.com`,
      updatedAt: new Date('2026-09-01T09:00:00.000Z'),
      ...overrides,
    });
    const record = buildRecord({
      createdBy: 7, producedBy: 8, publishedBy: 9,
      createdByUser: user(7),
      producedByUser: user(8, { profilePhotoPath: null }),
      publishedByUser: user(9, { firstName: '', lastName: '', profilePhotoUrl: null }),
      productionStartedAt: new Date('2026-09-01T10:00:00.000Z'),
      readyAt: '2026-09-02T12:00:00+02:00',
      publishedAt: new Date('2026-09-03T10:00:00.000Z'),
    });

    const serialized = serializeSocialMediaContent(record as unknown as SocialMediaContent);
    expect(serialized).toEqual(expect.objectContaining({
      createdBy: 7, producedBy: 8, publishedBy: 9,
      createdByName: 'Person 7 Staff', producedByName: 'Person 8 Staff', publishedByName: 'user-9',
      createdAt: '2026-09-01T08:00:00.000Z', updatedAt: '2026-09-01T08:00:00.000Z',
      productionStartedAt: '2026-09-01T10:00:00.000Z', readyAt: '2026-09-02T10:00:00.000Z',
      publishedAt: '2026-09-03T10:00:00.000Z',
    }));
    expect(serialized.createdByUser).toEqual({
      id: 7, firstName: 'Person 7', lastName: 'Staff', username: 'user-7',
      profilePhotoUrl: 'https://images.example/user-7.jpg', hasStoredProfilePhoto: true,
      updatedAt: '2026-09-01T09:00:00.000Z',
    });
    expect(serialized.producedByUser).toEqual(expect.objectContaining({ hasStoredProfilePhoto: false }));
    expect(serialized.publishedByUser).toEqual(expect.objectContaining({ profilePhotoUrl: null, hasStoredProfilePhoto: true }));
    for (const identity of [serialized.createdByUser, serialized.producedByUser, serialized.publishedByUser]) {
      expect(identity).not.toHaveProperty('profilePhotoPath');
      expect(identity).not.toHaveProperty('password');
      expect(identity).not.toHaveProperty('email');
    }
    expect(JSON.stringify(serialized)).not.toContain('private/profile-photos/');
  });

  it('keeps unknown legacy producer identity and unavailable user records null without guessing', () => {
    const record = buildRecord({
      createdBy: 7, producedBy: null, publishedBy: 9,
      createdByUser: null, producedByUser: undefined, publishedByUser: null,
      productionStartedAt: null, readyAt: null, publishedAt: null,
    });
    expect(serializeSocialMediaContent(record as unknown as SocialMediaContent)).toEqual(expect.objectContaining({
      createdBy: 7, producedBy: null, publishedBy: 9,
      createdByUser: null, producedByUser: null, publishedByUser: null,
      createdByName: null, producedByName: null, publishedByName: null,
      productionStartedAt: null, readyAt: null, publishedAt: null,
    }));
    expect(serializeSocialMediaUser(undefined)).toBeNull();
  });

  it('includes ideas in selector results and marks them as not ready for task completion', async () => {
    const ideas = Array.from({ length: 101 }, (_, index) =>
      buildRecord({ id: index + 1, status: 'idea', hashtags: [], targetPlatforms: [] }));
    mockFindAll.mockResolvedValue([
      ...ideas,
      buildRecord({ id: 1002, status: 'planned' }),
    ]);
    const response = createResponse();

    await listSelectableSocialMediaContent(
      { query: {} } as unknown as AuthenticatedRequest,
      response,
    );

    expect(mockFindAll).toHaveBeenCalledWith(expect.objectContaining({
      where: { status: { [Op.ne]: 'archived' } },
    }));
    expect(mockFindAll.mock.calls[0][0]).not.toHaveProperty('limit');
    const payload = response.json.mock.calls[0][0] as { items: Array<Record<string, unknown>> };
    expect(payload.items).toHaveLength(102);
    expect(payload.items[0]).toEqual(expect.objectContaining({ id: 1, status: 'idea', isTaskReady: false }));
    expect(payload.items[101]).toEqual(expect.objectContaining({ id: 1002, status: 'planned', isTaskReady: true }));
  });

  it('archives instead of hard-deleting content', async () => {
    const record = buildRecord({ status: 'ready' });
    mockFindByPk.mockResolvedValue(record);
    const response = createResponse();

    await archiveSocialMediaContent(
      { params: { id: '41' }, authContext: { id: 22 } } as unknown as AuthenticatedRequest,
      response,
    );

    expect(record.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'archived',
      archivedAt: expect.any(Date),
      updatedBy: 22,
    }));
    expect(response.status).toHaveBeenCalledWith(200);
  });

  it('does not allow a published brief to be edited after it became task audit evidence', async () => {
    const record = buildRecord({
      status: 'published',
      publishedAt: new Date('2026-09-02T10:00:00.000Z'),
      publishedTaskLogId: 88,
    });
    mockFindByPk.mockResolvedValue(record);
    const response = createResponse();

    await updateSocialMediaContent({
      params: { id: '41' },
      body: { title: 'Changed after publishing' },
      authContext: { id: 7 },
    } as unknown as AuthenticatedRequest, response);

    expect(record.update).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(400);
    expect(response.json).toHaveBeenCalledWith({
      message: 'Published Social Media content cannot be edited because its brief is part of the completed task audit.',
    });
  });

  it('returns the stable authenticated thumbnail URL after a Drive upload', async () => {
    const record = buildRecord();
    mockFindByPk.mockResolvedValue(record);
    mockStoreThumbnail.mockResolvedValue({
      driveFileId: 'drive-file-1',
      thumbnailUrl: '/api/social-media/content/41/thumbnail',
      originalName: 'cover.webp',
      mimeType: 'image/webp',
    });
    const response = createResponse();

    await uploadSocialMediaThumbnail(
      {
        params: { id: '41' },
        authContext: { id: 7 },
        file: {
          originalname: 'cover.webp',
          mimetype: 'image/webp',
          buffer: Buffer.from('image'),
        },
      } as unknown as AuthenticatedRequest,
      response,
    );

    expect(record.update).toHaveBeenCalledWith(expect.objectContaining({
      thumbnailDriveFileId: 'drive-file-1',
      thumbnailUrl: '/api/social-media/content/41/thumbnail',
    }));
    expect(response.status).toHaveBeenCalledWith(200);

    mockStoreThumbnail.mockRejectedValueOnce(
      new SocialMediaThumbnailValidationError(
        'The thumbnail contents do not match the selected image format.',
      ),
    );
    const invalidResponse = createResponse();
    await uploadSocialMediaThumbnail(
      {
        params: { id: '41' },
        authContext: { id: 7 },
        file: {
          originalname: 'fake.webp',
          mimetype: 'image/webp',
          buffer: Buffer.from('not really an image'),
        },
      } as unknown as AuthenticatedRequest,
      invalidResponse,
    );
    expect(invalidResponse.status).toHaveBeenCalledWith(400);
    expect(invalidResponse.json).toHaveBeenCalledWith({
      message: 'The thumbnail contents do not match the selected image format.',
    });
  });

  it('streams only safe image content with anti-sniff and restrictive response headers', async () => {
    mockFindByPk.mockResolvedValue(buildRecord({ thumbnailDriveFileId: 'drive-file-1' }));
    const stream = {
      on: jest.fn().mockReturnThis(),
      pipe: jest.fn(),
    };
    mockOpenThumbnailStream.mockResolvedValue({ stream, mimeType: 'image/webp' });
    const response = createResponse();

    await streamSocialMediaThumbnail(
      { params: { id: '41' } } as unknown as AuthenticatedRequest,
      response,
    );

    expect(response.setHeader).toHaveBeenCalledWith('Content-Type', 'image/webp');
    expect(response.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
    expect(response.setHeader).toHaveBeenCalledWith(
      'Content-Security-Policy',
      "default-src 'none'; sandbox",
    );
    expect(response.setHeader).toHaveBeenCalledWith('Cross-Origin-Resource-Policy', 'same-origin');
    expect(stream.pipe).toHaveBeenCalledWith(response);

    mockOpenThumbnailStream.mockRejectedValueOnce(
      new SocialMediaThumbnailUnsafeContentError('Stored thumbnail has an unsupported image format.'),
    );
    const unsafeResponse = createResponse();
    await streamSocialMediaThumbnail(
      { params: { id: '41' } } as unknown as AuthenticatedRequest,
      unsafeResponse,
    );
    expect(unsafeResponse.status).toHaveBeenCalledWith(415);
    expect(unsafeResponse.json).toHaveBeenCalledWith({
      message: 'Stored thumbnail has an unsupported image format.',
    });
  });
});
