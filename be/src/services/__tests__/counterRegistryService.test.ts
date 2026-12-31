jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../../config/database.js', () => ({
  __esModule: true,
  default: { transaction: jest.fn() },
}));
jest.mock('../walkInTicketService.js', () => ({ getWalkInTicketTypes: jest.fn().mockResolvedValue([]) }));
jest.mock('../staffFreeEntryService.js', () => ({ reconcileStaffFreeAllowances: jest.fn(), staffFreeCounterEntries: jest.fn().mockResolvedValue([]) }));
jest.mock('../staffFreeCounterMetricsService.js', () => ({ getStaffFreeCounterMetrics: jest.fn().mockResolvedValue({ qualifyingCustomers: 0, busyThreshold: 20, minimumPricePercent: 50, normalPrices: {}, includedCount: 0, excludedCount: 0 }) }));
jest.mock('../../models/StaffFreeEntry.js', () => ({ __esModule: true, default: { count: jest.fn().mockResolvedValue(0) } }));
jest.mock('../walkInPaymentService.js', () => ({ validateCounterWalkInNotes: jest.fn(async (notes: unknown) => notes) }));
jest.mock('../../models/Counter.js', () => ({
  __esModule: true,
  default: { findByPk: jest.fn(), update: jest.fn() },
}));
jest.mock('../../models/CounterChannelMetric.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn(), bulkCreate: jest.fn() },
}));
jest.mock('../../models/CounterUser.js', () => ({
  __esModule: true,
  default: { count: jest.fn(), findAll: jest.fn() },
}));
jest.mock('../../models/Channel.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/PaymentMethod.js', () => ({ __esModule: true, default: { findAll: jest.fn().mockResolvedValue([]) } }));
jest.mock('../../models/Addon.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ProductAddon.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ChannelProductPrice.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/User.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/UserType.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ShiftTypeProduct.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ShiftInstance.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ShiftAssignment.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ShiftRole.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/UserShiftRole.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/NightReport.js', () => ({ __esModule: true, default: { findOne: jest.fn(), create: jest.fn() } }));
jest.mock('../../models/AssistantManagerTaskLog.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/AssistantManagerTaskTemplate.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../taskAutomationService.js', () => ({ synchronizeTasksForActivity: jest.fn() }));
jest.mock('../volunteerAttendanceCheckService.js', () => ({ assertAttendanceEvidencePreserved: jest.fn() }));
jest.mock('../cleaningSubmissionService.js', () => ({
  assertCleaningEvidencePreserved: jest.fn(), assertCleaningTaskLogMutable: jest.fn(), isCleaningTaskCompletionManaged: jest.fn(),
}));
jest.mock('../../models/Booking.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../inventoryService.js', () => ({
  reconcileCounterInventory: jest.fn(),
}));
jest.mock('../storefrontOrderResourceReservationService.js', () => ({
  lockStorefrontInventoryReservationsForCounter: jest.fn().mockResolvedValue({ reservationIds: [] }),
  releaseReconciledStorefrontInventoryReservations: jest.fn().mockResolvedValue(0),
}));

import sequelize from '../../config/database';
import { DID_NOT_OPERATE_NOTE } from '../../constants/nightReports';
import Addon from '../../models/Addon';
import AssistantManagerTaskLog from '../../models/AssistantManagerTaskLog';
import AssistantManagerTaskTemplate from '../../models/AssistantManagerTaskTemplate';
import Booking from '../../models/Booking';
import Channel from '../../models/Channel';
import Counter from '../../models/Counter';
import NightReport from '../../models/NightReport';
import StaffFreeEntry from '../../models/StaffFreeEntry';
import Product from '../../models/Product';
import CounterChannelMetric from '../../models/CounterChannelMetric';
import CounterUser from '../../models/CounterUser';
import CounterRegistryService from '../counterRegistryService';
import { synchronizeTasksForActivity } from '../taskAutomationService';
import { reconcileCounterInventory } from '../inventoryService';
import {
  lockStorefrontInventoryReservationsForCounter,
} from '../storefrontOrderResourceReservationService';

