import { promises as fs } from 'fs';
import path from 'path';
import type { Response } from 'express';
import { Op, UniqueConstraintError, type Transaction } from 'sequelize';
import HttpError from '../errors/HttpError.js';
import { readSocialMediaPage, socialMediaReadSnapshot, SocialMediaPageValidationError } from '../utils/socialMediaReadPagination.js';
import AuditLog from '../models/AuditLog.js';
import SocialMediaContent from '../models/SocialMediaContent.js';
import SocialMediaContentAsset, {
  SOCIAL_MEDIA_CONTENT_ASSET_KINDS,
  type SocialMediaContentAssetKind,
} from '../models/SocialMediaContentAsset.js';
import User from '../models/User.js';
import {
  loadSocialMediaContent,
  serializeSocialMediaContent,
  serializeSocialMediaUser,
  SOCIAL_MEDIA_USER_ATTRIBUTES,
} from './socialMediaContentController.js';
import {
  checkSocialMediaProjectFolder,
  deleteSocialMediaAsset,
  ensureSocialMediaProjectFolder,
  SocialMediaAssetStorageValidationError,
  SocialMediaProjectFolderCheckUnavailableError,
  storeSocialMediaAsset,
} from '../services/socialMediaAssetStorageService.js';
import {
  completeTaskForSocialMediaPublication,
  replaceWithdrawnSocialMediaPublication,
  reassignPublishedSocialMediaTaskDate,
  SocialMediaPublishTaskConflictError,
  syncPublishedSocialMediaTaskEvidence,
  type SocialMediaTaskCompletionResult,
} from '../services/socialMediaPublishTaskService.js';
import {
  findRecoverableSocialMediaResumableUploads,
  finalizeSocialMediaResumableUpload,
  initiateSocialMediaResumableUpload,
  resolveTrustedSocialMediaUploadOrigin,
  SocialMediaResumableUploadPendingError,
} from '../services/socialMediaResumableUploadService.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import logger from '../utils/logger.js';
import { isSupportedFinalPhoto, missingSocialMediaProductionAssets } from '../services/socialMediaProductionMedia.js';

const BLOCKED_UPLOAD_EXTENSIONS = new Set([
  '.bat', '.cmd', '.com', '.cpl', '.exe', '.hta', '.html', '.htm', '.js', '.jse',
  '.msi', '.msp', '.pif', '.ps1', '.scr', '.svg', '.vbs', '.vbe', '.wsf',
]);
const FINAL_VIDEO_EXTENSIONS = new Set([
  '.avi', '.m4v', '.mkv', '.mov', '.mp4', '.mpeg', '.mpg', '.webm',
]);
const ASSET_UNIQUE_INDEX = 'social_media_content_assets_drive_file_id_uq';
const FOLDER_RECOVERABLE_STATUSES = new Set<SocialMediaContent['status']>([
  'planned',
  'in_production',
  'ready',
]);
const MISSING_FOLDER_RESET_MESSAGE =
  'The saved Google Drive project folder no longer exists. This content was moved back to Planned and its stale file records were cleared. Start production and create the folder again.';
const MISSING_PUBLISHED_FOLDER_MESSAGE =
  'The Google Drive project folder for this published content is missing or deleted. Published content was not changed. Restore the folder in Drive or contact an administrator before continuing.';

class SocialMediaWorkflowError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const parseId = (value: unknown, label = 'Content ID'): number => {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new SocialMediaWorkflowError(`${label} must be a positive integer.`);
  }
  return id;
};

const requireActorId = (req: AuthenticatedRequest): number => {
  const actorId = req.authContext?.id;
  if (!actorId) throw new SocialMediaWorkflowError('Authentication is required.', 401);
  return actorId;
};

const CROSS_USER_TASK_COMPLETION_ROLES = new Set(['admin', 'owner', 'manager']);

const normalizeRoleSlug = (value: string | null | undefined): string | null => {
  const normalized = value?.trim().toLowerCase().replace(/[\s_]+/gu, '-') ?? '';
  if (!normalized) return null;
  const collapsed = normalized.replace(/-/gu, '');
  if (collapsed === 'administrator') return 'admin';
  if (collapsed === 'mgr') return 'manager';
  return normalized;
};

const canCompleteAnotherUsersTask = (req: AuthenticatedRequest): boolean => {
  const roleCandidates = [
    req.authContext?.roleSlug,
    req.authContext?.userTypeSlug,
  ];
  return roleCandidates.some((value) => {
    const normalized = normalizeRoleSlug(value);
    return normalized != null && CROSS_USER_TASK_COMPLETION_ROLES.has(normalized);
  });
};

const assertCanManageAttribution = (req: AuthenticatedRequest): void => {
  if (!canCompleteAnotherUsersTask(req)) {
    throw new SocialMediaWorkflowError('Only an Admin, Administrator, Manager, or Owner can reassign contributors.', 403);
  }
};

const assertCanPublish = (req: AuthenticatedRequest): void => {
  const roles = [req.authContext?.roleSlug, req.authContext?.userTypeSlug, req.authContext?.roleName];
  if (roles.some((role) => normalizeRoleSlug(role)?.replace(/-/gu, '') === 'socialmedia')) {
    throw new SocialMediaWorkflowError('The Social Media role can create and produce ideas, but cannot publish content.', 403);
  }
};

const parseDateOnly = (value: unknown, label = 'planned date'): string => {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(normalized)) {
    throw new SocialMediaWorkflowError(`Choose a valid ${label}.`);
  }
  const [year, month, day] = normalized.split('-').map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  if (
    parsed.getUTCFullYear() !== year
    || parsed.getUTCMonth() !== month - 1
    || parsed.getUTCDate() !== day
  ) {
    throw new SocialMediaWorkflowError(`Choose a valid ${label}.`);
  }
  return normalized;
};

