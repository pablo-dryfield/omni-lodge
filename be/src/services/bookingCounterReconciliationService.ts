import { refreshConfigCacheKeys, getConfigValue } from './configService.js';
import { counterDepartureTimeZone } from './counterDepartureScope.js';
import { bookingMatchesCounterDeparture, counterScopesOverlap } from './counterDepartureScope.js';
import { excludeMergedBookings } from './bookings/canonicalBookingScope.js';
import { createHash, randomUUID } from 'node:crypto';
import { Op, QueryTypes, Transaction } from 'sequelize';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import sequelize from '../config/database.js';
import Booking from '../models/Booking.js';
import Counter from '../models/Counter.js';
import CounterChannelMetric from '../models/CounterChannelMetric.js';
import Product from '../models/Product.js';
import ProductType from '../models/ProductType.js';
import Channel from '../models/Channel.js';
import PaymentMethod from '../models/PaymentMethod.js';
import Addon from '../models/Addon.js';
import AuditLog from '../models/AuditLog.js';
import HttpError from '../errors/HttpError.js';
import CounterRegistryService, { type CounterMetricProjectionSources } from './counterRegistryService.js';
import { buildMetricKey, type MetricCell } from './counterMetricUtils.js';

dayjs.extend(utc);
dayjs.extend(timezone);

export type CounterReviewWindow = {
  cutoffTime: string;
  timeZone: string;
  latestExperienceDate: string;
  includesToday: boolean;
};

export function counterReviewWindow(cutoffTime: string, timeZone: string, now = new Date()): CounterReviewWindow {
  const localNow = dayjs(now).tz(timeZone);
  const includesToday = localNow.format('HH:mm') >= cutoffTime;
  return { cutoffTime, timeZone, includesToday,
    latestExperienceDate: (includesToday ? localNow : localNow.subtract(1, 'day')).format('YYYY-MM-DD') };
}

const ACTIVE = new Set(['pending', 'confirmed', 'amended', 'completed', 'rebooked', 'no_show']);
const BOOKING_FIELDS = ['id', 'platform', 'channelId', 'status', 'experienceDate', 'experienceStartAt', 'productId', 'sourceReceivedAt',
  'partySizeTotal', 'partySizeAdults', 'partySizeChildren', 'addonsSnapshot', 'attendedTotal',
  'attendedAddonsSnapshot', 'addonRefundActions', 'attendanceStatus', 'guestEmail', 'guestFirstName', 'guestLastName', 'platformBookingId', 'updatedAt'];
type QueueRow = {
  scope_date: string; product_id: number; revision: string; processed_revision: string;
  baseline_bookings: Record<string, Record<string, unknown> | null>; attempts: number;
  last_error: string | null; requested_at: Date;
};
type Sources = Omit<CounterMetricProjectionSources, 'counter' | 'metrics'>;
export type MetricDifference = {
  channel: string; item: string; period: string; saved: number; current: number;
  channelId: number; kind: MetricCell['kind']; addonId: number | null;
};
export type ReconciliationRow = {
  key: string; date: string; departureTime?: string | null; departureTimeZone?: string | null; productId: number | null; product: string; counterId: number | null;
  status: 'matched' | 'difference' | 'missing_counter' | 'review';
  pendingSync?: boolean;
  savedGuests: number; currentGuests: number; difference: number; bookingGuests: number;
  bookings?: Array<{ id: number; reference: string; platform: string; status: string; guests: number; updatedAt: string | null }>;
  changes: MetricDifference[]; warnings: string[]; fingerprint: string | null; syncError: string | null;
};

export function validateReconciliationRange(start: unknown, end: unknown): { start: string; end: string } {
  const valid = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)
    && dayjs(v).isValid() && dayjs(v).format('YYYY-MM-DD') === v;
  if (!valid(start) || !valid(end) || end < start || dayjs(end).diff(dayjs(start), 'day') > 365) {
    throw new HttpError(400, 'Choose an experience-date range of at most 366 days.');
  }
  if (start < '2025-10-01') throw new HttpError(400, 'Automatic counter comparison is available from 1 October 2025. Older counters use the legacy ticket ledger and require manual review.');
  return { start, end };
}