const mockTransaction = sequelize.transaction as jest.Mock;
const mockAddonFindAll = Addon.findAll as jest.Mock;
const mockBookingFindAll = Booking.findAll as jest.Mock;
const mockChannelFindAll = Channel.findAll as jest.Mock;
const mockMetricFindAll = CounterChannelMetric.findAll as jest.Mock;
const mockMetricBulkCreate = CounterChannelMetric.bulkCreate as jest.Mock;
const mockCounterFindByPk = Counter.findByPk as jest.Mock;
const mockCounterUserCount = CounterUser.count as jest.Mock;
const mockReconcileCounterInventory = reconcileCounterInventory as jest.Mock;
const mockLockCounterReservations = lockStorefrontInventoryReservationsForCounter as jest.Mock;

describe('CounterRegistryService.upsertMetrics', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTransaction.mockImplementation(async (callback: (transaction: object) => unknown) => callback({}));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    ['original storefront snapshot', 4, false],
    ['Stripe-rectified canonical extras', 2, false],
    ['partner Channel storefront snapshot', 4, true],
    ['cash partner with genuine Walk-Ins', 2, true, true],
  ])('rebuilds add-ons and normal people from %s', async (_source, remainingCocktails, partnerBooking, mixedWalkIns = false) => {
    const counter = {
      id: 920,
      date: '2026-08-20',
      notes: mixedWalkIns ? '-- CASH-SNAPSHOT START --' + JSON.stringify({ channels: { 15: { tickets: [{ key: 'normal', currencies: [{ people: 3, addons: { 1: 1 } }] }] } } }) + '-- CASH-SNAPSHOT END --' : null,
      productId: 28,
    };
    jest.spyOn(CounterRegistryService, 'loadCounterById').mockResolvedValue(counter as never);
    jest.spyOn(CounterRegistryService, 'buildContext').mockResolvedValue({
      counter,
      channels: [
        {
          id: 15,
          name: partnerBooking ? 'Partner Walking Tours' : 'OmniLodge',
          sortOrder: 0,
          paymentMethodId: null,
          paymentMethodName: mixedWalkIns ? 'Cash' : 'Card',
          cashPrice: null,
          cashPaymentEligible: mixedWalkIns,
          walkInTicketPrices: [],
        },
      ],
      addons: [
        {
          addonId: 1,
          name: 'Cocktails',
          key: 'cocktails',
          maxPerAttendee: null,
          sortOrder: 0,
        },
      ],
      product: null,
    } as never);
    mockChannelFindAll.mockResolvedValue([
      {
        id: 15,
        name: partnerBooking ? 'Partner Walking Tours' : 'OmniLodge',
        paymentMethodId: null,
        paymentMethod: { name: mixedWalkIns ? 'Cash' : 'Card' },
      },
      ...(partnerBooking ? [{ id: 99, name: 'OmniLodge', paymentMethodId: null, paymentMethod: { name: 'Card' } }] : []),
    ]);
    mockAddonFindAll.mockResolvedValue([{ id: 1, name: 'Cocktails' }]);
    mockBookingFindAll.mockResolvedValue([
      {
        id: 9918,
        ...(partnerBooking ? { channelId: 15 } : {}),
        platform: 'omnilodge',
        status: 'confirmed',
        guestEmail: 'guest@example.com',
        guestFirstName: 'Konstantin',
        guestLastName: 'Jäger',
        sourceReceivedAt: new Date('2026-08-20T18:00:00.000Z'),
        partySizeTotal: 4,
        partySizeAdults: 4,
        partySizeChildren: 0,
        addonsSnapshot: {
          addons: [{ addonId: 1, name: 'Cocktails', quantity: 4 }],
          ...(remainingCocktails === 2 ? { extras: { cocktails: 2, tshirts: 0, photos: 0 } } : {}),
          partyBreakdown: { men: 4, women: 0 },
        },
        attendedTotal: 4,
        attendedAddonsSnapshot: { cocktails: remainingCocktails, tshirts: 0, photos: 0 },
        addonRefundActions: null,
        attendanceStatus: 'checked_in_full',
      },
    ]);
    let persisted: Array<Record<string, unknown>> = [];
    mockMetricFindAll.mockResolvedValueOnce([]).mockImplementationOnce(async () => persisted);
    mockMetricBulkCreate.mockImplementationOnce(async (rows) => { persisted = rows; return rows; });

    const result = await CounterRegistryService.upsertMetrics(920, [], 191);

    expect(mockMetricBulkCreate).toHaveBeenCalledTimes(1);
    expect(mockMetricBulkCreate.mock.calls[0][0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          counterId: 920,
          channelId: 15,
          kind: 'addon',
          addonId: 1,
          tallyType: 'booked',
          period: 'before_cutoff',
          qty: remainingCocktails,
        }),
        expect.objectContaining({
          counterId: 920,
          channelId: 15,
          kind: 'addon',
          addonId: 1,
          tallyType: 'attended',
          period: null,
          qty: remainingCocktails + (mixedWalkIns ? 1 : 0),
        }),
      ]),
    );
    expect(result.derivedSummary.totals.addons.cocktails).toMatchObject({ attended: remainingCocktails + (mixedWalkIns ? 1 : 0), nonShow: 0 });
    expect(result.derivedSummary.totals.people.attended).toBe(4 - Number(remainingCocktails) + (mixedWalkIns ? 2 : 0));
    if (mixedWalkIns) expect(mockMetricBulkCreate.mock.calls[0][0]).toEqual(expect.arrayContaining([expect.objectContaining({ channelId: 15, kind: 'people', tallyType: 'booked', period: 'after_cutoff', qty: 2 })]));
  });

  it('keeps declined external add-ons as booked no-shows while preserving the people split', async () => {
    const counter = {
      id: 921,
      date: '2026-09-12',
      productId: 28,
    };
    jest.spyOn(CounterRegistryService, 'loadCounterById').mockResolvedValue(counter as never);
    jest.spyOn(CounterRegistryService, 'buildContext').mockResolvedValue({
      counter,
      channels: [
        {
          id: 15,
          name: 'OmniLodge',
          sortOrder: 0,
          paymentMethodId: null,
          paymentMethodName: 'Card',
          cashPrice: null,
          cashPaymentEligible: false,
          walkInTicketPrices: [],
        },
      ],
      addons: [
        {
          addonId: 1,
          name: 'Cocktails',
          key: 'cocktails',
          maxPerAttendee: null,
          sortOrder: 0,
        },
      ],
      product: null,
    } as never);
    mockChannelFindAll.mockResolvedValue([
      {
        id: 15,
        name: 'OmniLodge',
        paymentMethodId: null,
        paymentMethod: { name: 'Card' },
      },
    ]);
    mockAddonFindAll.mockResolvedValue([{ id: 1, name: 'Cocktails' }]);
    mockBookingFindAll.mockResolvedValue([
      {
        id: 9920,
        platform: 'omnilodge',
        status: 'confirmed',
        guestEmail: 'andre@example.com',
        guestFirstName: 'André',
        guestLastName: 'Schlüß',
        sourceReceivedAt: new Date('2026-09-12T17:00:00.000Z'),
        partySizeTotal: 17,
        partySizeAdults: 17,
        partySizeChildren: 0,
        addonsSnapshot: {
          addons: [{ addonId: 1, name: 'Cocktails', quantity: 17 }],
          partyBreakdown: { men: 17, women: 0 },
        },
        attendedTotal: 12,
        attendedAddonsSnapshot: { cocktails: 0, tshirts: 0, photos: 0 },
        addonRefundActions: [
          {
            id: 'declined-cocktails',
            status: 'declined',
            addonKey: 'cocktails',
            quantity: 17,
          },
        ],
        attendanceStatus: 'checked_in_partial',
      },
    ]);

    let persistedRows: Array<Record<string, unknown>> = [];
    mockMetricFindAll
      .mockResolvedValueOnce([])
      .mockImplementationOnce(async () => persistedRows);
    mockMetricBulkCreate.mockImplementationOnce(async (rows) => {
      persistedRows = rows as Array<Record<string, unknown>>;
      return rows;
    });

    const result = await CounterRegistryService.upsertMetrics(921, [], 191);

    expect(mockMetricBulkCreate.mock.calls[0][0]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          counterId: 921,
          channelId: 15,
          kind: 'people',
          addonId: null,
          tallyType: 'booked',
          period: 'before_cutoff',
          qty: 17,
        }),
        expect.objectContaining({
          counterId: 921,
          channelId: 15,
          kind: 'people',
          addonId: null,
          tallyType: 'attended',
          period: null,
          qty: 12,
        }),
        expect.objectContaining({
          counterId: 921,
          channelId: 15,
          kind: 'addon',
          addonId: 1,
          tallyType: 'booked',
          period: 'before_cutoff',
          qty: 17,
        }),
      ]),
    );
    expect(result.derivedSummary.totals.people).toEqual({
      bookedBefore: 17,
      bookedAfter: 0,
      attended: 12,
      nonShow: 5,
    });
    expect(result.derivedSummary.totals.addons.cocktails).toEqual(expect.objectContaining({
      bookedBefore: 17,
      bookedAfter: 0,
      attended: 0,
      nonShow: 17,
    }));
  });
});