const normalizeUrl = (value: unknown, label: string): string => {
  if (typeof value !== 'string' || !value.trim()) {
    throw new SocialMediaWorkflowError(`${label} is required.`);
  }
  const normalized = value.trim();
  try {
    const parsed = new URL(normalized);
    if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Unsupported protocol');
  } catch {
    throw new SocialMediaWorkflowError(`${label} must be a valid http or https URL.`);
  }
  if (normalized.length > 4096) {
    throw new SocialMediaWorkflowError(`${label} cannot be longer than 4096 characters.`);
  }
  return normalized;
};

const normalizePublishLinks = (value: unknown): Record<string, string> => {
  const source = value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  return {
    instagram: normalizeUrl(source.instagram, 'Instagram link'),
    tiktok: normalizeUrl(source.tiktok, 'TikTok link'),
  };
};

const assertPlanningBrief = (content: SocialMediaContent): void => {
  const missing = [
    !content.onVideoCaptions?.trim() ? 'on-video captions' : null,
    !content.platformCaption?.trim() ? 'platform caption' : null,
    !Array.isArray(content.hashtags) || content.hashtags.length === 0 ? 'hashtags' : null,
  ].filter((value): value is string => Boolean(value));
  if (missing.length > 0) {
    throw new SocialMediaWorkflowError(
      `Complete ${missing.join(', ')} before moving this idea to Planned.`,
    );
  }
};

const assertStatus = (
  content: SocialMediaContent,
  expected: SocialMediaContent['status'],
  action: string,
): void => {
  if (content.status !== expected) {
    throw new SocialMediaWorkflowError(
      `Only ${expected.replace('_', ' ')} content can ${action}. Refresh the board and try again.`,
      409,
    );
  }
};

const assertProductionAssetsEditable = (
  content: SocialMediaContent,
  action: string,
): void => {
  if (!['in_production', 'ready'].includes(content.status)) {
    throw new SocialMediaWorkflowError(
      `Only in production or ready content can ${action}. Refresh the board and try again.`,
      409,
    );
  }
};

const isAssetUniqueConflict = (error: unknown): boolean => {
  if (!(error instanceof UniqueConstraintError)) return false;
  const databaseError = error as UniqueConstraintError & {
    parent?: { constraint?: string };
    original?: { constraint?: string };
  };
  const constraint = databaseError.parent?.constraint ?? databaseError.original?.constraint;
  return !constraint || constraint === ASSET_UNIQUE_INDEX;
};

const loadLockedContent = async (
  contentId: number,
  transaction: Transaction,
): Promise<SocialMediaContent> => {
  const content = await SocialMediaContent.findByPk(contentId, {
    transaction,
    lock: transaction.LOCK.UPDATE,
  });
  if (!content) throw new SocialMediaWorkflowError('Social Media content was not found.', 404);
  return content;
};

type ProjectFolderGuardResult = {
  folderAvailable: boolean;
  reset: boolean;
};

const resetMissingProjectFolder = async (
  content: SocialMediaContent,
  actorId: number,
  transaction: Transaction,
): Promise<ProjectFolderGuardResult> => {
  await SocialMediaContentAsset.destroy({
    where: { contentId: content.id },
    transaction,
  });
  await content.update({
    status: 'planned',
    driveProjectFolderId: null,
    driveProjectUrl: null,
    productionStartedAt: null,
    producedBy: null,
    readyAt: null,
    updatedBy: actorId,
  }, { transaction });
  return { folderAvailable: false, reset: true };
};

/**
 * Verifies persisted Drive state while the content row is locked. When Drive
 * confirms a folder is gone, all DB recovery changes occur in this same
 * transaction. Indeterminate Drive failures are thrown and leave DB state
 * untouched.
 */
const guardPersistedProjectFolder = async (
  content: SocialMediaContent,
  actorId: number,
  transaction: Transaction,
): Promise<ProjectFolderGuardResult> => {
  const folderId = content.driveProjectFolderId?.trim() ?? '';
  if (!folderId) {
    if (content.status === 'published') {
      throw new SocialMediaWorkflowError(MISSING_PUBLISHED_FOLDER_MESSAGE, 409);
    }
    // Starting production intentionally precedes folder creation, so an item
    // with no persisted folder metadata is not evidence of deletion. A stale
    // URL without its private ID is recoverable corruption and is reset.
    if (
      content.status === 'ready'
      || (FOLDER_RECOVERABLE_STATUSES.has(content.status) && Boolean(content.driveProjectUrl))
    ) {
      return resetMissingProjectFolder(content, actorId, transaction);
    }
    return { folderAvailable: false, reset: false };
  }

  const health = await checkSocialMediaProjectFolder(folderId);
  if (health.available) {
    if (content.driveProjectUrl !== health.driveProjectUrl) {
      await content.update({
        driveProjectUrl: health.driveProjectUrl,
        updatedBy: actorId,
      }, { transaction });
    }
    return { folderAvailable: true, reset: false };
  }

  if (content.status === 'published') {
    throw new SocialMediaWorkflowError(MISSING_PUBLISHED_FOLDER_MESSAGE, 409);
  }
  if (FOLDER_RECOVERABLE_STATUSES.has(content.status)) {
    return resetMissingProjectFolder(content, actorId, transaction);
  }
  return { folderAvailable: false, reset: false };
};

const throwWhenFolderWasReset = (result: ProjectFolderGuardResult): void => {
  if (result.reset) {
    throw new SocialMediaWorkflowError(MISSING_FOLDER_RESET_MESSAGE, 409);
  }
};

