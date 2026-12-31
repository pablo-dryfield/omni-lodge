import { Transaction } from 'sequelize';
export class SocialMediaPageValidationError extends Error {}
export type SocialMediaPage = { offset: number; limit: number; summaryOnly: boolean };

/** Optional metadata pagination. Legacy board requests retain their full native
 * response. Configuration/database imports are deferred until pagination is used. */
export async function readSocialMediaPage(query: Readonly<Record<string, unknown>> = {}): Promise<SocialMediaPage | null> {
  const flag = query.summaryOnly;
  if (flag !== undefined && flag !== 'true' && flag !== 'false' && flag !== true && flag !== false) throw new SocialMediaPageValidationError('summaryOnly must be true or false.');
  const summaryOnly = flag === 'true' || flag === true;
  if (query.offset === undefined && query.limit === undefined && !summaryOnly) return null;
  const { getConfigValue, refreshConfigCacheKeys } = await import('../services/configService.js');
  await refreshConfigCacheKeys(['SOCIAL_MEDIA_API_PAGE_SIZE','SOCIAL_MEDIA_API_MAX_PAGE_SIZE']);
  const configInt = (key: string, fallback: number) => {
    const value = Number(getConfigValue(key));
    return Number.isInteger(value) && value >= 1 && value <= 200 ? value : fallback;
  };
  const max = configInt('SOCIAL_MEDIA_API_MAX_PAGE_SIZE', 100), defaultSize = Math.min(configInt('SOCIAL_MEDIA_API_PAGE_SIZE', 25), max);
  const integer = (value: unknown, fallback: number, label: string, minimum: number) => {
    if (value === undefined) return fallback;
    if (!['string','number'].includes(typeof value) || !/^\d+$/.test(String(value))) throw new SocialMediaPageValidationError(`${label} must be an integer.`);
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < minimum) throw new SocialMediaPageValidationError(`${label} is outside its supported range.`);
    return parsed;
  };
  const offset = integer(query.offset, 0, 'offset', 0), limit = integer(query.limit, defaultSize, 'limit', 1);
  if (limit > max) throw new SocialMediaPageValidationError(`limit cannot exceed the configured maximum of ${max}.`);
  return { offset, limit, summaryOnly };
}

/** Counts and one metadata page share a read-only snapshot. No provider refresh,
 * read marker, workflow transition or other business write is permitted. */
export async function socialMediaReadSnapshot<T>(read: (transaction: Transaction) => Promise<T>): Promise<T> {
  const sequelize = (await import('../config/database.js')).default;
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ }, async transaction => {
    await sequelize.query('SET TRANSACTION READ ONLY', { transaction });
    return read(transaction);
  });
}
