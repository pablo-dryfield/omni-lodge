import { Op } from 'sequelize';
import sequelize from '../config/database.js';
import AuditLog from '../models/AuditLog.js';
import ReviewArchive from '../models/ReviewArchive.js';
import ReviewDailySnapshot from '../models/ReviewDailySnapshot.js';
import ReviewSyncRun from '../models/ReviewSyncRun.js';
import logger from '../utils/logger.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { readOwnPublicReviews, type OwnCivitatisReviews } from './publicReviewReadService.js';

const PLATFORM = 'civitatis';

/** Public pages are a partial source: unseen archived reviews are always retained. */
export async function syncCivitatisReviewArchive(
  actorId: number | null = null,
  readSource: () => Promise<OwnCivitatisReviews> = () => readOwnPublicReviews('civitatis'),
) {
  await refreshConfigCacheKeys(['CIVITATIS_REVIEW_ARCHIVE_SYNC_ENABLED']);
  if (getConfigValue('CIVITATIS_REVIEW_ARCHIVE_SYNC_ENABLED') === false) {
    throw new Error('Saving Civitatis reviews is disabled in Control Panel.');
  }
  const run = await ReviewSyncRun.create({
    platform: PLATFORM, status: 'running', seenCount: 0, deletedCount: 0,
    startedAt: new Date(), completedAt: null, createdBy: actorId,
  });
  try {
    const source = await readSource();
    const reviews = [...new Map(source.reviews.map(review => [review.id, review])).values()];
    const now = new Date();
    return await sequelize.transaction(async transaction => {
      // Serializes page opens and the daily worker across backend processes.
      await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('omnilodge.review_archive.civitatis'))", { transaction });
      let inserted = 0;
      for (const review of reviews) {
        const fallback = Object.entries(review.variants).find(([, variant]) => variant.comment);
        const comment = review.originalComment ?? fallback?.[1].comment ?? null;
        const commentLanguage = review.originalComment ? review.originalLanguage : fallback?.[0] ?? review.originalLanguage;
        const values = {
          platform: PLATFORM, sourceReviewId: review.id, reviewerName: review.name,
          reviewerPhotoUrl: null, comment, rating: review.rating,
          // Source precision is a calendar day. Noon UTC preserves the Warsaw day;
          // the archive UI displays a date only, never this placeholder time.
          reviewCreatedAt: new Date(`${review.date}T12:00:00Z`),
          isDeleted: false, deletedDetectedAt: null, lastSeenAt: now, lastSeenRunId: run.id,
          rawPayload: {
            sourceDatePrecision: 'day', sourceCreatedAtLabel: review.date,
            civitatis: { originalLanguage: review.originalLanguage, commentLanguage,
              variants: review.variants, observedAt: source.observedAt, coverage: 'public-pages' },
          },
        };
        const existing = await ReviewArchive.findOne({ where: { platform: PLATFORM, sourceReviewId: review.id }, transaction });
        if (existing) await existing.update(values, { transaction });
        else {
          await ReviewArchive.create({ ...values, firstSeenAt: now, reviewUpdatedAt: null }, { transaction });
          inserted++;
        }
      }
      const archivedCount = await ReviewArchive.count({ where: { platform: PLATFORM }, transaction });
      const activeCount = await ReviewArchive.count({ where: { platform: PLATFORM, isDeleted: false }, transaction });
      const newReviewsCount = await ReviewArchive.count({ where: { platform: PLATFORM, firstSeenAt: { [Op.gte]: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) } }, transaction });
      await ReviewDailySnapshot.upsert({
        platform: PLATFORM, snapshotDate: now.toISOString().slice(0, 10), sourceTotalCount: null,
        averageRating: null, archivedCount, activeCount, deletedCount: archivedCount - activeCount,
        newReviewsCount, syncRunId: run.id,
      }, { conflictFields: ['platform', 'snapshot_date'], transaction });
      await run.update({ status: 'completed', seenCount: reviews.length, deletedCount: 0, completedAt: now }, { transaction });
      await AuditLog.create({ actorId, action: 'review-archive.civitatis.synced', entity: 'review-sync', entityId: String(run.id), metaJson: {
        platform: PLATFORM, partial: true, sourceObservedAt: source.observedAt,
        sourceUrls: source.sources.map(item => item.url), reviewIds: reviews.map(item => item.id),
        inserted, updated: reviews.length - inserted,
      } }, { transaction });
      return { runId: run.id, seen: reviews.length, inserted, deleted: 0, archivedCount, activeCount,
        partial: true, sourceTotalCount: null, observedAt: source.observedAt };
    });
  } catch (error) {
    try { await run.update({ status: 'failed', completedAt: new Date() }); }
    catch { logger.error('[review-sync] Unable to record the failed Civitatis sync run', { runId: run.id }); }
    throw error;
  }
}