const requireSequelize = () => {
  if (!SocialMediaContent.sequelize) {
    throw new SocialMediaWorkflowError('Database connection is unavailable.', 500);
  }
  return SocialMediaContent.sequelize;
};

const loadCreatorFolderIdentity = async (
  content: SocialMediaContent,
  transaction: Transaction,
): Promise<{ creatorUserId: number | null; creatorFullName: string | null }> => {
  const creatorUserId = Number.isInteger(content.createdBy) && Number(content.createdBy) > 0
    ? Number(content.createdBy)
    : null;
  if (!creatorUserId) return { creatorUserId: null, creatorFullName: null };
  const creator = await User.findByPk(creatorUserId, {
    attributes: ['firstName', 'lastName'],
    transaction,
  });
  const creatorFullName = [creator?.firstName, creator?.lastName]
    .map((value) => String(value ?? '').trim())
    .filter(Boolean)
    .join(' ') || null;
  return { creatorUserId, creatorFullName };
};

const respondWithItem = async (res: Response, contentId: number): Promise<void> => {
  const content = await loadSocialMediaContent(contentId);
  if (!content) throw new SocialMediaWorkflowError('Social Media content was not found.', 404);
  res.status(200).json({ item: serializeSocialMediaContent(content) });
};

const respondError = (res: Response, error: unknown, fallback: string): void => {
  if (error instanceof UniqueConstraintError
    && (error.parent as { constraint?: string } | undefined)?.constraint === 'social_media_contents_published_task_log_id_uq') {
    res.status(409).json({ message: 'This task has already recorded another publication. Refresh the board and use "Replace a withdrawn post" if that post was taken down.' });
    return;
  }
  if (
    error instanceof SocialMediaWorkflowError
    || error instanceof SocialMediaPageValidationError
    || error instanceof HttpError
    || error instanceof SocialMediaResumableUploadPendingError
    || error instanceof SocialMediaAssetStorageValidationError
    || error instanceof SocialMediaProjectFolderCheckUnavailableError
    || error instanceof SocialMediaPublishTaskConflictError
  ) {
    const status = error instanceof SocialMediaWorkflowError || error instanceof HttpError
      ? error.status
      : error instanceof SocialMediaResumableUploadPendingError
        ? 409
      : error instanceof SocialMediaProjectFolderCheckUnavailableError
        ? 503
      : error instanceof SocialMediaPublishTaskConflictError
        ? 409
        : 400;
    res.status(status).json({ message: error.message });
    return;
  }
  logger.error(`${fallback}: ${error instanceof Error ? error.message : String(error)}`);
  res.status(500).json({ message: fallback });
};

export const planSocialMediaContent = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    const scheduledAt = parseDateOnly(req.body?.scheduledDate);
    await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      if (content.status !== 'idea' && content.scheduledAt === scheduledAt) {
        return;
      }
      if (content.status === 'idea') {
        assertPlanningBrief(content);
        await content.update({
          status: 'planned',
          scheduledAt,
          updatedBy: actorId,
        }, { transaction });
        return;
      }
      if (!['planned', 'in_production', 'ready', 'published'].includes(content.status)) {
        throw new SocialMediaWorkflowError(
          'Only planned or later active content can change its planned date.',
          409,
        );
      }
      await content.update({ scheduledAt, updatedBy: actorId }, { transaction });
      if (content.status === 'published') {
        await syncPublishedSocialMediaTaskEvidence({ content, actorId, transaction });
      }
    });
    await respondWithItem(res, contentId);
  } catch (error) {
    respondError(res, error, 'Failed to plan the Social Media idea.');
  }
};

export const startSocialMediaProduction = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      if (content.status === 'in_production') {
        return;
      }
      assertStatus(content, 'planned', 'start production');
      await content.update({
        status: 'in_production',
        productionStartedAt: new Date(),
        producedBy: actorId,
        updatedBy: actorId,
      }, { transaction });
    });
    await respondWithItem(res, contentId);
  } catch (error) {
    respondError(res, error, 'Failed to start Social Media production.');
  }
};

export const createSocialMediaProjectFolder = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    const folderGuard = await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      const guard = await guardPersistedProjectFolder(content, actorId, transaction);
      if (guard.reset) return guard;
      assertProductionAssetsEditable(content, 'create a project folder');
      const creatorIdentity = await loadCreatorFolderIdentity(content, transaction);
      // Keep the content row locked while Drive resolves/creates the stable
      // folder. That serializes this external side effect with Ready/publish
      // transitions and concurrent folder requests.
      const folder = await ensureSocialMediaProjectFolder({
        contentId,
        title: content.title,
        existingFolderId: content.driveProjectFolderId,
        ...creatorIdentity,
      });
      await content.update({
        driveProjectFolderId: folder.folderId,
        driveProjectUrl: folder.driveProjectUrl,
        updatedBy: actorId,
      }, { transaction });
      return { folderAvailable: true, reset: false };
    });
    throwWhenFolderWasReset(folderGuard);
    await respondWithItem(res, contentId);
  } catch (error) {
    respondError(res, error, 'Failed to create the Social Media Drive folder.');
  }
};

export const checkSocialMediaProjectFolderHealth = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    const result = await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      return guardPersistedProjectFolder(content, actorId, transaction);
    });
    const content = await loadSocialMediaContent(contentId);
    if (!content) throw new SocialMediaWorkflowError('Social Media content was not found.', 404);
    res.status(200).json({
      item: serializeSocialMediaContent(content),
      folderAvailable: result.folderAvailable,
      reset: result.reset,
    });
  } catch (error) {
    respondError(res, error, 'Failed to verify the Social Media Drive folder.');
  }
};

