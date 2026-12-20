jest.mock('../../services/bookingCounterReconciliationService.js', () => ({ counterReviewWindow: jest.fn(() => ({ cutoffTime: '22:20', timeZone: 'Europe/Warsaw', latestExperienceDate: '2026-12-19', includesToday: false })), reconciliationReport: jest.fn(), reconcileCounter: jest.fn(), reconcileCounters: jest.fn(), validateReconciliationRange: jest.fn() }));
jest.mock('../../services/productScopeService.js', () => ({ getAllowedProductTypeIds: jest.fn() }));
jest.mock('../../middleware/authorizationMiddleware.js', () => ({ hasModuleActionPermission: jest.fn() }));
jest.mock('../../services/configService.js', () => ({ getConfigValue: jest.fn(), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { error: jest.fn() } }));
import { getBookingCounterReconciliation, applyBookingCounterReconciliation, applyBulkBookingCounterReconciliation } from '../bookingCounterReconciliationController.js';
import { reconciliationReport, reconcileCounter, reconcileCounters, validateReconciliationRange } from '../../services/bookingCounterReconciliationService.js';
import { getConfigValue } from '../../services/configService.js';
import { getAllowedProductTypeIds } from '../../services/productScopeService.js';
import { hasModuleActionPermission } from '../../middleware/authorizationMiddleware.js';

const response = () => { const r = { status: jest.fn(), json: jest.fn() }; r.status.mockReturnValue(r); return r; };
beforeEach(() => {
  jest.clearAllMocks();
  (getAllowedProductTypeIds as jest.Mock).mockResolvedValue([3]);
  (validateReconciliationRange as jest.Mock).mockReturnValue({ start: '2026-11-01', end: '2026-11-30' });
  (reconciliationReport as jest.Mock).mockResolvedValue({ rows: [], totals: {} });
  (hasModuleActionPermission as jest.Mock).mockResolvedValue(true);
});
it('intersects requested products with the authenticated product scope rather than trusting URL values', async () => {
  const res = response();
  await getBookingCounterReconciliation({ query: { productTypeIds: '1,3' }, authContext: { id: 8, roleSlug: 'owner' } } as never, res as never);
  expect(reconciliationReport).toHaveBeenCalledWith('2026-11-01', '2026-11-30', [3], false, undefined);
});
it('passes the server-side review window for the actionable report without changing product permissions', async () => {
  const res = response();
  await getBookingCounterReconciliation({ query: { productTypeIds: '1,3', actionableOnly: 'true' }, authContext: { id: 8, roleSlug: 'owner' } } as never, res as never);
  expect(reconciliationReport).toHaveBeenCalledWith('2026-11-01', '2026-11-30', [3], false, expect.objectContaining({ latestExperienceDate: '2026-12-19', includesToday: false }));
});
it('does not advertise write access for ordinary users with a viewable report', async () => {
  const res = response();
  await getBookingCounterReconciliation({ query: {}, authContext: { id: 8, roleSlug: 'guide' } } as never, res as never);
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ canReconcile: false }));
});
it.each(['1 OR 1=1', ['1', '3'], '3.2', '-1', '9007199254740992'])('rejects invalid product selections %p', async productTypeIds => {
  const res = response();
  await getBookingCounterReconciliation({ query: { productTypeIds }, authContext: { id: 8 } } as never, res as never);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(reconciliationReport).not.toHaveBeenCalled();
});
it('requires a valid preview fingerprint and a recorded reason before invoking a mutation', async () => {
  const res = response();
  await applyBookingCounterReconciliation({ params: { counterId: '1030' }, body: { fingerprint: 'a'.repeat(64), reason: ' ' }, authContext: { id: 8 } } as never, res as never);
  expect(res.status).toHaveBeenCalledWith(400);
  expect(reconcileCounter).not.toHaveBeenCalled();
});
it('passes the authenticated actor and scope into manual reconciliation', async () => {
  const res = response();
  await applyBookingCounterReconciliation({ params: { counterId: '1030' }, body: { fingerprint: 'a'.repeat(64), reason: 'Confirmed refund' }, authContext: { id: 8 } } as never, res as never);
  expect(reconcileCounter).toHaveBeenCalledWith(1030, 'a'.repeat(64), 'Confirmed refund', 8, [3]);
});
it('uses the live batch limit and authenticated scope and actor rather than client-supplied values', async () => {
  (getConfigValue as jest.Mock).mockReturnValue(25);
  const res = response(), items = [{ counterId: 1030, fingerprint: 'a'.repeat(64) }];
  await applyBulkBookingCounterReconciliation({ body: { items, reason: 'Reviewed source', actorId: 99, allowed: null }, authContext: { id: 8 } } as never, res as never);
  expect(reconcileCounters).toHaveBeenCalledWith(items, 'Reviewed source', 8, [3], 25);
});
