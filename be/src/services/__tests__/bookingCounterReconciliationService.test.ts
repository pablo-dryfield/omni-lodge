jest.mock('../configService.js', () => ({ refreshConfigCacheKeys: jest.fn(), getConfigValue: jest.fn() }));
jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn(), query: jest.fn() } }));
jest.mock('../counterRegistryService.js', () => ({ __esModule: true, default: { upsertMetrics: jest.fn() } }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/Counter.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), findAll: jest.fn() } }));
jest.mock('../../models/CounterChannelMetric.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/ProductType.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), findAll: jest.fn() } }));
jest.mock('../../models/Channel.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/PaymentMethod.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/Addon.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/AuditLog.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
import sequelize from '../../config/database.js';
import Counter from '../../models/Counter.js';
import Booking from '../../models/Booking.js';
import CounterChannelMetric from '../../models/CounterChannelMetric.js';
import Channel from '../../models/Channel.js';
import Addon from '../../models/Addon.js';
import AuditLog from '../../models/AuditLog.js';
import CounterRegistryService from '../counterRegistryService.js';
import { counterReviewWindow, bookedDifferences, attendanceConflicts, channelGuestTotal, validateReconciliationRange, processCounterSourceChange, reconcileCounter, reconcileCounters } from '../bookingCounterReconciliationService.js';
import { createHash } from 'node:crypto';
import { buildMetricKey } from '../counterMetricUtils.js';
import type { MetricCell } from '../counterMetricUtils.js';

const metric = (qty: number, patch: Partial<MetricCell> = {}): MetricCell => ({ counterId: 1, channelId: 2,
  kind: 'people', addonId: null, tallyType: 'booked', period: 'before_cutoff', qty, ...patch });
const sources = { channels: [{ id: 2, name: 'Viator' }], addons: [{ id: 1, name: 'Cocktails' }] } as never;
describe('counter reconciliation calculations', () => {
  it('excludes the whole current day until exactly 22:20 in Warsaw', () => {
    expect(counterReviewWindow('22:20', 'Europe/Warsaw', new Date('2026-12-20T21:19:59Z'))).toMatchObject({ includesToday: false, latestExperienceDate: '2026-12-19' });
    expect(counterReviewWindow('22:20', 'Europe/Warsaw', new Date('2026-12-20T21:20:00Z'))).toMatchObject({ includesToday: true, latestExperienceDate: '2026-12-20' });
  });
  it('uses the summer offset and stays on the correct local calendar date at midnight', () => {
    expect(counterReviewWindow('22:20', 'Europe/Warsaw', new Date('2026-06-20T20:20:00Z')).includesToday).toBe(true);
    expect(counterReviewWindow('22:20', 'Europe/Warsaw', new Date('2026-06-20T22:01:00Z')).latestExperienceDate).toBe('2026-06-20');
  });
  it('does not count photographs or double count attended guests', () => {
    expect(channelGuestTotal([metric(4), metric(3, { tallyType: 'attended', period: null }),
      metric(2, { kind: 'addon', addonId: 1 }), metric(8, { kind: 'addon', addonId: 3 })], new Set([1]))).toBe(6);
  });
  it('retains individual changed cells even when net guest difference is zero', () => {
    const saved = [metric(4), metric(2, { kind: 'addon', addonId: 1 })];
    const now = [metric(5), metric(1, { kind: 'addon', addonId: 1 })];
    expect(channelGuestTotal(saved, new Set([1]))).toBe(channelGuestTotal(now, new Set([1])));
    expect(bookedDifferences(saved, now, sources)).toHaveLength(2);
  });
  it('blocks deleting actual attendance but permits removal of un-attended refunded extras', () => {
    const saved = [metric(2), metric(2, { tallyType: 'attended', period: null }), metric(2, { kind: 'addon', addonId: 1 })];
    const now = [metric(2), metric(2, { tallyType: 'attended', period: null })];
    expect(attendanceConflicts(saved, now, bookedDifferences(saved, now, sources))).toEqual([]);
    const cancelled = [metric(0), metric(2, { tallyType: 'attended', period: null })];
    expect(attendanceConflicts(saved, cancelled, bookedDifferences(saved, cancelled, sources))).toHaveLength(1);
  });
  it('validates actual dates, ordering and bounded report ranges', () => {
    expect(validateReconciliationRange('2026-02-28', '2026-03-01').start).toBe('2026-02-28');
    expect(() => validateReconciliationRange('2024-02-29', '2024-03-01')).toThrow('legacy');
    for (const [a, b] of [['2026-02-30','2026-03-01'], ['2026-12-01','2026-11-01'], ['2024-01-01','2026-01-01']]) {
      expect(() => validateReconciliationRange(a, b)).toThrow();
    }
  });
});

describe('durable automatic counter updates', () => {
  const tx = { LOCK: { UPDATE: 'UPDATE' } };
  const counter = { id: 1, productId: 28, date: '2026-11-21', createdBy: 8, notes: null, status: 'final', update: jest.fn().mockResolvedValue(undefined) };
  let queue: Record<string, unknown>;
  beforeEach(() => {
    jest.clearAllMocks();
    queue = { scope_date: counter.date, product_id: 28, revision: '2', processed_revision: '1',
      baseline_bookings: { '77': { id: 77, status: 'confirmed', partySizeTotal: 2 } } };
    (sequelize.transaction as jest.Mock).mockImplementation(async (...args) => args.at(-1)(tx));
    (sequelize.query as jest.Mock).mockImplementation(async (sql: string) => sql.startsWith('SELECT') ? [queue] : []);
    (Counter.findAll as jest.Mock).mockResolvedValue([counter]);
    (Channel.findAll as jest.Mock).mockResolvedValue([{ id: 2, name: 'Viator' }]);
    (Addon.findAll as jest.Mock).mockResolvedValue([{ id: 1, name: 'Cocktails' }]);
    (Booking.findAll as jest.Mock).mockResolvedValue([{ id: 77, status: 'cancelled', partySizeTotal: 2, platform: 'viator' }]);
    (CounterChannelMetric.findAll as jest.Mock).mockResolvedValue([metric(2)]);
    (CounterRegistryService.upsertMetrics as jest.Mock).mockImplementation(async (...args) => {
      const options = args[5];
      return { metrics: options.previewOnly ? (options.sources.bookings.length ? [metric(2)] : []) : [] };
    });
  });
  it('updates a finalized counter only after confirming its saved pre-change baseline, and audits it', async () => {
    await processCounterSourceChange(counter.date, 28);
    expect(CounterRegistryService.upsertMetrics).toHaveBeenLastCalledWith(1, expect.any(Array), 8, undefined, tx, expect.objectContaining({ preserveAttendance: true, sources: expect.any(Object) }));
    expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ actorId: null, action: 'automatic' }), { transaction: tx });
    expect(sequelize.query).toHaveBeenLastCalledWith(expect.stringContaining('processed_revision = revision'), expect.anything());
  });
  it('leaves pre-existing drift for manual reconciliation and never writes it automatically', async () => {
    (CounterChannelMetric.findAll as jest.Mock).mockResolvedValue([metric(5)]);
    await expect(processCounterSourceChange(counter.date, 28)).rejects.toThrow('already differed');
    expect(AuditLog.create).not.toHaveBeenCalled();
    expect((CounterRegistryService.upsertMetrics as jest.Mock).mock.calls.every(c => c[5].previewOnly)).toBe(true);
  });
  it('does not create counters for future bookings or missing counter dates', async () => {
    (Counter.findAll as jest.Mock).mockResolvedValue([]);
    await processCounterSourceChange(counter.date, 28);
    expect(CounterRegistryService.upsertMetrics).not.toHaveBeenCalled();
    expect(sequelize.query).toHaveBeenLastCalledWith(expect.stringContaining('processed_revision = revision'), expect.anything());
  });
  it('moves a booking between two departures atomically, projecting each once', async () => {
    const early = { ...counter, date: '2026-12-31', departureTime: '17:00', departureTimeZone: 'Europe/Warsaw' };
    const late = { ...early, id: 2, departureTime: '19:30', update: jest.fn() };
    const old = { id: 77, status: 'confirmed', platform: 'viator', partySizeTotal: 2,
      productId: 28, experienceDate: early.date, experienceStartAt: '2026-12-31T16:00:00Z' };
    const now = { ...old, experienceStartAt: '2026-12-31T18:30:00Z' };
    queue.baseline_bookings = { '77': old };
    (Counter.findAll as jest.Mock).mockResolvedValue([early, late]);
    (Booking.findAll as jest.Mock).mockResolvedValue([now]);
    (CounterChannelMetric.findAll as jest.Mock).mockResolvedValue([metric(2)]);
    (CounterRegistryService.upsertMetrics as jest.Mock).mockImplementation(async (id, _metrics, _actor, _notes, _tx, options) => ({
      metrics: options.sources.bookings.length ? [metric(2, { counterId: id })] : [],
    }));
    await processCounterSourceChange(early.date, 28);
    expect(AuditLog.create).toHaveBeenCalledTimes(2);
    const writes = (CounterRegistryService.upsertMetrics as jest.Mock).mock.calls.filter(c => !c[5].previewOnly);
    expect(writes.map(c => [c[0], c[5].sources.bookings.map((b: { id: number }) => b.id)])).toEqual([[1, []], [2, [77]]]);
    expect(sequelize.query).toHaveBeenLastCalledWith(expect.stringContaining('processed_revision = revision'), expect.anything());
  });
  it('does not consume the daily queue when manually reconciling just one departure', async () => {
    const early = { ...counter, departureTime: '17:00', departureTimeZone: 'Europe/Warsaw' };
    const late = { ...early, id: 2, departureTime: '19:30' };
    (Counter.findByPk as jest.Mock).mockResolvedValue(early);
    (Counter.findAll as jest.Mock).mockResolvedValue([early, late]);
    const Product = (await import('../../models/Product.js')).default;
    (Product.findByPk as jest.Mock).mockResolvedValue({ productTypeId: 1 });
    const fingerprint = createHash('sha256').update(JSON.stringify([early.id, early.date, early.productId,
      early.status, early.notes, early.departureTime, early.departureTimeZone, [[buildMetricKey(metric(2)), 2]], []])).digest('hex');
    await reconcileCounter(1, fingerprint, 'Reviewed this departure', 8, [1]);
    expect(AuditLog.create).toHaveBeenCalledTimes(1);
    expect((sequelize.query as jest.Mock).mock.calls.some(([sql]) => sql.includes('processed_revision = revision'))).toBe(false);
  });
  it('rejects duplicate counters without changing either', async () => {
    (Counter.findAll as jest.Mock).mockResolvedValue([counter, { ...counter, id: 2 }]);
    await expect(processCounterSourceChange(counter.date, 28)).rejects.toThrow('Duplicate counters');
    expect(AuditLog.create).not.toHaveBeenCalled();
  });
  it('rejects access to an out-of-scope counter before any metrics are written', async () => {
    (Counter.findByPk as jest.Mock).mockResolvedValue(counter);
    const Product = (await import('../../models/Product.js')).default;
    (Product.findByPk as jest.Mock).mockResolvedValue({ productTypeId: 1 });
    await expect(reconcileCounter(1, 'a'.repeat(64), 'Reviewed source', 8, [3])).rejects.toThrow('outside your product scope');
    expect(AuditLog.create).not.toHaveBeenCalled();
  });
  const setupBulk = async () => {
    const counters = [counter, { ...counter, id: 2, date: '2026-11-22', productId: 29, update: jest.fn() }];
    (Counter.findByPk as jest.Mock).mockImplementation(async id => counters.find(c => c.id === id));
    (Counter.findAll as jest.Mock).mockImplementation(async ({ where }) => counters.filter(c => c.date === where.date));
    const Product = (await import('../../models/Product.js')).default;
    (Product.findByPk as jest.Mock).mockResolvedValue({ productTypeId: 1 });
    (CounterChannelMetric.findAll as jest.Mock).mockImplementation(async ({ where }) => [metric(2, { counterId: where.counterId })]);
    return counters.map(c => ({ counterId: c.id, fingerprint: createHash('sha256')
      .update(JSON.stringify([c.id, c.date, c.productId, c.status, c.notes, null, null, [[buildMetricKey(metric(2, { counterId: c.id })), 2]], []])).digest('hex') }));
  };
  it('reconciles multiple reviewed counters in one transaction with a shared audit batch identity', async () => {
    const items = await setupBulk();
    const result = await reconcileCounters([...items].reverse(), 'Reviewed external refunds', 8, [1], 100);
    expect(result.reconciled).toBe(2);
    expect(result.counters.map(c => c.counterId)).toEqual([1, 2]);
    expect(sequelize.transaction).toHaveBeenCalledTimes(1);
    expect(AuditLog.create).toHaveBeenCalledTimes(2);
    for (const [audit, options] of (AuditLog.create as jest.Mock).mock.calls) {
      expect(audit).toMatchObject({ actorId: 8, metaJson: { batchId: result.batchId, reason: 'Reviewed external refunds' } });
      expect(options.transaction).toBe(tx);
    }
  });
  it('validates every selected preview before the first metric write', async () => {
    const items = await setupBulk(); items[1].fingerprint = '0'.repeat(64);
    await expect(reconcileCounters(items, 'Reviewed external refunds', 8, [1], 100)).rejects.toThrow('Counter #2');
    expect(AuditLog.create).not.toHaveBeenCalled();
    expect((CounterRegistryService.upsertMetrics as jest.Mock).mock.calls.every(c => c[5].previewOnly)).toBe(true);
  });
  it('rejects a later out-of-scope counter without applying earlier valid counters', async () => {
    const items = await setupBulk();
    const Product = (await import('../../models/Product.js')).default;
    (Product.findByPk as jest.Mock).mockImplementation(async id => ({ productTypeId: id === 28 ? 1 : 3 }));
    await expect(reconcileCounters(items, 'Reviewed external refunds', 8, [1], 100)).rejects.toThrow('outside your product scope');
    expect(AuditLog.create).not.toHaveBeenCalled();
    expect((CounterRegistryService.upsertMetrics as jest.Mock).mock.calls.every(c => c[5].previewOnly)).toBe(true);
  });
  it('rejects duplicate, excessive or invalid selections before opening a transaction', async () => {
    const items = await setupBulk();
    for (const list of [[items[0], items[0]], items, [], [{ counterId: 1, fingerprint: 'invalid' }]]) {
      await expect(reconcileCounters(list, 'Reviewed sources', 8, null, 1)).rejects.toThrow();
    }
    expect(sequelize.transaction).not.toHaveBeenCalled();
  });
});
