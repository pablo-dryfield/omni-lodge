import { invalidateMarketingAttributionCache } from './marketingService.js';
import { QueryTypes, type Transaction } from 'sequelize';
import database from '../config/database.js';
import { ADS_ATTRIBUTION_STARTED_AT, attributionSchedule } from '../config/adsAttributionConfig.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { attributionFields, makeAdsAttributionLookup, type AttributionCandidate, type AttributionEvidence, type AttributionValues, type AttributionField } from './adsAttributionLookup.js';

const keys = ['ADS_ATTRIBUTION_ENABLED', 'ADS_ATTRIBUTION_RUN_TIME', 'ADS_ATTRIBUTION_TIMEZONE', 'ADS_ATTRIBUTION_LOOKBACK_DAYS', 'ADS_ATTRIBUTION_MAX_ATTEMPTS', 'ADS_ATTRIBUTION_BATCH_SIZE'];
const text = (value: unknown) => typeof value === 'string' && value.trim() && !/[{}]/.test(value) ? value.trim() : null;
export const missingAttributionFields = (row: AttributionValues, keywordUnavailable = false) => {
  const fields: AttributionField[] = ['utm_source', 'utm_medium', 'utm_campaign'];
  if (!keywordUnavailable) fields.push('utm_term');
  return fields.filter(key => !text(row[key]));
};

export function recoveryPatch(row: AttributionValues, evidence: AttributionEvidence): AttributionValues {
  const patch: AttributionValues = {};
  for (const field of attributionFields) if (!text(row[field]) && text(evidence.fields[field])) patch[field] = evidence.fields[field];
  return patch;
}

async function settings() {
  await refreshConfigCacheKeys(keys);
  const integer = (key: string, fallback: number, max: number) => Math.min(max, Math.max(1, Number(getConfigValue(key)) || fallback));
  const timezone = String(getConfigValue('ADS_ATTRIBUTION_TIMEZONE') || 'Europe/Warsaw');
  const time = String(getConfigValue('ADS_ATTRIBUTION_RUN_TIME') || '04:00');
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) throw new Error('Invalid attribution lookup time.');
  return { enabled: getConfigValue('ADS_ATTRIBUTION_ENABLED') === true, timezone, time, lookback: integer('ADS_ATTRIBUTION_LOOKBACK_DAYS', 90, 90), attempts: integer('ADS_ATTRIBUTION_MAX_ATTEMPTS', 14, 90), batch: integer('ADS_ATTRIBUTION_BATCH_SIZE', 25, 100) };
}

const candidateSelect = `SELECT b.id,b.created_at,b.utm_source,b.utm_medium,b.utm_campaign,b.utm_term,b.utm_content,b.google_ads_ad_id,
  o.attribution, c.status AS reconciliation_status,c.attempts,c.checked_at,c.message,c.missing_fields,c.next_attempt_at
  FROM bookings b LEFT JOIN storefront_orders o ON b.platform='omnilodge' AND b.platform_order_id=o.public_id::text
  LEFT JOIN booking_attribution_checks c ON c.booking_id=b.id`;
const candidateWhere = `b.created_at >= :started AND b.created_at >= now()-(:lookback * interval '1 day')
  AND (o.attribution->>'capturedAt' IS NULL OR o.attribution->>'capturedAt' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' OR o.attribution->>'capturedAt' >= :started)
  AND (nullif(btrim(b.google_ads_ad_id),'') IS NOT NULL OR nullif(btrim(o.attribution->>'ad_id'),'') IS NOT NULL
    OR nullif(btrim(o.attribution->>'gclid'),'') IS NOT NULL OR nullif(btrim(o.attribution->>'gbraid'),'') IS NOT NULL OR nullif(btrim(o.attribution->>'wbraid'),'') IS NOT NULL)
  AND (nullif(btrim(b.utm_source),'') IS NULL OR nullif(btrim(b.utm_medium),'') IS NULL OR nullif(btrim(b.utm_campaign),'') IS NULL OR nullif(btrim(b.utm_term),'') IS NULL)
  AND COALESCE(c.status,'pending') <> 'complete'`;