const validateAssetFile = (
  file: Express.Multer.File,
  kind: SocialMediaContentAssetKind,
): void => {
  if (!file.path || !file.size) {
    throw new SocialMediaWorkflowError('Choose a non-empty file to upload.');
  }
  const extension = path.extname(file.originalname).toLowerCase();
  if (BLOCKED_UPLOAD_EXTENSIONS.has(extension)) {
    throw new SocialMediaWorkflowError('That file type is not allowed in Social Media projects.');
  }
  if (kind === 'final_image' && !isSupportedFinalPhoto(file.originalname, file.mimetype)) {
    throw new SocialMediaWorkflowError('The final photo must be a supported image file.');
  }
  if (
    kind === 'final_video'
    && !file.mimetype.toLowerCase().startsWith('video/')
    && !FINAL_VIDEO_EXTENSIONS.has(extension)
  ) {
    throw new SocialMediaWorkflowError('The final video must be a supported video file.');
  }
};

type AssetUploadMetadata = {
  kind: SocialMediaContentAssetKind;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
};

const parseAssetUploadMetadata = (body: unknown): AssetUploadMetadata => {
  const source = body && typeof body === 'object' && !Array.isArray(body)
    ? body as Record<string, unknown>
    : {};
  const kind = typeof source.assetType === 'string'
    ? source.assetType.trim() as SocialMediaContentAssetKind
    : '' as SocialMediaContentAssetKind;
  if (!SOCIAL_MEDIA_CONTENT_ASSET_KINDS.includes(kind)) {
    throw new SocialMediaWorkflowError('Choose a valid asset type.');
  }
  const originalName = typeof source.originalName === 'string' ? source.originalName.trim() : '';
  if (!originalName) throw new SocialMediaWorkflowError('The file name is required.');
  const mimeType = typeof source.mimeType === 'string'
    ? source.mimeType.trim().slice(0, 255)
    : '';
  const sizeBytes = Number(source.sizeBytes);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes <= 0) {
    throw new SocialMediaWorkflowError('Choose a non-empty file to upload.');
  }
  if (sizeBytes > 2 * 1024 * 1024 * 1024) {
    throw new SocialMediaWorkflowError('Social Media files cannot be larger than 2 GB.');
  }
  if (kind === 'final_image' && !isSupportedFinalPhoto(originalName, mimeType)) {
    throw new SocialMediaWorkflowError('The final photo must be a supported image file.');
  }
  const extension = path.extname(originalName).toLowerCase();
  if (BLOCKED_UPLOAD_EXTENSIONS.has(extension)) {
    throw new SocialMediaWorkflowError('That file type is not allowed in Social Media projects.');
  }
  if (
    kind === 'final_video'
    && !mimeType.toLowerCase().startsWith('video/')
    && !FINAL_VIDEO_EXTENSIONS.has(extension)
  ) {
    throw new SocialMediaWorkflowError('The final video must be a supported video file.');
  }
  return {
    kind,
    originalName,
    mimeType: mimeType || 'application/octet-stream',
    sizeBytes,
  };
};

const updateAfterProductionAssetChange = async (
  content: SocialMediaContent,
  actorId: number,
  transaction: Transaction,
): Promise<void> => {
  let losesReadyRequirement = false;
  if (content.status === 'ready') {
    const assets = await SocialMediaContentAsset.findAll({
      where: { contentId: content.id }, attributes: ['kind'], transaction,
      lock: transaction.LOCK.SHARE,
    });
    losesReadyRequirement = missingSocialMediaProductionAssets(assets.map(asset => asset.kind)).length > 0;
  }
  await content.update({
    ...(losesReadyRequirement ? { status: 'in_production', readyAt: null } : {}),
    updatedBy: actorId,
  }, { transaction });
};

const assertRegisteredAssetMatches = (
  existing: SocialMediaContentAsset,
  stored: Awaited<ReturnType<typeof finalizeSocialMediaResumableUpload>>,
  expectedKind: SocialMediaContentAssetKind,
): void => {
  if (
    existing.kind !== expectedKind
    || existing.originalName !== stored.originalName
    || existing.mimeType !== stored.mimeType
    || Number(existing.sizeBytes) !== stored.sizeBytes
  ) {
    throw new SocialMediaWorkflowError(
      'This Google Drive file is already registered with different upload metadata.',
      409,
    );
  }
};

