import type { Response } from 'express';
import { Op } from 'sequelize';
jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));

jest.mock('../../models/Booking.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/BookingEmail.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/BookingEvent.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/EmailTemplate.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/Channel.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/ChannelCommission.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/Guest.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/CounterProduct.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/ProductAlias.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/ProductAddon.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/StorefrontOrder.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/StorefrontOrderItem.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/RequiredAction.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../services/storefrontBookingActivityService.js', () => ({
  getBookingStorefrontActivity: jest.fn(),
}));
jest.mock('../../finance/services/stripeClient.js', () => ({
  getStripeClient: jest.fn(),
  getStripeTestClient: jest.fn(),
}));
jest.mock('../../services/bookings/bookingIngestionService.js', () => ({
  ingestAllBookingEmails: jest.fn(),
  ingestLatestBookingEmails: jest.fn(),
  processBookingEmail: jest.fn(),
}));
jest.mock('../../services/bookings/gmailClient.js', () => new Proxy(
  { __esModule: true },
  { get: (target, key) => key === '__esModule' ? target.__esModule : jest.fn() },
));
jest.mock('../../services/emailTemplates/emailTemplateRenderer.js', () => new Proxy(
  { __esModule: true },
  { get: (target, key) => key === '__esModule' ? target.__esModule : jest.fn() },
));
jest.mock('../../services/bookings/ecwidUtmSyncService.js', () => ({
  syncEcwidBookingUtmByBookingId: jest.fn(),
}));
jest.mock('../../services/ecwidService.js', () => new Proxy(
  { __esModule: true },
  { get: (target, key) => key === '__esModule' ? target.__esModule : jest.fn() },
));
jest.mock('../../services/bookings/customerEmailActionRules.js', () => ({
  customerEmailActionTargetsUser: jest.fn(),
}));
jest.mock('../../services/directBookingActionEmailService.js', () => new Proxy(
  { __esModule: true },
  { get: (target, key) => key === '__esModule' ? target.__esModule : jest.fn() },
));
jest.mock('../../services/storefrontOrderEmailService.js', () => new Proxy(
  { __esModule: true },
  { get: (target, key) => key === '__esModule' ? target.__esModule : jest.fn() },
));
jest.mock('../../services/storefrontCartRecoveryEmailService.js', () => ({
  buildStorefrontCartRecoveryEmail: jest.fn(),
}));
jest.mock('../directBookingIntegrationController.js', () => new Proxy(
  { __esModule: true },
  { get: (target, key) => key === '__esModule' ? target.__esModule : jest.fn() },
));
jest.mock('../../services/counterRegistryService.js', () => ({
  __esModule: true,
  default: {},
}));
jest.mock('../../services/bookings/customerEmailThreadService.js', () => ({
  recordCustomerEmailThreadParticipant: jest.fn(),
}));
jest.mock('../../services/bookings/customerEmailActionService.js', () => ({
  resolveCustomerEmailActionsForReply: jest.fn(),
}));
jest.mock('../../services/inventoryService.js', () => ({
  getTshirtVariantAvailability: jest.fn(),
}));
jest.mock('../../services/configService.js', () => ({
  getConfigValue: jest.fn(),
}));
jest.mock('../../utils/ecwidAdapter.js', () => ({
  groupOrdersForManifest: jest.fn(),
  transformEcwidOrders: jest.fn(),
}));
jest.mock('../../models/BookingAddon.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/Addon.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/Counter.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/CounterChannelMetric.js', () => ({
  __esModule: true,
  default: { findAll: jest.fn() },
}));
jest.mock('../../models/StaffFreeEntry.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../services/staffFreeCounterMetricsService.js', () => ({ getStaffFreeCounterMetrics: jest.fn() }));
jest.mock('../../services/staffFreeEntryService.js', () => ({ getStaffFreePolicy: jest.fn() }));
jest.mock('../../services/productScopeService.js', () => ({
  getAllowedProductTypeIds: jest.fn(),
}));
jest.mock('../../middleware/authorizationMiddleware.js', () => ({
  hasModuleActionPermission: jest.fn(),
}));
jest.mock('../../finance/middleware/financeAccessMiddleware.js', () => ({
  FINANCE_ALLOWED_ROLES: ['admin', 'manager', 'assistant-manager', 'owner'],
}));
jest.mock('../../finance/services/bookingSummaryExpenseService.js', () => ({
  getBookingSummaryCostInsights: jest.fn(),
}));
jest.mock('../../utils/logger.js', () => ({
  __esModule: true,
  default: { error: jest.fn(), warn: jest.fn(), info: jest.fn() },
}));