export function metricCells(rows: CounterChannelMetric[]): MetricCell[] {
  return rows.map(m => ({ counterId: m.counterId, channelId: m.channelId, kind: m.kind,
    addonId: m.addonId ?? null, tallyType: m.tallyType,
    period: m.tallyType === 'attended' ? null : m.period ?? 'before_cutoff', qty: Number(m.qty) } as MetricCell));
}

export function bookedDifferences(saved: MetricCell[], current: MetricCell[], sources: Pick<Sources, 'channels' | 'addons'>): MetricDifference[] {
  const before = new Map(saved.filter(m => m.tallyType === 'booked').map(m => [buildMetricKey(m), m]));
  const after = new Map(current.filter(m => m.tallyType === 'booked').map(m => [buildMetricKey(m), m]));
  return [...new Set([...before.keys(), ...after.keys()])].sort().flatMap(key => {
    const b = before.get(key), a = after.get(key), m = a ?? b!;
    if (Number(b?.qty ?? 0) === Number(a?.qty ?? 0)) return [];
    return [{ channelId: m.channelId, kind: m.kind, addonId: m.addonId,
      channel: sources.channels.find(c => c.id === m.channelId)?.name ?? `Channel #${m.channelId}`,
      item: m.kind === 'people' ? 'Normal guests' : sources.addons.find(x => x.id === m.addonId)?.name ?? m.kind,
      period: m.period === 'after_cutoff' ? 'After cutoff' : 'Before cutoff',
      saved: Number(b?.qty ?? 0), current: Number(a?.qty ?? 0) }];
  });
}

// Channel Numbers counts normal guests plus cocktails, with attendance as a floor per channel.
// Other add-ons (photos, shirts) never add guests. Never sum opposite errors into a false match.
export function channelGuestTotal(metrics: MetricCell[], cocktailIds: Set<number>): number {
  const buckets = new Map<string, { booked: number; attended: number }>();
  for (const m of metrics) {
    if (m.kind !== 'people' && !(m.kind === 'addon' && cocktailIds.has(m.addonId!))) continue;
    const key = `${m.channelId}|${m.kind}|${m.addonId ?? ''}`;
    const b = buckets.get(key) ?? { booked: 0, attended: 0 };
    b[m.tallyType] += Number(m.qty) || 0;
    buckets.set(key, b);
  }
  return [...buckets.values()].reduce((sum, b) => sum + Math.max(b.booked, b.attended), 0);
}

export function attendanceConflicts(saved: MetricCell[], projected: MetricCell[], changes: MetricDifference[]): string[] {
  return changes.flatMap(change => {
    const same = (m: MetricCell) => m.channelId === change.channelId && m.kind === change.kind && m.addonId === change.addonId;
    const attended = saved.filter(m => same(m) && m.tallyType === 'attended').reduce((n, m) => n + m.qty, 0);
    const booked = projected.filter(m => same(m) && m.tallyType === 'booked').reduce((n, m) => n + m.qty, 0);
    return attended > booked ? [`${change.channel} / ${change.item}: ${attended} recorded attendees exceed ${booked} current booked guests. Review attendance in the counter.`] : [];
  }).filter((value, index, all) => all.indexOf(value) === index);
}

async function loadSources(transaction: Transaction): Promise<Sources> {
  const [channels, addons] = await Promise.all([
    Channel.findAll({ attributes: ['id', 'name', 'paymentMethodId'], include: [{ model: PaymentMethod, as: 'paymentMethod', attributes: ['id', 'name'] }], transaction }),
    Addon.findAll({ attributes: ['id', 'name', 'isActive'], transaction }),
  ]);
  return { channels, addons, bookings: [] };
}
const activeBookings = (bookings: Booking[]) => bookings.filter(b => ACTIVE.has(b.status));
const party = (bookings: Booking[]) => activeBookings(bookings).reduce((n, b) => n + Math.max(0,
  Number(b.partySizeTotal ?? (Number(b.partySizeAdults ?? 0) + Number(b.partySizeChildren ?? 0)))), 0);
