jest.mock('../../../models/Booking.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/StorefrontOrder.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../../models/Partner.js', () => ({ PartnerBooking: { findAll: jest.fn() } }));
import Booking from '../../../models/Booking';
import StorefrontOrder from '../../../models/StorefrontOrder';
import { PartnerBooking } from '../../../models/Partner';
import { partnerReferralOverrides } from '../partnerAffiliateCommissionService';
import type { AffiliatePartnerLink } from '../partnerAffiliateService';
import { defaultAgreement } from '../partnerPolicy';

const publicId = '12345678-1234-1234-1234-123456789012';
const row = { id: 1, productId: 28, platform: 'omnilodge', platformOrderId: publicId, sourceReceivedAt: '2026-12-16T12:00:00Z', experienceDate: '2026-12-20', partySizeTotal: 1,
  baseAmount: 100, priceNet: 100, currency: 'PLN', status: 'confirmed', affiliateUserId: 3 };
const link: AffiliatePartnerLink = { partnerId: 9, name: 'Partner', userId: 3, effectiveAt: '2026-12-15T12:00:00Z', status: 'active',
  agreement: { ...defaultAgreement, productIds: [28], commissionRule: { type: 'fixed', basis: 'booking', value: 30 } } };
beforeEach(() => {
  jest.clearAllMocks();
  (StorefrontOrder.findAll as jest.Mock).mockResolvedValue([{ id: 10, publicId }]);
  (PartnerBooking.findAll as jest.Mock).mockResolvedValue([]);
  (Booking.findAll as jest.Mock).mockResolvedValue([]);
});
it('does not create another affiliate entitlement for a booking already settled through partner sales', async () => {
  (PartnerBooking.findAll as jest.Mock).mockResolvedValue([{ id: 50, partnerId: 9, orderId: 10 }]);
  const amounts = await partnerReferralOverrides([row], new Map(), () => 3);
  expect(amounts.get(1)).toMatchObject({ amount: 0, eligible: false, settlement: 'partner', partnerId: 9 });
  expect(Booking.findAll).not.toHaveBeenCalled();
});
it('keeps pre-upgrade referrals on their existing affiliate terms', async () => {
  const amounts = await partnerReferralOverrides([{ ...row, sourceReceivedAt: '2026-12-14T12:00:00Z' }], new Map([[3, link]]), () => 3);
  expect(amounts.size).toBe(0);
});
it('uses all order lines for a booking-level fee even if only one line is inside the report range', async () => {
  const peer = (id: number) => {
    const data = { ...row, id, sourceReceivedAt: new Date(row.sourceReceivedAt) };
    return { ...data, get: () => data };
  };
  (Booking.findAll as jest.Mock).mockResolvedValue([peer(1), peer(2)]);
  const amounts = await partnerReferralOverrides([row], new Map([[3, link]]), () => 3);
  expect(amounts.get(1)?.amount).toBe(15);
  expect(amounts.get(2)?.amount).toBe(15);
});