import Booking from '../../models/Booking.js';
import Addon from '../../models/Addon.js';
import Counter from '../../models/Counter.js';
import CounterProduct from '../../models/CounterProduct.js';
import Product from '../../models/Product.js';
import Channel from '../../models/Channel.js';
import CounterChannelMetric from '../../models/CounterChannelMetric.js';
import StaffFreeEntry from '../../models/StaffFreeEntry.js';
import { getStaffFreeCounterMetrics } from '../../services/staffFreeCounterMetricsService.js';
import { getStaffFreePolicy } from '../../services/staffFreeEntryService.js';
import { getAllowedProductTypeIds } from '../../services/productScopeService.js';
import { hasModuleActionPermission } from '../../middleware/authorizationMiddleware.js';
import { getBookingSummaryCostInsights } from '../../finance/services/bookingSummaryExpenseService.js';
import logger from '../../utils/logger.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import { listBookings } from '../bookingController.js';

const bookingFindAll = Booking.findAll as jest.Mock;
const addonFindAll = Addon.findAll as jest.Mock;
const counterFindAll = Counter.findAll as jest.Mock;
const allowedProductTypes = getAllowedProductTypeIds as jest.Mock;
const hasPermission = hasModuleActionPermission as jest.Mock;
const getCostInsights = getBookingSummaryCostInsights as jest.Mock;

const makeRequest = (
  query: Record<string, string>,
  roleSlug: string | null = 'owner',
): AuthenticatedRequest => ({
  query,
  authContext: {
    id: 7,
    userTypeId: 2,
    roleSlug,
  },
} as unknown as AuthenticatedRequest);

const makeResponse = (): Response => {
  const res = {
    status: jest.fn(),
    json: jest.fn(),
  } as unknown as Response;
  (res.status as jest.Mock).mockReturnValue(res);
  return res;
};