const cocktails = (sources: Sources) => new Set(sources.addons.filter(a => a.isActive !== false && a.name.toLowerCase().includes('cocktail')).map(a => a.id));

async function projection(counter: Counter, metrics: CounterChannelMetric[], sources: Sources, transaction: Transaction): Promise<MetricCell[]> {
  return (await CounterRegistryService.upsertMetrics(counter.id, metricCells(metrics), counter.createdBy,
    undefined, transaction, { previewOnly: true, preserveAttendance: true,
      sources: { ...sources, counter, metrics, bookings: activeBookings(sources.bookings) } })).metrics;
}

function fingerprint(counter: Counter, metrics: MetricCell[], projected: MetricCell[]): string {
  const sorted = (m: MetricCell[]) => m.map(x => [buildMetricKey(x), x.qty]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  return createHash('sha256').update(JSON.stringify([counter.id, counter.date, counter.productId, counter.status,
    counter.notes, counter.departureTime ?? null, counter.departureTimeZone ?? null, sorted(metrics), sorted(projected)])).digest('hex');
}

async function preview(counter: Counter, metrics: CounterChannelMetric[], sources: Sources, transaction: Transaction): Promise<ReconciliationRow> {
  const saved = metricCells(metrics), current = await projection(counter, metrics, sources, transaction);
  const changes = bookedDifferences(saved, current, sources);
  const warnings = attendanceConflicts(saved, current, changes);
  const knownChannel = new Set(sources.channels.map(c => c.name.toLowerCase().replace(/[^a-z0-9]/g, '')));
  if (activeBookings(sources.bookings).some(b => !sources.channels.some(c => c.id === Number(b.channelId))
    && !knownChannel.has(b.platform.toLowerCase().replace(/[^a-z0-9]/g, '')))) {
    warnings.push('Some bookings have no matching configured channel. Assign the channel before reconciling.');
  }
  if (counter.date < '2025-10-01') warnings.push('Legacy counter: source coverage must be verified manually.');
  const savedGuests = channelGuestTotal(saved, cocktails(sources)), currentGuests = channelGuestTotal(current, cocktails(sources));
  return { key: `counter-${counter.id}`, date: counter.date, productId: counter.productId,
    departureTime: counter.departureTime ?? null, departureTimeZone: counter.departureTimeZone ?? null, product: '', counterId: counter.id, status: warnings.length ? 'review' : changes.length ? 'difference' : 'matched',
    savedGuests, currentGuests, difference: savedGuests - currentGuests, bookingGuests: party(sources.bookings),
    bookings: changes.length ? sources.bookings.slice(0, 30).map(b => ({ id: Number(b.id), reference: b.platformBookingId, platform: b.platform,
      status: b.status, guests: Number(b.partySizeTotal ?? 0), updatedAt: b.updatedAt ? new Date(b.updatedAt).toISOString() : null })) : [],
    changes, warnings, fingerprint: fingerprint(counter, saved, current), syncError: null };
}

export async function reconciliationReport(start: string, end: string, productTypeIds: number[] | null,
  includeUnassignedWarnings = false, reviewWindow?: CounterReviewWindow) {
  await refreshConfigCacheKeys(['COUNTER_DEFAULT_TIMEZONE']);
  const defaultZone = String(getConfigValue('COUNTER_DEFAULT_TIMEZONE') || 'Europe/Warsaw');
  const comparisonEnd = reviewWindow && reviewWindow.latestExperienceDate < end ? reviewWindow.latestExperienceDate : end;
  if (comparisonEnd < start) {
    return { start, end, checkedAt: new Date().toISOString(), rows: [], coverageWarnings: [], reviewWindow,
      totals: { savedGuests: 0, currentGuests: 0, bookingGuests: 0, difference: 0,
        differences: 0, missingCounters: 0, reviewRequired: 0 }, history: [] };
  }
  return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ, readOnly: true }, async transaction => {
    const products = await Product.findAll({ where: productTypeIds === null ? {} : { productTypeId: { [Op.in]: productTypeIds } }, transaction });
    const allTypes = await ProductType.findAll({ attributes: ['id'], transaction });
    const aggregateAllChannels = productTypeIds === null || allTypes.every(t => productTypeIds.includes(t.id));
    const ids = products.map(p => p.id), range = { [Op.between]: [start, comparisonEnd] };
    const unassignedCount = includeUnassignedWarnings ? await Counter.count({ where: { date: range, productId: null }, transaction }) : 0;
    const coverageWarnings = unassignedCount ? [`${unassignedCount} counter(s) have no assigned product and are excluded from this comparison. Assign their product before treating the totals as fully reconciled.`] : [];
    const [sources, counters, bookings, queued] = await Promise.all([
      loadSources(transaction),
      Counter.findAll({ where: { date: range, productId: { [Op.in]: ids } }, order: [['date', 'ASC'], ['id', 'ASC']], transaction }),
      Booking.findAll({ where: excludeMergedBookings({ experienceDate: range, productId: { [Op.in]: ids } }), attributes: BOOKING_FIELDS, transaction }),
      sequelize.query<QueueRow>('SELECT * FROM booking_counter_sync_queue WHERE scope_date BETWEEN :start AND :end AND product_id IN (:ids)',
        { replacements: { start, end: comparisonEnd, ids: ids.length ? ids : [0] }, type: QueryTypes.SELECT, transaction }),
    ]);
    const counterIds = counters.map(c => c.id);
    const metrics = counterIds.length ? await CounterChannelMetric.findAll({ where: { counterId: { [Op.in]: counterIds } }, transaction }) : [];
    const rows: ReconciliationRow[] = [];
    const projectedMetrics: MetricCell[] = [];
    for (const counter of counters) {
      const scoped = bookings.filter(b => bookingMatchesCounterDeparture(counter, b));
      const counterMetrics = metrics.filter(m => m.counterId === counter.id);
      const row = await preview(counter, counterMetrics, { ...sources, bookings: scoped }, transaction);
      projectedMetrics.push(...await projection(counter, counterMetrics, { ...sources, bookings: scoped }, transaction));
      row.product = products.find(p => p.id === counter.productId)?.name ?? 'Unknown product';
      const q = queued.find(q => String(q.scope_date).slice(0, 10) === counter.date && q.product_id === counter.productId);
      row.syncError = q?.last_error ?? null;
      row.pendingSync = Boolean(q && q.revision !== q.processed_revision && !q.last_error);
      if (counters.some(c => c.id !== counter.id && counterScopesOverlap(c, counter))) {
        row.warnings.push('More than one counter covers this date and product. Review the duplicate counters.'); row.status = 'review';
      }
      rows.push(row);
    }
    const missing = new Map<string, Booking[]>();
    activeBookings(bookings).forEach(b => {
      if (counters.some(c => bookingMatchesCounterDeparture(c, b))) return;
      const product = products.find(p => p.id === b.productId);
      const zone = counterDepartureTimeZone(product?.storefrontConfig, defaultZone);
      const time = b.experienceStartAt ? dayjs(b.experienceStartAt).tz(zone).format('HH:mm') : 'unknown';
      const key = `${b.experienceDate}|${b.productId}|${zone}|${time}`;
      missing.set(key, [...(missing.get(key) ?? []), b]);
    });
    for (const [key, list] of missing) {
      const b = list[0], guests = party(list);
      rows.push({ key, date: b.experienceDate!, productId: b.productId, product: products.find(p => p.id === b.productId)?.name ?? '',
        departureTime: key.split('|').at(-1) === 'unknown' ? null : key.split('|').at(-1), departureTimeZone: key.split('|').at(-2),
        counterId: null, status: b.experienceStartAt ? 'missing_counter' : 'review', savedGuests: 0, currentGuests: guests, difference: -guests,
        bookingGuests: guests, changes: [], warnings: b.experienceStartAt ? [] : ['Booking departure time is missing. Confirm its departure before creating a counter.'], fingerprint: null, syncError: null });
    }
    rows.sort((a, b) => a.date.localeCompare(b.date) || a.product.localeCompare(b.product) || (a.departureTime ?? '').localeCompare(b.departureTime ?? ''));
    const history = counterIds.length ? await AuditLog.findAll({ where: { entity: 'counter-booking-reconciliation',
      entityId: { [Op.in]: counterIds.map(String) } }, order: [['createdAt', 'DESC']], limit: 30, transaction }) : [];
    const totalByProduct = (list: MetricCell[]) => products.reduce((sum, p) => {
      const owned = new Set(counters.filter(c => c.productId === p.id).map(c => c.id));
      return sum + channelGuestTotal(list.filter(m => owned.has(m.counterId)), cocktails(sources));
    }, 0);
    const savedTotal = aggregateAllChannels ? channelGuestTotal(metricCells(metrics), cocktails(sources)) : totalByProduct(metricCells(metrics));
    const currentTotal = (aggregateAllChannels ? channelGuestTotal(projectedMetrics, cocktails(sources)) : totalByProduct(projectedMetrics)) + rows.filter(r => r.counterId == null).reduce((n, r) => n + r.currentGuests, 0);
    const sum = (field: 'savedGuests' | 'currentGuests' | 'bookingGuests') => rows.reduce((n, r) => n + r[field], 0);
    return { start, end, checkedAt: new Date().toISOString(), rows, coverageWarnings, reviewWindow,
      totals: { savedGuests: savedTotal, currentGuests: currentTotal, bookingGuests: sum('bookingGuests'),
        difference: savedTotal - currentTotal, differences: rows.filter(r => r.changes.length).length,
        missingCounters: missing.size, reviewRequired: rows.filter(r => r.status === 'review').length },
      history: history.map(h => ({ id: h.id, counterId: Number(h.entityId), actorId: h.actorId, at: h.createdAt, ...h.metaJson })),
    };
  });
}

