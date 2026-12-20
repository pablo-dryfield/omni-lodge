import type { RevenueBookingRow } from '../components/bookings/RevenueBookingsTable';
import { buildOriginReport, cloneOriginRules, emptyOriginFilters, formatOriginMoney, originValueKey, selectOriginBookings, type OriginRule } from './bookingOriginReport';
const row = (bookingId: number, patch: Partial<RevenueBookingRow> = {}): RevenueBookingRow => ({ bookingId, reference: String(bookingId), customerName: 'Test', platform: 'omnilodge', productName: 'Pub Crawl', sourceReceivedAtLabel: '', experienceDate: '2026-12-20', guests: 2, status: 'confirmed', paymentStatus: 'paid', revenue: 100, revenueAfterCommission: 70, platformCommission: 30, currency: 'PLN', processingFee: 0, onSeeDetails: jest.fn(), ...patch });
const rules: OriginRule[] = [{ id: 'nomad', name: 'Nomadtable', enabled: true, match: 'any', caseSensitive: false,
  conditions: [{ field: 'utmSource', values: ['Nomadtable'] }, { field: 'discountCode', values: ['NOMADTABLE'] }] }];
it('combines source OR coupon routes without counting overlap or duplicate booking rows twice', () => {
  const first = row(1, { utmSource: 'nomadtable', discountCode: 'NOMADTABLE' });
  const result = buildOriginReport([first, first, row(2, { discountCode: 'nomadtable' }), row(3, { utmSource: 'other' })], ['origin'], rules);
  expect(result.totals.bookings).toBe(3);
  expect(result.groups.find(g => g.origin.label === 'Nomadtable')).toMatchObject({ bookings: 2, guests: 4, revenue: { PLN: 140 }, platformCommissions: { PLN: 60 } });
});
it('keeps revenue commission-adjusted and separates currencies, tips, fees and refunds', () => {
  const result = buildOriginReport([row(1, { discountAmount: 20, tipAmount: 10, refundedAmount: 5, processingFee: 3 }),
    row(2, { currency: 'EUR', revenueAfterCommission: 20, platformCommission: 0, processingFee: null, refundedCurrency: 'PLN', refundedAmount: 7 }),
    row(3, { status: 'cancelled', revenueAfterCommission: 50, refundedAmount: 50 })], []);
  expect(result.totals).toMatchObject({ bookings: 3, guests: 4, cancelled: 1, revenue: { PLN: 70, EUR: 20 }, tips: { PLN: 10 },
    processingFees: { PLN: 3 }, missingProcessingFees: 1, refunded: { PLN: 62 }, discounts: { PLN: 20 } });
  expect(result.groups).toHaveLength(2);
});
it('distinguishes an unknown commission from an explicitly recorded zero', () => {
  const totals = buildOriginReport([row(1, { platformCommission: null }), row(2, { platformCommission: 0 })], []).totals;
  expect(totals.missingPlatformCommissions).toBe(1); expect(totals.platformCommissions.PLN).toBe(0);
  expect(formatOriginMoney({}, 'PLN', 1)).toBe('Not recorded');
  expect(formatOriginMoney({ PLN: 0 }, 'PLN', 1)).toBe('0.00 PLN');
});
it('keeps drilldown rules fixed even after the administrator edits a combined origin', () => {
  const snapshot = cloneOriginRules(rules), edited = cloneOriginRules(rules); edited[0].conditions[0].values = ['different'];
  const selection = { filters: emptyOriginFilters(), origin: { id: 'rule:nomad', label: 'Nomadtable', rules: snapshot } };
  expect(selectOriginBookings([row(1, { utmSource: 'nomadtable' }), row(2, { utmSource: 'different' })], selection).map(r => r.bookingId)).toEqual([1]);
  expect(edited[0].conditions[0].values).toEqual(['different']);
});
it('applies AND/OR filters and keeps a literal missing label separate from missing data', () => {
  const filters = { ...emptyOriginFilters(), match: 'any' as const, values: { utmSource: [originValueKey('Nomadtable')], discountCode: [originValueKey('NOMADTABLE')] } };
  const rows = [row(1, { utmSource: 'Nomadtable' }), row(2, { discountCode: 'NOMADTABLE' }), row(3)];
  expect(selectOriginBookings(rows, { filters })).toHaveLength(2);
  expect(selectOriginBookings(rows, { filters: { ...filters, match: 'all' } })).toHaveLength(0);
  expect(originValueKey(null)).not.toBe(originValueKey('Not recorded'));
});