describe('Night reports submitted by a finalized counter', () => {
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const counter = {
    id: 920, date: '2026-09-06', status: 'final', userId: 191, notes: null,
    productId: 28, product: { id: 28, name: 'Pub Crawl' },
  };
  const buildPayload = (notes: string | null = null) => {
    const current = { ...counter, notes };
    jest.spyOn(CounterRegistryService, 'loadCounterById').mockResolvedValue(current as never);
    return CounterRegistryService.buildPayload({
      counter: current, product: counter.product, channels: [], addons: [],
    } as never);
  };
  const log = { id: 71, status: 'pending', meta: { points: 2 }, update: jest.fn() };

  beforeEach(() => {
    jest.clearAllMocks();
    mockTransaction.mockImplementation(async run => run(transaction));
    mockMetricFindAll.mockResolvedValue([]);
    (CounterUser.findAll as jest.Mock).mockResolvedValue([]);
    (NightReport.findOne as jest.Mock).mockResolvedValue(null);
    (NightReport.create as jest.Mock).mockImplementation(async values => ({ id: 44, ...values }));
    (AssistantManagerTaskTemplate.findAll as jest.Mock).mockResolvedValue([
      { id: 11, scheduleConfig: { nightReportRules: [{ productNames: ['Pub Crawl'], taskDateOffsetDays: 1 }] } },
      { id: 12, scheduleConfig: { nightReportRules: [{ productIds: [29] }] } },
    ]);
    (AssistantManagerTaskLog.findAll as jest.Mock).mockResolvedValue([log]);
  });

  afterEach(() => jest.restoreAllMocks());

  it('waives existing Monday tasks when the empty Sunday counter creates a submitted report', async () => {
    await buildPayload();

    expect(NightReport.create).toHaveBeenCalledWith(expect.objectContaining({
      counterId: 920, activityDate: '2026-09-06', status: 'submitted', notes: DID_NOT_OPERATE_NOTE,
    }), { transaction });
    expect(AssistantManagerTaskLog.findAll).toHaveBeenCalledTimes(1);
    expect(AssistantManagerTaskLog.findAll).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ templateId: 11, taskDate: '2026-09-07' }), lock: 'UPDATE', transaction,
    }));
    expect(log.update).toHaveBeenCalledWith(expect.objectContaining({
      status: 'waived', meta: expect.objectContaining({
        points: 2, waiverPreviousStatus: 'pending',
        waiverSource: expect.objectContaining({ reportId: 44, productId: 28, productName: 'Pub Crawl', taskDate: '2026-09-07' }),
      }),
    }), { transaction });
    expect(synchronizeTasksForActivity).toHaveBeenCalledWith('2026-09-06', 28, transaction);
  });

  it('applies the same rules in the transaction that submits an existing draft', async () => {
    const draft = { id: 45, counterId: 920, activityDate: counter.date, status: 'draft', notes: null, save: jest.fn() };
    (NightReport.findOne as jest.Mock).mockResolvedValue(draft);
    await buildPayload(DID_NOT_OPERATE_NOTE);
    expect(Counter.update).not.toHaveBeenCalled();
    expect(NightReport.create).not.toHaveBeenCalled();
    expect(draft).toMatchObject({ status: 'submitted', notes: DID_NOT_OPERATE_NOTE });
    expect(draft.save).toHaveBeenCalledWith({ transaction });
    expect(log.update).toHaveBeenCalledWith(expect.objectContaining({ status: 'waived' }), { transaction });
    expect(synchronizeTasksForActivity).toHaveBeenCalledWith(counter.date, 28, transaction);
  });

  it('propagates waiver failures to the transaction that creates the report', async () => {
    log.update.mockRejectedValueOnce(new Error('Task update failed'));
    await expect(buildPayload()).rejects.toThrow('Task update failed');
    expect(mockTransaction).toHaveBeenCalledTimes(1);
    expect(Counter.update).toHaveBeenCalledWith(expect.objectContaining({ notes: DID_NOT_OPERATE_NOTE }),
      expect.objectContaining({ transaction }));
    expect(synchronizeTasksForActivity).not.toHaveBeenCalled();
  });

  it('does not resubmit or change tasks when reading a previously submitted report', async () => {
    const submitted = { status: 'submitted', notes: 'Activity ran', save: jest.fn() };
    (NightReport.findOne as jest.Mock).mockResolvedValue(submitted);
    await buildPayload(DID_NOT_OPERATE_NOTE);
    expect(submitted.save).not.toHaveBeenCalled();
    expect(log.update).not.toHaveBeenCalled();
    expect(synchronizeTasksForActivity).not.toHaveBeenCalled();
  });

  it('does not infer non-operation when staff attended for free', async () => {
    (StaffFreeEntry.count as jest.Mock).mockResolvedValueOnce(1);
    await buildPayload();
    expect(NightReport.create).not.toHaveBeenCalled();
    expect(log.update).not.toHaveBeenCalled();
    expect(synchronizeTasksForActivity).not.toHaveBeenCalled();
  });
});