export const initiateSocialMediaAssetUpload = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    const metadata = parseAssetUploadMetadata(req.body);
    const outcome = await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      const folderGuard = await guardPersistedProjectFolder(content, actorId, transaction);
      if (folderGuard.reset) return { folderGuard, upload: null };
      assertProductionAssetsEditable(content, 'receive production assets');
      if (!content.driveProjectFolderId || !content.driveProjectUrl) {
        throw new SocialMediaWorkflowError('Create the Drive project folder before uploading assets.');
      }
      const recoverableUploads = await findRecoverableSocialMediaResumableUploads({
        contentId,
        title: content.title,
        folderId: content.driveProjectFolderId,
        kind: metadata.kind,
        originalName: metadata.originalName,
        mimeType: metadata.mimeType,
        sizeBytes: metadata.sizeBytes,
      });
      const unregisteredRecoveries: Array<
        Awaited<ReturnType<typeof finalizeSocialMediaResumableUpload>>
      > = [];
      let registeredRecoveryFound = false;
      for (const stored of recoverableUploads) {
        const existing = await SocialMediaContentAsset.findOne({
          where: { driveFileId: stored.driveFileId },
          transaction,
        });
        if (existing) {
          assertRegisteredAssetMatches(existing, stored, metadata.kind);
          if (existing.contentId !== contentId) {
            throw new SocialMediaWorkflowError(
              'This recovered Google Drive file is registered to different Social Media content.',
              409,
            );
          }
          registeredRecoveryFound = true;
          continue;
        }
        unregisteredRecoveries.push(stored);
      }

      const recoverable = unregisteredRecoveries[0];
      if (recoverable) {
        assertProductionAssetsEditable(content, 'receive production assets');
        await SocialMediaContentAsset.create({
          contentId,
          kind: metadata.kind,
          originalName: recoverable.originalName,
          mimeType: recoverable.mimeType,
          sizeBytes: recoverable.sizeBytes,
          driveFileId: recoverable.driveFileId,
          webViewUrl: recoverable.webViewUrl,
          uploadedBy: actorId,
        }, { transaction });
        await updateAfterProductionAssetChange(content, actorId, transaction);
        return { folderGuard, upload: null, recovered: true };
      }

      // An exact app-tagged file already registered for this content makes a
      // repeated session-start request idempotent. Unregistered matches above
      // take priority because they represent the interrupted completion this
      // recovery path exists to repair.
      if (registeredRecoveryFound) {
        return { folderGuard, upload: null, recovered: true };
      }

      const upload = await initiateSocialMediaResumableUpload({
        contentId,
        title: content.title,
        folderId: content.driveProjectFolderId,
        kind: metadata.kind,
        originalName: metadata.originalName,
        mimeType: metadata.mimeType,
        sizeBytes: metadata.sizeBytes,
      }, {
        browserOrigin: resolveTrustedSocialMediaUploadOrigin(
          typeof req.get === 'function' ? req.get('origin') : undefined,
          typeof req.get === 'function' ? req.get('referer') : undefined,
        ),
      });
      return { folderGuard, upload, recovered: false };
    });
    throwWhenFolderWasReset(outcome.folderGuard);
    if (outcome.recovered) {
      const content = await loadSocialMediaContent(contentId);
      if (!content) throw new SocialMediaWorkflowError('Social Media content was not found.', 404);
      res.status(200).json({
        item: serializeSocialMediaContent(content),
        recoveredUpload: true,
      });
      return;
    }
    if (!outcome.upload) {
      throw new SocialMediaWorkflowError('Create the Drive project folder before uploading assets.');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.status(201).json(outcome.upload);
  } catch (error) {
    respondError(res, error, 'Failed to start the Social Media asset upload.');
  }
};

export const finalizeSocialMediaAssetUpload = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  let driveFileIdToClean: string | null = null;
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    const metadata = parseAssetUploadMetadata(req.body);
    const driveFileId = typeof req.body?.driveFileId === 'string'
      ? req.body.driveFileId.trim()
      : '';
    const uploadToken = typeof req.body?.uploadToken === 'string'
      ? req.body.uploadToken.trim()
      : '';
    if (!uploadToken) {
      throw new SocialMediaWorkflowError('The resumable upload receipt is incomplete.');
    }

    try {
      const folderGuard = await requireSequelize().transaction(async (transaction) => {
        const content = await loadLockedContent(contentId, transaction);
        const guard = await guardPersistedProjectFolder(content, actorId, transaction);
        if (guard.reset) return guard;
        if (!content.driveProjectFolderId || !content.driveProjectUrl) {
          throw new SocialMediaWorkflowError('Create the Drive project folder before uploading assets.');
        }
        const stored = await finalizeSocialMediaResumableUpload({
          contentId,
          title: content.title,
          folderId: content.driveProjectFolderId,
          kind: metadata.kind,
          originalName: metadata.originalName,
          mimeType: metadata.mimeType,
          sizeBytes: metadata.sizeBytes,
          driveFileId,
          uploadToken,
        });
        // Verify the private Drive receipt before considering a retry
        // idempotent. The lookup is also inside the parent row lock so two
        // concurrent completions cannot both miss it.
        const existing = await SocialMediaContentAsset.findOne({
          where: { driveFileId: stored.driveFileId },
          transaction,
        });
        if (existing) {
          assertRegisteredAssetMatches(existing, stored, metadata.kind);
          if (existing.contentId !== contentId) {
            throw new SocialMediaWorkflowError(
              'This Google Drive file is already registered to different Social Media content.',
              409,
            );
          }
          return guard;
        }
        driveFileIdToClean = stored.driveFileId;
        assertProductionAssetsEditable(content, 'receive production assets');
        await SocialMediaContentAsset.create({
          contentId,
          kind: metadata.kind,
          originalName: stored.originalName,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          driveFileId: stored.driveFileId,
          webViewUrl: stored.webViewUrl,
          uploadedBy: actorId,
        }, { transaction });
        await updateAfterProductionAssetChange(content, actorId, transaction);
        return guard;
      });
      throwWhenFolderWasReset(folderGuard);
    } catch (error) {
      if (isAssetUniqueConflict(error)) {
        throw new SocialMediaWorkflowError(
          'This file is already registered. Refresh the production files before trying again.',
          409,
        );
      }
      throw error;
    }
    driveFileIdToClean = null;
    await respondWithItem(res, contentId);
  } catch (error) {
    if (driveFileIdToClean) {
      try {
        await deleteSocialMediaAsset(driveFileIdToClean);
      } catch (cleanupError) {
        logger.warn(
          `Unable to remove an unregistered resumable Social Media upload: ${
            cleanupError instanceof Error ? cleanupError.message : String(cleanupError)
          }`,
        );
      }
    }
    respondError(res, error, 'Failed to finish the Social Media asset upload.');
  }
};

