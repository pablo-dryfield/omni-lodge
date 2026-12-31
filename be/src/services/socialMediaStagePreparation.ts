import type SocialMediaContent from '../models/SocialMediaContent.js';
import HttpError from '../errors/HttpError.js';

export const parseSocialMediaStageDate = (value: unknown, label = 'planned date'): string => {
  const normalized = typeof value === 'string' ? value.trim() : '';
  if (!/^\d{4}-\d{2}-\d{2}$/u.test(normalized)) throw new HttpError(400, `Choose a valid ${label}.`);
  const [year, month, day] = normalized.split('-').map(Number), date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) throw new HttpError(400, `Choose a valid ${label}.`);
  return normalized;
};
export const assertSocialMediaPlanningBrief = (content: Pick<SocialMediaContent, 'onVideoCaptions' | 'platformCaption' | 'hashtags'>): void => {
  const missing = [!content.onVideoCaptions?.trim() ? 'on-video captions' : null,
    !content.platformCaption?.trim() ? 'platform caption' : null,
    !Array.isArray(content.hashtags) || content.hashtags.length === 0 ? 'hashtags' : null].filter(Boolean);
  if (missing.length) throw new HttpError(400, `Complete ${missing.join(', ')} before moving this idea to Planned.`);
};
/** MCP published-date corrections need a separate task-aware contract. This
 * does not remove the existing native UI's published-date workflow. */
export const assertUnpublishedSocialMediaStage = (content: Pick<SocialMediaContent, 'status' | 'publishedAt' | 'publishedTaskLogId'>): void => {
  if (content.status === 'published' || content.publishedAt || content.publishedTaskLogId) throw new HttpError(409, 'Use the separate published-content date and task workflow for this record.');
};
export function prepareSocialMediaPlan(content: Pick<SocialMediaContent, 'status' | 'scheduledAt' | 'onVideoCaptions' | 'platformCaption' | 'hashtags'>, dateInput: unknown) {
  const scheduledAt = parseSocialMediaStageDate(dateInput);
  if (content.status !== 'idea' && content.scheduledAt === scheduledAt) return { values: null, syncPublishedTask: false };
  if (content.status === 'idea') {
    assertSocialMediaPlanningBrief(content);
    return { values: { status: 'planned' as const, scheduledAt }, syncPublishedTask: false };
  }
  if (!['planned', 'in_production', 'ready', 'published'].includes(content.status)) throw new HttpError(409, 'Only planned or later active content can change its planned date.');
  return { values: { scheduledAt }, syncPublishedTask: content.status === 'published' };
}
export function prepareSocialMediaProduction(content: Pick<SocialMediaContent, 'status'>, clock: Date) {
  if (content.status === 'in_production') return null;
  if (content.status !== 'planned') throw new HttpError(409, 'Only planned content can start production. Refresh the board and try again.');
  return { status: 'in_production' as const, productionStartedAt: clock };
}