describe('CounterRegistryService.updateCounterMetadata', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockTransaction.mockImplementation(async (callback: (transaction: object) => unknown) => callback({
      LOCK: { UPDATE: 'UPDATE' },
    }));
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('does not finalize twice when another request won the Counter row lock', async () => {
    const staleCounter = {
      id: 920,
      date: '2026-08-20',
      productId: 28,
      userId: 191,
      status: 'draft',
    };
    const lockedCounter = {
      ...staleCounter,
      status: 'final',
      updatedBy: 191,
      set: jest.fn(),
      save: jest.fn().mockResolvedValue(undefined),
    };
    const refreshedCounter = { ...lockedCounter };
    jest.spyOn(CounterRegistryService, 'loadCounterById')
      .mockResolvedValueOnce(staleCounter as never)
      .mockResolvedValueOnce(refreshedCounter as never);
    jest.spyOn(CounterRegistryService, 'buildContext').mockResolvedValue({} as never);
    const expectedPayload = { counter: { id: 920, status: 'final' } };
    jest.spyOn(CounterRegistryService, 'buildPayload').mockResolvedValue(expectedPayload as never);
    const finalizeAttendance = jest.spyOn(
      CounterRegistryService,
      'finalizeBookingAttendanceForCounter',
    );
    mockCounterUserCount.mockResolvedValue(1);
    mockCounterFindByPk.mockResolvedValue(lockedCounter);

    await expect(CounterRegistryService.updateCounterMetadata(
      920,
      { status: 'final' },
      191,
    )).resolves.toBe(expectedPayload);

    expect(mockCounterFindByPk).toHaveBeenCalledWith(920, expect.objectContaining({
      lock: 'UPDATE',
    }));
    expect(lockedCounter.save).not.toHaveBeenCalled();
    expect(finalizeAttendance).not.toHaveBeenCalled();
    expect(mockReconcileCounterInventory).not.toHaveBeenCalled();
    expect(mockLockCounterReservations).not.toHaveBeenCalled();
  });
});