export const uploadSocialMediaAsset = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  let uploadedDriveFileId: string | null = null;
  const tempPath = req.file?.path ?? null;
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    const kind = typeof req.body?.assetType === 'string'
      ? req.body.assetType.trim() as SocialMediaContentAssetKind
      : '' as SocialMediaContentAssetKind;
    if (!SOCIAL_MEDIA_CONTENT_ASSET_KINDS.includes(kind)) {
      throw new SocialMediaWorkflowError('Choose a valid asset type.');
    }
    const uploadFile = req.file;
    if (!uploadFile) throw new SocialMediaWorkflowError('Choose a file to upload.');
    validateAssetFile(uploadFile, kind);

    try {
      const folderGuard = await requireSequelize().transaction(async (transaction) => {
        const content = await loadLockedContent(contentId, transaction);
        const guard = await guardPersistedProjectFolder(content, actorId, transaction);
        if (guard.reset) return guard;
        assertProductionAssetsEditable(content, 'receive production assets');
        if (!content.driveProjectFolderId || !content.driveProjectUrl) {
          throw new SocialMediaWorkflowError('Create the Drive project folder before uploading assets.');
        }

        // Keep the parent row lock through the streamed upload and metadata
        // insert so Ready cannot race past an in-flight upload.
        const stored = await storeSocialMediaAsset({
          contentId,
          title: content.title,
          folderId: content.driveProjectFolderId,
          kind,
          tempPath: uploadFile.path,
          originalName: uploadFile.originalname,
          mimeType: uploadFile.mimetype,
          sizeBytes: uploadFile.size,
        });
        uploadedDriveFileId = stored.driveFileId;
        await SocialMediaContentAsset.create({
          contentId,
          kind,
          originalName: stored.originalName,
          mimeType: stored.mimeType,
          sizeBytes: stored.sizeBytes,
          driveFileId: stored.driveFileId,
          webViewUrl: stored.webViewUrl,
          uploadedBy: actorId,
        }, { transaction });
        await updateAfterProductionAssetChange(content, actorId, transaction);
        return guard;
      });
      throwWhenFolderWasReset(folderGuard);
    } catch (error) {
      if (isAssetUniqueConflict(error)) {
        throw new SocialMediaWorkflowError(
          'This file is already registered. Refresh the production files before trying again.',
          409,
        );
      }
      throw error;
    }
    uploadedDriveFileId = null;
    await respondWithItem(res, contentId);
  } catch (error) {
    if (uploadedDriveFileId) {
      try {
        await deleteSocialMediaAsset(uploadedDriveFileId);
      } catch (cleanupError) {
        logger.warn(`Unable to remove a failed Social Media Drive upload: ${(cleanupError as Error).message}`);
      }
    }
    respondError(res, error, 'Failed to upload the Social Media asset.');
  } finally {
    if (tempPath) {
      try {
        await fs.unlink(tempPath);
      } catch (error) {
        const code = (error as NodeJS.ErrnoException).code;
        if (code !== 'ENOENT') logger.warn(`Unable to remove Social Media upload temp file: ${(error as Error).message}`);
      }
    }
  }
};

export const removeSocialMediaAsset = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  let driveFileIdToDelete: string | null = null;
  try {
    const contentId = parseId(req.params.id);
    const assetId = parseId(req.params.assetId, 'Asset ID');
    const actorId = requireActorId(req);
    const folderGuard = await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      const guard = await guardPersistedProjectFolder(content, actorId, transaction);
      if (guard.reset) return guard;
      assertProductionAssetsEditable(content, 'remove production assets');
      if (!guard.folderAvailable) {
        throw new SocialMediaWorkflowError(
          'Create the Drive project folder before managing production assets.',
          409,
        );
      }
      const asset = await SocialMediaContentAsset.findOne({
        where: { id: assetId, contentId },
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!asset) throw new SocialMediaWorkflowError('Social Media asset was not found.', 404);
      driveFileIdToDelete = asset.driveFileId;
      // Commit metadata removal first. If Drive cleanup later fails the only
      // inconsistency is an unreferenced orphan, never a DB row pointing to a
      // file that has already disappeared.
      await asset.destroy({ transaction });
      await updateAfterProductionAssetChange(content, actorId, transaction);
      return guard;
    });
    throwWhenFolderWasReset(folderGuard);
    if (driveFileIdToDelete) {
      try {
        await deleteSocialMediaAsset(driveFileIdToDelete);
      } catch (cleanupError) {
        logger.warn(
          `Unable to remove orphaned Social Media Drive asset ${driveFileIdToDelete}: ${
            cleanupError instanceof Error ? cleanupError.message : String(cleanupError)
          }`,
        );
      }
    }
    await respondWithItem(res, contentId);
  } catch (error) {
    respondError(res, error, 'Failed to remove the Social Media asset.');
  }
};

export const markSocialMediaReady = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    const folderGuard = await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      const guard = await guardPersistedProjectFolder(content, actorId, transaction);
      if (guard.reset) return guard;
      if (content.status === 'ready') {
        return guard;
      }
      assertStatus(content, 'in_production', 'be marked ready');
      if (!content.driveProjectFolderId || !content.driveProjectUrl) {
        throw new SocialMediaWorkflowError('Create the Drive project folder before marking this content ready.');
      }
      const assets = await SocialMediaContentAsset.findAll({
        where: { contentId },
        attributes: ['kind'],
        transaction,
        lock: transaction.LOCK.SHARE,
      });
      const missing = missingSocialMediaProductionAssets(assets.map(asset => asset.kind));
      if (missing.length > 0) {
        throw new SocialMediaWorkflowError(
          `Upload ${missing.join(', ')} before marking this content ready.`,
        );
      }
      await content.update({
        status: 'ready',
        readyAt: new Date(),
        updatedBy: actorId,
      }, { transaction });
      return guard;
    });
    throwWhenFolderWasReset(folderGuard);
    await respondWithItem(res, contentId);
  } catch (error) {
    respondError(res, error, 'Failed to mark the Social Media content ready.');
  }
};