async function lockedScope(date: string, productId: number, transaction: Transaction) {
  // Counter before queue is the same lock order used when saving reservations.
  const counters = await Counter.findAll({ where: { date, productId }, transaction, lock: transaction.LOCK.UPDATE, order: [['id', 'ASC']] });
  // Anchor an untouched scope too: a first concurrent source change must wait for this review transaction.
  await sequelize.query(`INSERT INTO booking_counter_sync_queue (scope_date, product_id, revision, processed_revision)
    VALUES (:date, :productId, 0, 0) ON CONFLICT (scope_date, product_id) DO NOTHING`,
    { replacements: { date, productId }, transaction });
  const queue = await sequelize.query<QueueRow>(`SELECT * FROM booking_counter_sync_queue WHERE scope_date = :date
    AND product_id = :productId FOR UPDATE`, { replacements: { date, productId }, type: QueryTypes.SELECT, transaction });
  return { counters, queue: queue[0] };
}
async function markProcessed(q: QueueRow | undefined, transaction: Transaction) {
  if (!q) return;
  await sequelize.query(`UPDATE booking_counter_sync_queue SET processed_revision = revision, baseline_bookings = '{}',
    processed_at = now(), attempts = 0, last_error = NULL WHERE scope_date = :date AND product_id = :productId`,
  { replacements: { date: q.scope_date, productId: q.product_id }, transaction });
}
async function apply(counter: Counter, metrics: CounterChannelMetric[], row: ReconciliationRow, actorId: number | null,
  reason: string, transaction: Transaction, sources: Sources, batchId?: string) {
  const before = metricCells(metrics);
  const result = await CounterRegistryService.upsertMetrics(counter.id, before, actorId ?? counter.createdBy, undefined,
    transaction, { preserveAttendance: true, sources: { ...sources, counter, metrics, bookings: activeBookings(sources.bookings) } });
  // Persist exactly the reviewed projection; any divergence rolls the entire transaction back.
  if (fingerprint(counter, before, result.metrics) !== row.fingerprint) throw new HttpError(409, 'Bookings changed. Refresh the comparison before reconciling.');
  await counter.update({ updatedAt: new Date(), updatedBy: actorId }, { transaction });
  await AuditLog.create({ actorId, action: actorId == null ? 'automatic' : 'manual', entity: 'counter-booking-reconciliation',
    entityId: String(counter.id), metaJson: { reason, date: counter.date, productId: counter.productId, departureTime: counter.departureTime ?? null, departureTimeZone: counter.departureTimeZone ?? null,
      savedGuests: row.savedGuests, currentGuests: row.currentGuests, changes: row.changes,
      fingerprint: row.fingerprint, mode: actorId == null ? 'automatic' : 'manual', ...(batchId ? { batchId } : {}) } }, { transaction });
}