describe('read-only booked-count projection', () => {
  it('removes stale refunded cocktails, preserves attendance/cash/Walk-Ins, and makes no writes', async () => {
    jest.clearAllMocks();
    const counter = { id: 1, date: '2026-11-28', productId: 28, notes: null, createdBy: 8 };
    const cell = (kind: string, tallyType: string, qty: number, addonId: number | null = null, channelId = 2) => ({
      counterId: 1, kind, tallyType, qty, addonId, channelId, period: tallyType === 'attended' ? null : 'before_cutoff',
    });
    const saved = [cell('people','booked',11),cell('people','attended',11),cell('addon','booked',8,1),
      cell('cash_payment','attended',330,null,5),cell('people','attended',3,null,5)];
    const result = await CounterRegistryService.upsertMetrics(1, saved as never, 8, undefined, {} as never, {
      previewOnly: true, preserveAttendance: true, sources: {
        counter, metrics: saved,
        channels: [{id:2,name:'Viator',paymentMethod:{name:'Online'}},{id:5,name:'Walk-In',paymentMethod:{name:'Cash'}}],
        addons: [{id:1,name:'Cocktails'}],
        bookings: [{id:77,platform:'viator',channelId:2,status:'confirmed',partySizeTotal:11,attendedTotal:11,
          guestEmail:'fixture@example.test',sourceReceivedAt:new Date('2026-11-27T18:00Z'),
          addonsSnapshot:{extras:{cocktails:0}},attendedAddonsSnapshot:{extras:{cocktails:0}}}],
      } as never,
    });
    expect(result.metrics.find(m=>m.channelId===2 && m.kind==='people' && m.tallyType==='attended')?.qty).toBe(11);
    expect(result.metrics.find(m=>m.channelId===2 && m.kind==='addon' && m.tallyType==='booked')?.qty).toBe(0);
    expect(result.metrics.find(m=>m.channelId===5 && m.kind==='cash_payment')?.qty).toBe(330);
    expect(result.metrics.find(m=>m.channelId===5 && m.kind==='people' && m.tallyType==='attended')?.qty).toBe(3);
    expect(mockMetricBulkCreate).not.toHaveBeenCalled();
    expect(mockMetricFindAll).not.toHaveBeenCalled();
    expect(mockBookingFindAll).not.toHaveBeenCalled();
    expect(mockReconcileCounterInventory).not.toHaveBeenCalled();
  });
});