export async function listAdsAttributionReconciliation(page = 1) {
  const config = await settings();
  const replacements = { started: ADS_ATTRIBUTION_STARTED_AT, lookback: config.lookback, offset: (page - 1) * 25 };
  const [bookings, count, runs, recoveries] = await Promise.all([
    database.query(`${candidateSelect} WHERE ${candidateWhere} ORDER BY b.created_at DESC,b.id DESC LIMIT 25 OFFSET :offset`, { replacements, type: QueryTypes.SELECT }),
    database.query<{ total: number }>(`SELECT count(*)::int AS total FROM (${candidateSelect} WHERE ${candidateWhere}) candidates`, { replacements, type: QueryTypes.SELECT }),
    database.query('SELECT id,trigger,actor_id,scheduled_day,started_at,finished_at,status,scanned,recovered,unresolved,error FROM ads_attribution_runs ORDER BY id DESC LIMIT 10', { type: QueryTypes.SELECT }),
    database.query('SELECT booking_id,field,recovered_value,evidence,recovered_at,run_id FROM booking_attribution_recoveries ORDER BY id DESC LIMIT 25', { type: QueryTypes.SELECT }),
  ]);
  // Never expose order attribution (click IDs) in a list response.
  const safeBookings = (bookings as Array<Record<string, unknown>>).map(({ attribution: _private, ...row }) => ({ ...row, missing_fields: missingAttributionFields(row as AttributionValues) }));
  return { config: { ...config, startedAt: ADS_ATTRIBUTION_STARTED_AT }, bookings: safeBookings, total: count[0]?.total ?? 0, page, pageSize: 25, runs, recoveries };
}

export async function getBookingAttributionRecoveries(bookingId: number) {
  return database.query('SELECT field,previous_value,recovered_value,evidence,recovered_at,run_id FROM booking_attribution_recoveries WHERE booking_id=:bookingId ORDER BY id DESC', { replacements: { bookingId }, type: QueryTypes.SELECT });
}

export async function applyAttributionEvidence(bookingId: number, runId: string, evidence: AttributionEvidence | null, message: string | null, maxAttempts: number) {
  return database.transaction(async transaction => {
    const [current] = await database.query<AttributionCandidate>('SELECT id,created_at,utm_source,utm_medium,utm_campaign,utm_term,utm_content,google_ads_ad_id FROM bookings WHERE id=:bookingId AND created_at>=:started FOR UPDATE', { replacements: { bookingId, started: ADS_ATTRIBUTION_STARTED_AT }, transaction, type: QueryTypes.SELECT });
    if (!current) return 0;
    const patch = evidence ? recoveryPatch(current, evidence) : {};
    let recovered = 0;
    for (const field of attributionFields) {
      const value = patch[field];
      if (!value) continue;
      await database.query(`UPDATE bookings SET ${field}=:value WHERE id=:bookingId AND nullif(btrim(${field}),'') IS NULL`, { replacements: { bookingId, value }, transaction });
      await database.query('INSERT INTO booking_attribution_recoveries (booking_id,run_id,field,previous_value,recovered_value,evidence) VALUES (:bookingId,:runId,:field,:previous,:value,CAST(:evidence AS jsonb))', { replacements: { bookingId, runId, field, previous: current[field] ?? null, value, evidence: JSON.stringify({ ...evidence, fields: undefined, labelBasis: 'Declared ad URL/suffix configuration at retrieval; existing captured labels preserved' }) }, transaction });
      current[field] = value;
      recovered++;
    }
    const missing = missingAttributionFields(current, evidence?.keywordUnavailable);
    const status = missing.length ? 'unresolved' : 'complete';
    const detail = message ?? (missing.length ? (evidence ? 'Verified fields recovered. Remaining fields need click-specific or declared tracking evidence.' : 'No unambiguous Google Ads match yet.') : evidence?.keywordUnavailable ? 'Exact click verified; Google returned no matched keyword for this click.' : 'Verified missing attribution recovered.');
    await recordCheck(bookingId, runId, status, missing, detail, maxAttempts, transaction);
    return recovered;
  });
}