async function prepareReconciliation(counterId: number, expected: string, allowed: number[] | null, transaction: Transaction) {
    const initial = await Counter.findByPk(counterId, { transaction });
    if (!initial || initial.productId == null) throw new HttpError(404, 'Counter with an assigned product not found.');
    const product = await Product.findByPk(initial.productId, { transaction });
    if (!product || (allowed !== null && !allowed.includes(product.productTypeId))) throw new HttpError(403, 'Counter is outside your product scope.');
    const { counters, queue } = await lockedScope(initial.date, initial.productId, transaction);
    const counter = counters.find(c => c.id === counterId);
    if (!counter || counters.some(c => c.id !== counterId && counterScopesOverlap(counter, c))) {
      throw new HttpError(409, 'Review duplicate or changed counters first.');
    }
    const [sources, metrics, bookings] = await Promise.all([loadSources(transaction),
      CounterChannelMetric.findAll({ where: { counterId }, transaction }),
      Booking.findAll({ where: excludeMergedBookings({ experienceDate: counter.date, productId: counter.productId }), attributes: BOOKING_FIELDS, transaction })]);
    const scopedBookings = counter.departureTime ? bookings.filter(b => bookingMatchesCounterDeparture(counter, b)) : bookings;
    const row = await preview(counter, metrics, { ...sources, bookings: scopedBookings }, transaction);
    if (row.fingerprint !== expected) throw new HttpError(409, 'The comparison changed. Refresh and review the new counts.');
    if (row.warnings.length) throw new HttpError(409, row.warnings.join(' '));
    return { counter, metrics, row, queue, scopeCounterIds: counters.map(c => c.id), sources: { ...sources, bookings: scopedBookings } };
}

