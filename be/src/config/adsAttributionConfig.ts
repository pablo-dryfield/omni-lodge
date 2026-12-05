import type { ConfigDefinition } from './appConfigRegistry.js';

// First verified activation of keyword/ad tracking. Never backfill earlier bookings.
export const ADS_ATTRIBUTION_STARTED_AT = '2026-12-03T15:47:26.694Z';
const category = 'Google Ads attribution';
export const ADS_ATTRIBUTION_CONFIG: ConfigDefinition[] = [
  { key: 'ADS_ATTRIBUTION_ENABLED', label: 'Reconcile incomplete Google Ads attribution', category, valueType: 'boolean', defaultValue: true, impact: 'medium', description: 'Daily read-only Google Ads lookups can fill verified missing booking attribution, with per-field audit evidence. Never changes payments, existing values or bookings predating keyword/ad tracking. Applies on the next scheduler tick.' },
  { key: 'ADS_ATTRIBUTION_RUN_TIME', label: 'Daily attribution lookup time', category, valueType: 'string', defaultValue: '04:00', validation: { required: true, pattern: '^([01][0-9]|2[0-3]):[0-5][0-9]$' }, description: 'Local 24-hour time in the configured timezone. A persistent daily claim prevents duplicate scheduled runs across restarts or application instances. Changes take effect without restart.' },
  { key: 'ADS_ATTRIBUTION_TIMEZONE', label: 'Attribution lookup timezone', category, valueType: 'string', defaultValue: 'Europe/Warsaw', validation: { required: true, format: 'timezone' }, description: 'IANA timezone for the daily lookup, including daylight saving. Applies on the next scheduler tick.' },
  { key: 'ADS_ATTRIBUTION_LOOKBACK_DAYS', label: 'Attribution booking lookback (days)', category, valueType: 'number', defaultValue: 90, validation: { integer: true, min: 1, max: 90 }, description: 'Inspect recent incomplete bookings only. The fixed lower boundary is 3 December 2026 at 15:47:26 UTC. Google click lookup itself supports at most 90 days. Applies on the next run.' },
  { key: 'ADS_ATTRIBUTION_MAX_ATTEMPTS', label: 'Attribution lookup retry limit', category, valueType: 'number', defaultValue: 14, validation: { integer: true, min: 1, max: 90 }, description: 'Attempts per incomplete booking. Reporting delays retry on later days; unresolved records remain visible when the limit is reached. Raising this limit makes them eligible again.' },
  { key: 'ADS_ATTRIBUTION_BATCH_SIZE', label: 'Attribution bookings per run', category, valueType: 'number', defaultValue: 25, validation: { integer: true, min: 1, max: 100 }, description: 'Maximum bookings processed in one run. A separate 45-second deadline bounds work; remaining records wait for the next run. Applies immediately.' },
];

export function attributionSchedule(now: Date, timezone: string, time: string) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now).map(p => [p.type, p.value]));
  return { day: `${parts.year}-${parts.month}-${parts.day}`, due: `${parts.hour}:${parts.minute}` >= time };
}