describe('surplus cocktail purchases are not guests', () => {
  const counter = { id: 1034, date: '2026-11-30', productId: 28, notes: null, createdBy: 8 };
  const channels = [{ id: 6, name: 'Ecwid', paymentMethod: { name: 'Card' } },
    { id: 5, name: 'Walk-In', paymentMethod: { name: 'Cash' } }];
  const addons = [{ id: 1, name: 'Cocktails' }, { id: 2, name: 'Photos' }];
  const sourceBooking = (attendedTotal = 1) => ({
    id: 12285, platform: 'ecwid', channelId: 6, status: 'confirmed',
    partySizeTotal: 1, attendedTotal, guestEmail: 'fixture@example.test',
    sourceReceivedAt: new Date('2026-11-30T20:37:38Z'),
    addonsSnapshot: { extras: { cocktails: 2, photos: 3 } },
    attendedAddonsSnapshot: { cocktails: attendedTotal, photos: 3 },
    attendanceStatus: attendedTotal ? 'checked_in_full' : 'no_show',
  });

  afterEach(() => jest.restoreAllMocks());

  it.each([0, 1])('projects one guest with %i attended, preserving purchased units and cash/Walk-Ins', async attendedTotal => {
    jest.clearAllMocks();
    const booking = sourceBooking(attendedTotal);
    const before = JSON.stringify(booking);
    const saved = [
      { counterId: 1034, channelId: 6, kind: 'addon', addonId: 1, tallyType: 'booked', period: 'after_cutoff', qty: 2 },
      { counterId: 1034, channelId: 6, kind: 'addon', addonId: 1, tallyType: 'attended', period: null, qty: attendedTotal },
      { counterId: 1034, channelId: 5, kind: 'people', addonId: null, tallyType: 'attended', period: null, qty: 1 },
      { counterId: 1034, channelId: 5, kind: 'cash_payment', addonId: null, tallyType: 'attended', period: null, qty: 120 },
    ];
    const result = await CounterRegistryService.upsertMetrics(1034, saved as never, 8, undefined, {} as never, {
      previewOnly: true, preserveAttendance: true,
      sources: { counter, channels, addons, metrics: saved, bookings: [booking] } as never,
    });
    expect(result.derivedSummary.totals.addons.cocktails).toMatchObject({ bookedAfter: 1, attended: attendedTotal, nonShow: 1 - attendedTotal });
    expect(result.derivedSummary.totals.addons.photos).toMatchObject({ bookedAfter: 3 });
    expect(result.metrics.find(m => m.kind === 'cash_payment')?.qty).toBe(120);
    expect(result.metrics.find(m => m.channelId === 5 && m.kind === 'people' && m.tallyType === 'attended')?.qty).toBe(1);
    expect(JSON.stringify(booking)).toBe(before);
    expect(mockMetricBulkCreate).not.toHaveBeenCalled();
  });

  it('uses the same bounded guest count when building the counter summary from booking attendance', async () => {
    jest.clearAllMocks();
    const booking = sourceBooking();
    mockBookingFindAll.mockResolvedValue([booking]);
    const summary = {
      byChannel: [{ channelId: 6, channelName: 'Ecwid',
        people: { bookedBefore: 0, bookedAfter: 0, attended: 0, nonShow: 0 }, addons: {} }],
      totals: { people: { bookedBefore: 0, bookedAfter: 0, attended: 0, nonShow: 0 }, addons: {} },
    };
    type Summary = import('../counterMetricUtils').CounterSummary;
    const service = CounterRegistryService as unknown as {
      applyAttendanceNoShowSummary: (...args: unknown[]) => Promise<Summary>;
    };
    const result = await service.applyAttendanceNoShowSummary(summary, counter, channels, [
      { addonId: 1, name: 'Cocktails', key: 'cocktails' },
      { addonId: 2, name: 'Photos', key: 'photos' },
    ]);
    expect(result.totals.addons.cocktails).toMatchObject({ bookedAfter: 1, attended: 1, nonShow: 0 });
    expect(result.totals.addons.photos).toMatchObject({ bookedAfter: 3, attended: 3 });
    expect(booking.addonsSnapshot.extras.cocktails).toBe(2);
  });
});