export type CounterReconciliationSelection = { counterId: number; fingerprint: string };

// Every selected counter is locked and revalidated before the first metric write.
// One stale preview, attendance conflict or denied product rolls back the entire batch.
export async function reconcileCounters(items: CounterReconciliationSelection[], reason: string, actorId: number,
  allowed: number[] | null, limit: number) {
  if (!Array.isArray(items) || !items.length || items.length > limit) throw new HttpError(400, `Select between 1 and ${limit} counters.`);
  if (!Number.isSafeInteger(actorId) || actorId < 1 || typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 1000) {
    throw new HttpError(400, 'A valid session and a reason between 5 and 1,000 characters are required.');
  }
  if (items.some(item => !item || !Number.isSafeInteger(item.counterId) || item.counterId < 1
    || typeof item.fingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(item.fingerprint))
    || new Set(items.map(item => item.counterId)).size !== items.length) {
    throw new HttpError(400, 'Select distinct counters with valid preview fingerprints.');
  }
  const batchId = randomUUID();
  return sequelize.transaction(async transaction => {
    await sequelize.query("SET LOCAL lock_timeout = '3s'; SET LOCAL statement_timeout = '15s'", { transaction });
    const prepared: Array<Awaited<ReturnType<typeof prepareReconciliation>>> = [];
    for (const item of [...items].sort((a, b) => a.counterId - b.counterId)) {
      try { prepared.push(await prepareReconciliation(item.counterId, item.fingerprint, allowed, transaction)); }
      catch (error) {
        if (error instanceof HttpError) throw new HttpError(error.status, `Counter #${item.counterId}: ${error.message} No selected counters were reconciled.`);
        throw error;
      }
    }
    for (const item of prepared) {
      if (item.row.changes.length) await apply(item.counter, item.metrics, item.row, actorId, reason.trim(), transaction, item.sources, batchId);
      // The queue covers every departure on the day. A partial selection must not swallow a sibling change.
      if (item.scopeCounterIds.every(id => prepared.some(p => p.counter.id === id))) await markProcessed(item.queue, transaction);
    }
    return { batchId, reconciled: prepared.filter(item => item.row.changes.length).length,
      counters: prepared.map(item => ({ counterId: item.counter.id, changed: item.row.changes.length > 0 })) };
  });
}

