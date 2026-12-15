import { calculateReferralCommissions, partnerAgreementAt, type ReferralCommissionLine } from '../partnerAffiliatePolicy';
import { defaultAgreement } from '../partnerPolicy';
import type { AffiliatePartnerLink } from '../partnerAffiliateService';

const line = (id: number, patch: Partial<ReferralCommissionLine> = {}): ReferralCommissionLine => ({
  id, productId: 28, platform: 'omnilodge', platformOrderId: 'order', sourceReceivedAt: '2026-12-16T12:00:00Z', experienceDate: '2026-12-20',
  experienceStartAt: '2026-12-20T20:00:00Z', partySizeTotal: 1, baseAmount: 100, priceNet: 100, currency: 'PLN', status: 'confirmed', ...patch,
});
const agreement = { ...defaultAgreement, productIds: [28, 48], commissionRule: { type: 'fixed' as const, basis: 'booking' as const, value: 30 } };

it('allocates one fixed booking commission across multiple experience rows, with exact rounding', () => {
  const amounts = calculateReferralCommissions(agreement, [line(1), line(2), line(3)]);
  expect([...amounts.values()]).toEqual([10, 10, 10]);
  const rounded = calculateReferralCommissions({ ...agreement, commissionRule: { type: 'fixed', basis: 'booking', value: 10 } }, [line(1), line(2), line(3)]);
  expect([...rounded.values()]).toEqual([3.34, 3.33, 3.33]);
});
it('counts a repeated departure once and different start times separately', () => {
  const config = { ...agreement, commissionRule: { type: 'fixed' as const, basis: 'experience' as const, value: 20 } };
  expect([...calculateReferralCommissions(config, [line(1), line(2), line(3, { experienceStartAt: '2026-12-20T22:00:00Z' })]).values()]).toEqual([10, 10, 20]);
});
it('combines product-specific percentages with the default fixed guest rate', () => {
  const config = { ...agreement, commissionRule: { type: 'fixed' as const, basis: 'person' as const, value: 25 },
    productCommissions: [{ productId: 48, rule: { type: 'percentage' as const, basis: 'booking' as const, value: 20 } }] };
  expect([...calculateReferralCommissions(config, [line(1, { partySizeTotal: 2, baseAmount: 200, priceNet: 200 }), line(2, { productId: 48, priceNet: 300, baseAmount: 300 })]).values()]).toEqual([50, 60]);
});
it('reduces percentages on the refunded lines and retains fixed commission after an amount-only refund', () => {
  const rows = [line(1, { baseAmount: 0, refundedAmount: 100 }), line(2)];
  expect([...calculateReferralCommissions({ ...agreement, commissionRule: { type: 'percentage', basis: 'booking', value: 10 } }, rows).values()]).toEqual([0, 10]);
  expect([...calculateReferralCommissions(agreement, rows).values()]).toEqual([15, 15]);
});
it('removes commission for cancelled guests and rejects unapproved products or currency conversion guesses', () => {
  expect([...calculateReferralCommissions(agreement, [line(1, { status: 'cancelled' }), line(2)]).values()]).toEqual([0, 30]);
  expect(() => calculateReferralCommissions(agreement, [line(1, { productId: 99 })])).toThrow(/approved/);
  expect(() => calculateReferralCommissions(agreement, [line(1, { currency: 'EUR' })])).toThrow(/PLN/);
});
it('uses the agreement at booking receipt time, including suspension and later reactivation', () => {
  const link: AffiliatePartnerLink = { partnerId: 2, name: 'Partner', userId: 3, effectiveAt: '2026-12-15T12:00:00Z', status: 'active', agreement,
    history: [{ effectiveAt: '2026-12-15T12:00:00Z', agreement, status: 'active' },
      { effectiveAt: '2026-12-17T12:00:00Z', agreement: { ...agreement, commissionPercent: 20 }, status: 'suspended' },
      { effectiveAt: '2026-12-18T12:00:00Z', agreement, status: 'active' }] };
  expect(partnerAgreementAt(link, '2026-12-16T12:00:00Z')).toBe(link.history![0]);
  expect(partnerAgreementAt(link, '2026-12-17T12:00:00Z').status).toBe('suspended');
  expect(partnerAgreementAt(link, '2026-12-19T12:00:00Z').status).toBe('active');
});