export const publishSocialMediaContent = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    assertCanPublish(req);
    const platformLinks = normalizePublishLinks(req.body?.platformLinks);
    let replacement: { contentId: number; expectedPublishedAt: string; reason: string } | null = null;
    if (req.body?.replacement != null) {
      const input = req.body.replacement;
      if (!input || typeof input !== 'object' || Array.isArray(input)
        || typeof input.expectedPublishedAt !== 'string'
        || !Number.isFinite(Date.parse(input.expectedPublishedAt))
        || new Date(input.expectedPublishedAt).toISOString() !== input.expectedPublishedAt
        || typeof input.reason !== 'string') {
        throw new SocialMediaWorkflowError('Choose the withdrawn publication and explain why it was taken down.');
      }
      replacement = { contentId: parseId(input.contentId, 'Previous content ID'),
        expectedPublishedAt: input.expectedPublishedAt, reason: input.reason };
      if (replacement.contentId === contentId) throw new SocialMediaWorkflowError('Choose a different post to replace.');
    }
    let taskCompletion: SocialMediaTaskCompletionResult | null = null;
    const folderGuard = await requireSequelize().transaction(async (transaction) => {
      const content = await SocialMediaContent.findByPk(contentId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!content) throw new SocialMediaWorkflowError('Social Media content was not found.', 404);
      const guard = await guardPersistedProjectFolder(content, actorId, transaction);
      if (guard.reset) return guard;
      if (!guard.folderAvailable) {
        throw new SocialMediaWorkflowError(
          'Create the Drive project folder before publishing this content.',
          409,
        );
      }

      if (content.status === 'published') {
        if (
          content.publishedBy !== actorId
          || content.platformLinks?.instagram !== platformLinks.instagram
          || content.platformLinks?.tiktok !== platformLinks.tiktok
        ) {
          throw new SocialMediaWorkflowError('This content has already been published.', 409);
        }
        taskCompletion = await completeTaskForSocialMediaPublication({
          content,
          actorId,
          allowCrossUserCompletion: canCompleteAnotherUsersTask(req),
          publishedAt: content.publishedAt ?? new Date(),
          platformLinks,
          transaction,
        });
        return guard;
      }

      assertStatus(content, 'ready', 'be published');
      const publishedAt = new Date();
      const publishParams = {
        content,
        actorId,
        allowCrossUserCompletion: canCompleteAnotherUsersTask(req),
        publishedAt,
        platformLinks,
        transaction,
      };
      taskCompletion = replacement
        ? await replaceWithdrawnSocialMediaPublication({ ...publishParams,
          previousContent: await loadLockedContent(replacement.contentId, transaction),
          expectedPublishedAt: replacement.expectedPublishedAt, reason: replacement.reason })
        : await completeTaskForSocialMediaPublication(publishParams);
      await content.update({
        status: 'published',
        publishedAt,
        publishedBy: actorId,
        publishedTaskLogId: taskCompletion.taskLogId,
        platformLinks,
        updatedBy: actorId,
      }, { transaction });
      return guard;
    });
    throwWhenFolderWasReset(folderGuard);
    const content = await loadSocialMediaContent(contentId);
    if (!content) throw new SocialMediaWorkflowError('Social Media content was not found.', 404);
    res.status(200).json({
      item: serializeSocialMediaContent(content),
      taskCompletion,
    });
  } catch (error) {
    respondError(res, error, 'Failed to publish the Social Media content.');
  }
};

export const updatePublishedSocialMediaLinks = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const contentId = parseId(req.params.id);
    const actorId = requireActorId(req);
    assertCanPublish(req);
    const platformLinks = normalizePublishLinks(req.body?.platformLinks);
    await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      assertStatus(content, 'published', 'have its publication links edited');
      const previousPlatformLinks = {
        instagram: content.platformLinks?.instagram ?? '',
        tiktok: content.platformLinks?.tiktok ?? '',
      };
      const changed = previousPlatformLinks.instagram !== platformLinks.instagram
        || previousPlatformLinks.tiktok !== platformLinks.tiktok;
      if (changed) {
        const editedAt = new Date();
        await content.update({
          platformLinks,
          updatedBy: actorId,
        }, { transaction });
        await syncPublishedSocialMediaTaskEvidence({
          content,
          actorId,
          transaction,
          linkEdit: { editedAt, previousPlatformLinks },
        });
        return;
      }
      // An exact retry remains idempotent while also repairing stale linked
      // snapshots left by an interrupted legacy workflow.
      await syncPublishedSocialMediaTaskEvidence({ content, actorId, transaction });
    });
    await respondWithItem(res, contentId);
  } catch (error) {
    respondError(res, error, 'Failed to update the Social Media publication links.');
  }
};