describe('listBookings costInsights', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    bookingFindAll.mockResolvedValue([]);
    addonFindAll.mockResolvedValue([]);
    counterFindAll.mockResolvedValue([]);
    (CounterProduct.findAll as jest.Mock).mockResolvedValue([]);
    (Product.findAll as jest.Mock).mockResolvedValue([]);
    (Channel.findAll as jest.Mock).mockResolvedValue([]);
    (CounterChannelMetric.findAll as jest.Mock).mockResolvedValue([]);
    (StaffFreeEntry.findAll as jest.Mock).mockResolvedValue([]);
    allowedProductTypes.mockResolvedValue(null);
    hasPermission.mockResolvedValue(true);
    getCostInsights.mockResolvedValue({
      otherExpenses: {
        baseCurrency: 'PLN',
        baseAmountMinor: 12345,
        transactionCount: 3,
        dateBasis: 'finance_transaction_date',
        productTypeScoped: false,
      },
    });
  });

  it('loads the exact selected range only when explicitly requested and authorized', async () => {
    const req = makeRequest({
      pickupFrom: '2026-08-03',
      pickupTo: '2026-08-17',
      includeCostInsights: 'true',
    });
    const res = makeResponse();

    await listBookings(req, res);

    expect(hasPermission).toHaveBeenCalledWith(req, 'finance-transactions', 'view');
    expect(getCostInsights).toHaveBeenCalledWith('2026-08-03', '2026-08-17');
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
      costInsights: expect.objectContaining({
        otherExpenses: expect.objectContaining({ baseAmountMinor: 12345 }),
      }),
    }));
  });

  it.each([
    ['not requested', {}, 'owner'],
    ['outside Finance role boundary', { includeCostInsights: 'true' }, 'guide'],
  ])('returns null without a Finance query when %s', async (_label, extraQuery, roleSlug) => {
    const req = makeRequest({
      pickupFrom: '2026-08-01',
      pickupTo: '2026-08-31',
      ...extraQuery,
    }, roleSlug);
    const res = makeResponse();

    await listBookings(req, res);

    expect(getCostInsights).not.toHaveBeenCalled();
    if (roleSlug === 'guide') {
      expect(hasPermission).not.toHaveBeenCalled();
    }
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ costInsights: null }));
  });

  it('returns null without querying when Finance transaction view permission is absent', async () => {
    hasPermission.mockResolvedValue(false);
    const req = makeRequest({
      pickupFrom: '2026-08-01',
      pickupTo: '2026-08-31',
      includeCostInsights: 'true',
    });
    const res = makeResponse();

    await listBookings(req, res);

    expect(getCostInsights).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ costInsights: null }));
  });

  it('logs an aggregate failure and still returns the bookings response', async () => {
    getCostInsights.mockRejectedValue(new Error('finance unavailable'));
    const req = makeRequest({
      pickupFrom: '2026-08-01',
      pickupTo: '2026-08-31',
      includeCostInsights: 'true',
    });
    const res = makeResponse();

    await listBookings(req, res);

    expect(logger.error).toHaveBeenCalledWith(
      'Failed to load Booking Summary Other Expenses',
      expect.any(Error),
    );
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ costInsights: null }));
  });

  it('preserves ordersOnly response and never enters the cost-insight flow', async () => {
    const req = makeRequest({
      pickupFrom: '2026-08-01',
      pickupTo: '2026-08-31',
      includeCostInsights: 'true',
      ordersOnly: 'true',
    });
    const res = makeResponse();

    await listBookings(req, res);

    expect(hasPermission).not.toHaveBeenCalled();
    expect(getCostInsights).not.toHaveBeenCalled();
    expect(addonFindAll).not.toHaveBeenCalled();
    expect(counterFindAll).not.toHaveBeenCalled();
    expect(res.json).toHaveBeenCalledWith({
      total: 0,
      count: 0,
      products: [],
      orders: [],
    });
  });

  it('includes the old paid cash ledger in the response with drill-down entries', async () => {
    counterFindAll.mockResolvedValue([{ id: 1, date: '2025-03-01', productId: null, metrics: [] }]);
    (CounterProduct.findAll as jest.Mock).mockResolvedValue([{ get: () => ({ counterId: 1, quantity: 3, total: '300.00', counterProductProductId: { name: 'Boys Walk-In - Cash' } }) }]);
    (Channel.findAll as jest.Mock).mockResolvedValue([{ id: 5, name: 'Walk-In' }]);
    const res = makeResponse();
    await listBookings(makeRequest({ pickupFrom: '2025-01-01', pickupTo: '2025-12-31' }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ counterInsights: expect.objectContaining({
      cashGuestsTotal: 3, cashPaymentsTotal: 300,
      cashEntries: [{ counterId: 1, counterDate: '2025-03-01', channelId: 5, channelName: 'Walk-In', amount: 300 }],
    }) }));
  });

  it.each([[1, 'Pub Crawl', true], [2, 'Food Tour', false]])('scopes counter insights to product type %i, retaining null legacy counters only for Pub Crawl', async (productTypeId, name, legacyAllowed) => {
    (Product.findAll as jest.Mock).mockResolvedValue([{ id: 28, name }]);
    const res = makeResponse();
    await listBookings(makeRequest({ pickupFrom: '2025-01-01', pickupTo: '2025-12-31', productTypeIds: String(productTypeId) }), res);
    expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { productTypeId: { [Op.in]: [productTypeId] } } }));
    const options = counterFindAll.mock.calls[0][0];
    expect(options.where.date).toEqual({ [Op.between]: ['2025-01-01', '2025-12-31'] });
    const branches = options.where[Op.and][0][Op.or];
    expect(branches).toContainEqual({ productId: { [Op.in]: [28] } });
    expect(branches.some((branch: { productId?: unknown }) => branch.productId === null)).toBe(legacyAllowed);
    expect(res.status).toHaveBeenCalledWith(200);
  });

  it('does not widen an empty permitted product intersection to all counter products', async () => {
    allowedProductTypes.mockResolvedValue([2]);
    const res = makeResponse();
    await listBookings(makeRequest({ pickupFrom: '2025-01-01', pickupTo: '2025-12-31', productTypeIds: '1' }), res);
    expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: { productTypeId: { [Op.in]: [] } } }));
    expect(counterFindAll.mock.calls[0][0].where[Op.and][0][Op.or]).toEqual([{ productId: { [Op.in]: [] } }]);
  });

  it.each([[19, 3], [20, 0], [21, 0]])('counts eligible Staff Free visits at %i qualifying customers while preserving customer freebies', async (qualifyingCustomers, includedCount) => {
    const policy = { allowance: 2, busyThreshold: 20, minimumPricePercent: 50, productTypeNames: ['Main Product'] };
    const counter = { id: 986, productId: 28, date: '2026-11-07', notes: '-- FREE-SNAPSHOT START --\n{"version":1,"channels":{"5":{"people":{"qty":1,"note":"Complimentary customer"}}}}\n-- FREE-SNAPSHOT END --', metrics: [] };
    counterFindAll.mockResolvedValue([counter]);
    (StaffFreeEntry.findAll as jest.Mock).mockResolvedValue([{ counterId: 986 }, { counterId: 986 }, { counterId: 986 }]);
    (getStaffFreePolicy as jest.Mock).mockResolvedValue(policy);
    (getStaffFreeCounterMetrics as jest.Mock).mockResolvedValue({ qualifyingCustomers, includedCount });
    const res = makeResponse();
    await listBookings(makeRequest({ pickupFrom: '2026-11-07', pickupTo: '2026-11-07' }), res);
    expect(res.status).toHaveBeenCalledWith(200);
    expect(getStaffFreeCounterMetrics).toHaveBeenCalledWith(counter, 3, policy);
    expect(counterFindAll).toHaveBeenCalledWith(expect.objectContaining({ attributes: expect.arrayContaining(['productId']) }));
    expect(StaffFreeEntry.findAll).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ cancelledAt: null, benefit: { [Op.ne]: 'paid' } }) }));
    expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ counterInsights: expect.objectContaining({ freeTicketsTotal: includedCount + 1 }) }));
  });
});