export async function reconcileCounter(counterId: number, expected: string, reason: string, actorId: number, allowed: number[] | null) {
  return (await reconcileCounters([{ counterId, fingerprint: expected }], reason, actorId, allowed, 1)).counters[0];
}

export async function processCounterSourceChange(date: string, productId: number): Promise<void> {
  await sequelize.transaction(async transaction => {
    await sequelize.query("SET LOCAL lock_timeout = '3s'; SET LOCAL statement_timeout = '15s'", { transaction });
    const { counters, queue } = await lockedScope(date, productId, transaction);
    if (!queue || queue.revision === queue.processed_revision) return;
    if (!counters.length) { await markProcessed(queue, transaction); return; }
    if (counters.some((c, i) => counters.slice(i + 1).some(other => counterScopesOverlap(c, other)))) {
      throw new HttpError(409, 'Duplicate counters need manual review.');
    }
    const [sources, allMetrics, bookings] = await Promise.all([loadSources(transaction),
      CounterChannelMetric.findAll({ where: { counterId: { [Op.in]: counters.map(c => c.id) } }, transaction }),
      Booking.findAll({ where: excludeMergedBookings({ experienceDate: date, productId }), attributes: BOOKING_FIELDS, transaction })]);
    const touched = new Set(Object.keys(queue.baseline_bookings));
    const before = [...bookings.filter(b => !touched.has(String(b.id))),
      ...Object.values(queue.baseline_bookings).filter(Boolean).map(b => b as unknown as Booking)];
    const prepared = [];
    for (const counter of counters) {
      const metrics = allMetrics.filter(m => m.counterId === counter.id);
      const scoped = (list: Booking[]) => counter.departureTime ? list.filter(b => bookingMatchesCounterDeparture(counter, b)) : list;
      const currentSources = { ...sources, bookings: scoped(bookings) };
      const row = await preview(counter, metrics, currentSources, transaction);
      if (!row.changes.length) continue;
      if (row.warnings.length) throw new HttpError(409, row.warnings.join(' '));
      const previousProjection = await projection(counter, metrics, { ...sources, bookings: scoped(before) }, transaction);
      if (bookedDifferences(metricCells(metrics), previousProjection, sources).length) {
        throw new HttpError(409, 'Saved counts already differed before this booking change. Preview and reconcile this counter manually.');
      }
      prepared.push({ counter, metrics, row, sources: currentSources });
    }
    // Validate every departure before changing any metric; failure rolls back the whole daily scope.
    for (const item of prepared) await apply(item.counter, item.metrics, item.row, null,
      'Booking source changed after the counter was saved.', transaction, item.sources);
    await markProcessed(queue, transaction);
  });
}

export async function pendingCounterSourceChanges(limit: number): Promise<QueueRow[]> {
  return sequelize.query<QueueRow>(`SELECT * FROM booking_counter_sync_queue WHERE revision > processed_revision
    AND attempts < 5 AND (last_attempt_at IS NULL OR last_attempt_at < now() - interval '1 minute')
    ORDER BY requested_at LIMIT :limit`, { replacements: { limit }, type: QueryTypes.SELECT });
}
export async function recordCounterSyncFailure(q: QueueRow, message: string): Promise<void> {
  await sequelize.query(`UPDATE booking_counter_sync_queue SET attempts = attempts + 1, last_attempt_at = now(),
    last_error = :message WHERE scope_date = :date AND product_id = :productId AND revision = :revision`,
  { replacements: { date: q.scope_date, productId: q.product_id, revision: q.revision, message: message.slice(0, 1000) } });
}