describe('CounterRegistryService departure creation', () => {
  const counter = { id: 920, date: '2026-12-31', userId: 2, productId: 32, departureTime: '17:00', departureTimeZone: 'Europe/Warsaw' };
  const methods = CounterRegistryService as unknown as { buildContext: (...args: unknown[]) => unknown; buildPayload: (...args: unknown[]) => unknown };
  beforeEach(() => {
    jest.clearAllMocks();
    mockBookingFindAll.mockResolvedValue([]);
    Object.assign(Counter, { findOne: jest.fn().mockResolvedValue(null),
      findOrCreate: jest.fn().mockResolvedValue([counter, true]) });
    Object.assign(Product, { findByPk: jest.fn().mockResolvedValue({ id: 32, storefrontConfig: { startTimes: ['17:00', '19:30'] } }) });
    jest.spyOn(CounterRegistryService, 'loadUser').mockResolvedValue({ id: 2 } as never);
    jest.spyOn(CounterRegistryService, 'loadCounterById').mockResolvedValue(counter as never);
    jest.spyOn(methods, 'buildContext').mockResolvedValue({} as never);
    jest.spyOn(methods, 'buildPayload').mockReturnValue({ counter });
  });
  afterEach(() => jest.restoreAllMocks());
  it('requires an explicit configured choice for a multi-departure product', async () => {
    await expect(CounterRegistryService.findOrCreateCounter({ date: counter.date, userId: 2, productId: 32 }, 1)).rejects.toThrow('Select a configured departure');
    expect(Counter.findOrCreate).not.toHaveBeenCalled();
  });
  it('automatically selects the only configured departure and snapshots its timezone', async () => {
    (Product.findByPk as jest.Mock).mockResolvedValue({ id: 32, storefrontConfig: { startTimes: ['17:00'] } });
    await CounterRegistryService.findOrCreateCounter({ date: counter.date, userId: 2, productId: 32 }, 1);
    expect(Counter.findOrCreate).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ departureTime: '17:00' }),
      defaults: expect.objectContaining({ departureTime: '17:00', departureTimeZone: 'Europe/Warsaw' }) }));
  });
  it('accepts a legacy time still present in bookings for the selected date', async () => {
    mockBookingFindAll.mockResolvedValue([{ experienceStartAt: '2026-12-31T20:00:00Z' }]);
    await CounterRegistryService.findOrCreateCounter({ date: counter.date, userId: 2, productId: 32, departureTime: '21:00' }, 1);
    expect(Counter.findOrCreate).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ departureTime: '21:00' }) }));
  });
  it('does not silently replace the existing departure manager', async () => {
    (Counter.findOrCreate as jest.Mock).mockResolvedValue([{ ...counter, userId: 3 }, false]);
    await expect(CounterRegistryService.findOrCreateCounter({ date: counter.date, userId: 2, productId: 32, departureTime: '17:00' }, 1)).rejects.toThrow('Open it to change its manager');
  });
  it('cannot create a timed departure alongside a historical daily counter', async () => {
    (Counter.findOne as jest.Mock).mockResolvedValue({ ...counter, departureTime: null });
    await expect(CounterRegistryService.findOrCreateCounter({ date: counter.date, userId: 2, productId: 32, departureTime: '19:30' }, 1)).rejects.toThrow('cannot overlap');
    expect(Counter.findOrCreate).not.toHaveBeenCalled();
  });
  it('keeps the saved departure immutable when reopening a counter', async () => {
    await expect(CounterRegistryService.findOrCreateCounter({ date: counter.date, userId: 2, productId: 32, counterId: counter.id, departureTime: '19:30' }, 1)).rejects.toThrow('keeps its departure');
    expect(Counter.findOrCreate).not.toHaveBeenCalled();
  });
});