async function recordCheck(bookingId: number, runId: string, status: string, missing: string[], message: string, maxAttempts: number, transaction: Transaction) {
  await database.query(`INSERT INTO booking_attribution_checks (booking_id,status,attempts,checked_at,next_attempt_at,missing_fields,message,last_run_id)
    VALUES (:bookingId,:status,1,now(),now()+interval '20 hours',CAST(:missing AS jsonb),:message,:runId)
    ON CONFLICT (booking_id) DO UPDATE SET status=:status,attempts=booking_attribution_checks.attempts+1,checked_at=now(),
      next_attempt_at=CASE WHEN booking_attribution_checks.attempts+1>=:maxAttempts THEN NULL ELSE now()+interval '20 hours' END,
      missing_fields=CAST(:missing AS jsonb),message=:message,last_run_id=:runId`, { replacements: { bookingId, runId, status, missing: JSON.stringify(missing), message, maxAttempts }, transaction });
}

export async function runAdsAttributionReconciliation(trigger: 'manual' | 'scheduled' = 'scheduled', actorId: number | null = null) {
  const config = await settings();
  if (!config.enabled) return { status: 'disabled' };
  const schedule = attributionSchedule(new Date(), config.timezone, config.time);
  if (trigger === 'scheduled' && !schedule.due) return { status: 'not_due' };
  const run = await database.transaction(async transaction => {
    await database.query("UPDATE ads_attribution_runs SET status='failed',finished_at=now(),error='Worker lease expired before completion.' WHERE finished_at IS NULL AND started_at<now()-interval '10 minutes'", { transaction });
    const rows = await database.query<{ id: string }>(`INSERT INTO ads_attribution_runs (trigger,actor_id,scheduled_day) VALUES (:trigger,:actorId,:day) ON CONFLICT DO NOTHING RETURNING id`, { replacements: { trigger, actorId, day: trigger === 'scheduled' ? schedule.day : null }, type: QueryTypes.SELECT, transaction });
    return rows[0];
  });
  if (!run) return { status: 'already_claimed' };
  let scanned = 0, recovered = 0, unresolved = 0;
  try {
    const deadline = Date.now() + 45000;
    const lookup = await makeAdsAttributionLookup();
    const candidates = await database.query<AttributionCandidate>(`${candidateSelect} WHERE ${candidateWhere}
      AND COALESCE(c.attempts,0)<:attempts AND (c.next_attempt_at IS NULL OR c.next_attempt_at<=now())
      ORDER BY COALESCE(c.attempts,0),b.id LIMIT :batch`, { replacements: { started: ADS_ATTRIBUTION_STARTED_AT, lookback: config.lookback, attempts: config.attempts, batch: config.batch }, type: QueryTypes.SELECT });
    for (const booking of candidates) {
      if (Date.now() > deadline - 12000) break;
      scanned++;
      let evidence: AttributionEvidence | null = null, message: string | null = null;
      try { evidence = await lookup(booking, deadline); }
      catch (error) { message = error instanceof Error ? error.message : 'Attribution lookup unavailable; retry pending.'; }
      const count = await applyAttributionEvidence(booking.id, run.id, evidence, message, config.attempts);
      recovered += count;
      if (!evidence || message || missingAttributionFields({ ...booking, ...recoveryPatch(booking, evidence) }, evidence.keywordUnavailable).length) unresolved++;
    }
    if (recovered) invalidateMarketingAttributionCache();
    const status = unresolved ? 'partial' : 'completed';
    await database.query('UPDATE ads_attribution_runs SET finished_at=now(),status=:status,scanned=:scanned,recovered=:recovered,unresolved=:unresolved WHERE id=:id', { replacements: { status, scanned, recovered, unresolved, id: run.id } });
    return { id: run.id, status, scanned, recovered, unresolved };
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Attribution worker failed.';
    await database.query("UPDATE ads_attribution_runs SET finished_at=now(),status='failed',error=:message,scanned=:scanned,recovered=:recovered,unresolved=:unresolved WHERE id=:id", { replacements: { message, scanned, recovered, unresolved, id: run.id } });
    throw new Error(message);
  }
}
