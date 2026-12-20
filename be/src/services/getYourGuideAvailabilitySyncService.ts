import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { QueryTypes } from 'sequelize';
import database from '../config/database.js';
import HttpError from '../errors/HttpError.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { getGygMappings, getGetYourGuideAvailabilities } from './getYourGuideIntegrationService.js';
import { notifyAvailabilityUpdate, type GygAvailabilityItem } from './getYourGuideOutboundService.js';
import { getGygNotifications } from './getYourGuideFeatureService.js';

dayjs.extend(utc); dayjs.extend(timezone);
type Change = { external_product_id: string; scope_date: string; times: string[]; revision: string; attempts: number };

/** Durable, leased delivery of changed dates only. Availability updates are safe to redeliver. */
export async function processGygAvailabilityChanges(): Promise<number> {
  if (process.env.DISABLE_BACKGROUND_JOBS === 'true') return 0;
  await refreshConfigCacheKeys(['GYG_API_AVAILABILITY_PUSH_ENABLED', 'GYG_API_AVAILABILITY_PUSH_BATCH']);
  if (getConfigValue('GYG_API_AVAILABILITY_PUSH_ENABLED') !== true) return 0;
  await refreshConfigCacheKeys(['GYG_SUPPLIER_API_BASE_URL_PROD', 'GYG_OUTBOUND_SUPPLIER_API_USERNAME_PROD', 'GYG_OUTBOUND_SUPPLIER_API_PASSWORD_PROD', 'GYG_PROD_SUPPLIER_API_USERNAME', 'GYG_PROD_SUPPLIER_API_PASSWORD']);
  const mappings = await getGygMappings('prod');
  // Expiry releases inventory even without a cancel-reservation callback. The trigger queues its change.
  await database.query("UPDATE getyourguide_reservations SET status='cancelled',updated_at=now() WHERE mode='prod' AND status='held' AND expires_at<=now()");
  const zone = String(getConfigValue('GETYOURGUIDE_TIMEZONE') || 'Europe/Warsaw');
  const batch = Math.max(1, Math.min(10, Number(getConfigValue('GYG_API_AVAILABILITY_PUSH_BATCH')) || 3));
  const deadline = Date.now() + 45000;
  let processed = 0;
  for (let i = 0; i < batch && Date.now() < deadline; i++) {
    const claimed = await database.query<Change>(`UPDATE getyourguide_availability_queue q SET lease_until=now()+interval '2 minutes'
      FROM (SELECT external_product_id,scope_date FROM getyourguide_availability_queue
        WHERE revision>processed_revision AND next_attempt_at<=now() AND (lease_until IS NULL OR lease_until<now())
        ORDER BY scope_date,external_product_id FOR UPDATE SKIP LOCKED LIMIT 1) pending
      WHERE q.external_product_id=pending.external_product_id AND q.scope_date=pending.scope_date
      RETURNING q.external_product_id,q.scope_date::text,q.times,q.revision::text,q.attempts`, { type: QueryTypes.SELECT });
    const change = claimed[0];
    if (!change) break;
    const replacements = { option: change.external_product_id, day: change.scope_date, revision: change.revision };
    try {
      const mapping = mappings.find(m => m.externalProductId === change.external_product_id);
      let slots: GygAvailabilityItem[] = [];
      if (mapping) {
        try {
          slots = (await getGetYourGuideAvailabilities({ productId: change.external_product_id,
            fromDateTime: dayjs.tz(`${change.scope_date} 00:00`, zone).format('YYYY-MM-DDTHH:mm:ssZ'),
            toDateTime: dayjs.tz(`${change.scope_date} 23:59:59`, zone).format('YYYY-MM-DDTHH:mm:ssZ'),
          })).availabilities;
        } catch (error) {
          if (!(error instanceof HttpError) || (error.details as { errorCode?: string })?.errorCode !== 'INVALID_PRODUCT') throw error;
        }
      }
      const byTime = new Map(slots.map(slot => [dayjs(slot.dateTime).tz(zone).format('HH:mm'), slot]));
      const times = [...new Set([...(change.times ?? []), ...(mapping?.startTimes ?? [])])].sort();
      const availabilities: GygAvailabilityItem[] = times.map(time => {
        const current = byTime.get(time);
        if (!current) return { dateTime: dayjs.tz(`${change.scope_date} ${time}`, zone).format('YYYY-MM-DDTHH:mm:ssZ'),
          ...(mapping?.availabilityMode === 'byCategory' ? { vacanciesByCategory: mapping.categories.map(category => ({ category, vacancies: 0 })) } : { vacancies: 0 }) };
        const { dateTime, vacancies, vacanciesByCategory, currency, pricesByCategory, tieredPricesByCategory } = current;
        return { dateTime, ...(vacanciesByCategory ? { vacanciesByCategory } : { vacancies }), ...(currency ? { currency } : {}), ...(pricesByCategory ? { pricesByCategory } : {}), ...(tieredPricesByCategory ? { tieredPricesByCategory } : {}) };
      });
      if (availabilities.length) {
        const response = await notifyAvailabilityUpdate({ data: { productId: change.external_product_id, availabilities } }, 'prod');
        if (response.statusCode !== 202) throw new Error(`Availability update returned HTTP ${response.statusCode}`);
      }
      await database.query(`UPDATE getyourguide_availability_queue SET processed_revision=GREATEST(processed_revision,:revision),
        lease_until=NULL,attempts=0,last_error=NULL,last_success_at=now()
        WHERE external_product_id=:option AND scope_date=:day`, { replacements });
      processed++;
    } catch (error) {
      const code = error instanceof HttpError ? error.status : null;
      const message = code ? `GetYourGuide availability update failed (HTTP ${code}).` : 'GetYourGuide availability update failed. Inspect server diagnostics.';
      const delay = Math.min(60, 2 ** Math.min(change.attempts, 6));
      await database.query(`UPDATE getyourguide_availability_queue SET lease_until=NULL,attempts=attempts+1,
        last_error=:message,next_attempt_at=now()+(:delay * interval '1 minute')
        WHERE external_product_id=:option AND scope_date=:day`, { replacements: { ...replacements, message, delay } });
    }
  }
  return processed;
}

export async function getGygIntegrationStatus() {
  const mappings = await getGygMappings('prod');
  await refreshConfigCacheKeys(['GYG_API_AVAILABILITY_PUSH_ENABLED']);
  const queue = await database.query(`SELECT external_product_id,scope_date::text,revision::text,processed_revision::text,
    attempts,last_error,last_success_at,next_attempt_at FROM getyourguide_availability_queue
    WHERE revision>processed_revision ORDER BY (last_error IS NOT NULL) DESC,scope_date LIMIT 100`, { type: QueryTypes.SELECT });
  return { products: mappings.map(m => ({ externalProductId: m.externalProductId, productId: m.productId, categories: m.categories, priceMode: m.priceMode })),
    availabilityPushEnabled: getConfigValue('GYG_API_AVAILABILITY_PUSH_ENABLED') === true, pendingChanges: queue,
    notifications: await getGygNotifications() };
}