describe('read-only counter snapshots', () => {
  afterEach(() => jest.restoreAllMocks());
  it('omits automatic night reports on snapshots and preserves the normal staff payload behaviour', async () => {
    jest.clearAllMocks();
    const counter={id:800,date:'2026-12-31',status:'final',notes:null,productId:null};
    const methods=CounterRegistryService as unknown as {ensureNightReportForCounter:(...args:unknown[])=>Promise<void>};
    jest.spyOn(CounterRegistryService,'loadCounterById').mockResolvedValue(counter as never);
    jest.spyOn(CounterRegistryService,'buildContext').mockResolvedValue({counter,channels:[],addons:[],product:null} as never);
    const ensure=jest.spyOn(methods,'ensureNightReportForCounter').mockResolvedValue();
    mockMetricFindAll.mockResolvedValue([]);(CounterUser.findAll as jest.Mock).mockResolvedValue([]);
    const snapshot=await CounterRegistryService.readCounterSnapshot(800);
    expect(snapshot.counter.status).toBe('final');expect(snapshot.counter.notes).toBeNull();
    expect(ensure).not.toHaveBeenCalled();expect(mockTransaction).not.toHaveBeenCalled();
    await CounterRegistryService.getCounterById(800);
    expect(ensure).toHaveBeenCalledTimes(1);
  });
});

describe('counter manager account roles',()=>{
  afterEach(()=>jest.restoreAllMocks());
  const methods=CounterRegistryService as unknown as {buildContext:(...args:unknown[])=>Promise<unknown>;buildPayload:(context:unknown)=>unknown};
  function fixture(slug:string,currentManager=5){
    jest.clearAllMocks();
    const counter={id:800,userId:currentManager,status:'reservations',set:jest.fn(),save:jest.fn(async()=>{})};
    counter.set.mockImplementation((values:object)=>Object.assign(counter,values));
    jest.spyOn(CounterRegistryService,'loadCounterById').mockResolvedValue(counter as never);
    jest.spyOn(CounterRegistryService,'loadUser').mockResolvedValue({id:5,role:{slug}} as never);
    jest.spyOn(methods,'buildContext').mockResolvedValue({counter});
    jest.spyOn(methods,'buildPayload').mockImplementation(context=>context);
    mockCounterFindByPk.mockResolvedValue(counter);
    mockTransaction.mockImplementation(async(callback:(transaction:object)=>unknown)=>callback({LOCK:{UPDATE:'UPDATE'}}));
    return counter;
  }
  it.each(['admin','administrator','Administrator','owner','manager','assistant-manager'])('accepts %s when reopening the saved manager',async slug=>{
    fixture(slug);
    await expect(CounterRegistryService.updateCounterMetadata(800,{userId:5},1)).resolves.toBeDefined();
    expect(mockTransaction).not.toHaveBeenCalled();
  });
  it('can change an existing counter manager to an administrator through the native save',async()=>{
    const counter=fixture('administrator',2);
    await CounterRegistryService.updateCounterMetadata(800,{userId:5},1);
    expect(counter.set).toHaveBeenCalledWith({userId:5});expect(counter.save).toHaveBeenCalledTimes(1);
  });
  it.each(['partner','affiliate','volunteer','pub-crawl-guide'])('keeps %s ineligible for manager metadata changes',async slug=>{
    fixture(slug,2);
    await expect(CounterRegistryService.updateCounterMetadata(800,{userId:5},1)).rejects.toThrow('Counter manager must be');
    expect(mockTransaction).not.toHaveBeenCalled();
  });
});