export const updateSocialMediaPublicationDate = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const actorId = requireActorId(req);
    // Module update permission alone is not enough for historical corrections.
    if (!canCompleteAnotherUsersTask(req)) {
      throw new SocialMediaWorkflowError(
        'Only an Admin, Administrator, Manager, or Owner can edit the publish date.',
        403,
      );
    }
    const contentId = parseId(req.params.id);
    const publishedDate = parseDateOnly(req.body?.publishedDate, 'publish date');
    const expectedPublishedAt = typeof req.body?.expectedPublishedAt === 'string'
      ? new Date(req.body.expectedPublishedAt).getTime()
      : NaN;
    if (!Number.isFinite(expectedPublishedAt)) {
      throw new SocialMediaWorkflowError('Refresh the board before editing the publish date.', 400);
    }

    const result = await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      assertStatus(content, 'published', 'have its publish date edited');
      if (!content.publishedAt || content.publishedAt.getTime() !== expectedPublishedAt) {
        throw new SocialMediaWorkflowError(
          'The publish date has changed since you opened this item. Refresh the board and try again.',
          409,
        );
      }
      const correction = await reassignPublishedSocialMediaTaskDate({
        content,
        actorId,
        publishedDate,
        transaction,
      });
      if (
        content.publishedAt.getTime() !== correction.publishedAt.getTime()
        || content.publishedTaskLogId !== correction.taskCompletion.taskLogId
      ) {
        await content.update({
          publishedAt: correction.publishedAt,
          publishedTaskLogId: correction.taskCompletion.taskLogId,
          updatedBy: actorId,
        }, { transaction });
      }
      return correction;
    });
    const content = await loadSocialMediaContent(contentId);
    if (!content) throw new SocialMediaWorkflowError('Social Media content was not found.', 404);
    res.status(200).json({
      item: serializeSocialMediaContent(content),
      previousTaskLogId: result.previousTaskLogId,
      taskCompletion: result.taskCompletion,
    });
  } catch (error) {
    respondError(res, error, 'Failed to update the Social Media publish date.');
  }
};

export const listSocialMediaAttributionUsers = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    requireActorId(req);
    assertCanManageAttribution(req);
    const page = await readSocialMediaPage(req.query);
    if (page) {
      const result = await socialMediaReadSnapshot(async transaction => {
        const where = { status: true, approved: true };
        const total = await User.count({ where, transaction });
        const rows = page.summaryOnly ? [] : await User.findAll({ where, attributes: SOCIAL_MEDIA_USER_ATTRIBUTES,
          order: [['firstName','ASC'],['lastName','ASC'],['id','ASC']], limit: page.limit+1, offset: page.offset, transaction });
        const items = rows.slice(0,page.limit).map(serializeSocialMediaUser), hasMore = !page.summaryOnly && rows.length > page.limit;
        return { items, total, offset: page.offset, limit: page.limit, hasMore, nextOffset: hasMore ? page.offset+items.length : null, summaryOnly: page.summaryOnly };
      });
      res.status(200).json(result);
      return;
    }
    const users = await User.findAll({
      where: { status: true, approved: true },
      attributes: SOCIAL_MEDIA_USER_ATTRIBUTES,
      order: [['firstName', 'ASC'], ['lastName', 'ASC'], ['id', 'ASC']],
    });
    res.status(200).json({ items: users.map(serializeSocialMediaUser) });
  } catch (error) {
    respondError(res, error, 'Failed to load Social Media contributors.');
  }
};

export const updateSocialMediaAttribution = async (
  req: AuthenticatedRequest,
  res: Response,
): Promise<void> => {
  try {
    const actorId = requireActorId(req);
    assertCanManageAttribution(req);
    const contentId = parseId(req.params.id);
    const expectedUpdatedAt = typeof req.body?.expectedUpdatedAt === 'string'
      ? new Date(req.body.expectedUpdatedAt).getTime()
      : NaN;
    if (!Number.isFinite(expectedUpdatedAt)) {
      throw new SocialMediaWorkflowError('Refresh the board before reassigning contributors.');
    }
    const fields = ['createdBy', 'producedBy', 'publishedBy'] as const;
    const changes: Partial<Record<typeof fields[number], number | null>> = {};
    for (const field of fields) {
      if (!Object.prototype.hasOwnProperty.call(req.body, field)) continue;
      changes[field] = field === 'producedBy' && req.body[field] === null
        ? null
        : parseId(req.body[field], field);
    }
    await requireSequelize().transaction(async (transaction) => {
      const content = await loadLockedContent(contentId, transaction);
      if (content.updatedAt.getTime() !== expectedUpdatedAt) {
        throw new SocialMediaWorkflowError('This idea has changed. Refresh the board before reassigning contributors.', 409);
      }
      if (content.status === 'archived') {
        throw new SocialMediaWorkflowError('Archived content cannot be reassigned.', 409);
      }
      if ('producedBy' in changes && !content.productionStartedAt) {
        throw new SocialMediaWorkflowError('Start production before assigning production credit.', 409);
      }
      if ('publishedBy' in changes && (content.status !== 'published' || !content.publishedAt)) {
        throw new SocialMediaWorkflowError('Publish the content before assigning publication credit.', 409);
      }
      const previous = { createdBy: content.createdBy, producedBy: content.producedBy ?? null, publishedBy: content.publishedBy };
      for (const field of fields) {
        if (changes[field] === previous[field]) delete changes[field];
      }
      if (!Object.keys(changes).length) return;
      const ids = [...new Set(Object.values(changes).filter((id): id is number => id != null))];
      if (ids.length > 0) {
        const users = await User.findAll({
          where: { id: { [Op.in]: ids }, status: true, approved: true },
          attributes: ['id'], transaction, lock: transaction.LOCK.SHARE,
        });
        if (users.length !== ids.length) {
          throw new SocialMediaWorkflowError('Choose an active, approved user for each contributor.');
        }
      }
      // Attribution is separate from who performed the authenticated action
      // and from task/payroll ownership. Preserve both in the audit trail.
      await content.update({ ...changes, updatedBy: actorId }, { transaction });
      await AuditLog.create({
        actorId,
        action: 'social_media.attribution_changed',
        entity: 'social_media_content',
        entityId: String(content.id),
        metaJson: { previous, current: { ...previous, ...changes }, publishedTaskLogId: content.publishedTaskLogId },
      }, { transaction });
    });
    await respondWithItem(res, contentId);
  } catch (error) {
    respondError(res, error, 'Failed to reassign Social Media contributors.');
  }
};
