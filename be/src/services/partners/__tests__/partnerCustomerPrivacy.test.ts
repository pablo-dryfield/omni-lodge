import { partnerAmendmentItems, partnerCustomerView, partnerEventData, partnerRevenueView } from '../partnerCustomerPrivacy';

const booking = { id: 7, reference: 'ORDER-7', total: 240, customer: { firstName: 'Private', email: 'private@example.test', phone: '+48123456789' },
  guestName: 'Private Guest', items: [{ productId: 28, options: { fullName: 'Private Guest', email: 'private@example.test', phone: '+48123456789', instructions: 'Private note', participants: { men: 1, women: 1 } } }],
  amendments: [{ id: 2, status: 'failed', failureReason: 'Email private@example.test could not be contacted' }], notifications: [{ to: 'private@example.test' }], reconciliationError: 'Phone +48123456789 needs review' };

it('removes nested customer identity, notes and provider errors from external responses', () => {
  const result = partnerCustomerView(booking);
  expect(result).toMatchObject({ id: 7, reference: 'ORDER-7', total: 240, items: [{ productId: 28, options: { participants: { men: 1, women: 1 } } }] });
  expect(JSON.stringify(result)).not.toMatch(/Private|private@example|48123456789|instructions|notifications|guestName|customer/);
  expect(result.reconciliationError).toBe('Operations review required.');
  expect(booking.customer.email).toBe('private@example.test');
});
it('keeps the existing internal administrator response', () => {
  expect(partnerCustomerView(booking, true)).toBe(booking);
});
it('projects external events without arbitrary selection or reason text', () => {
  expect(partnerEventData({ bookingId: 7, amount: 120, status: 'confirmed', customer: booking.customer, items: booking.items, reason: 'Private Guest', unknownField: 'private@example.test' }))
    .toEqual({ bookingId: 7, amount: 120, status: 'confirmed' });
});
it('preserves stored private options when an external partner amends redacted lines', () => {
  const input = [{ productId: 28, quantity: 3, options: { fullName: 'Attempted replacement', participants: { men: 1, women: 2 } } }];
  const result = partnerAmendmentItems(input, booking.items, false);
  expect(result).toEqual([{ productId: 28, quantity: 3, options: { ...booking.items[0].options, participants: { men: 1, women: 2 } } }]);
  expect(partnerAmendmentItems(input, booking.items, true)).toBe(input);
  expect(partnerAmendmentItems([{ productId: 99, options: {} }], booking.items, false)).toEqual([{ productId: 99, options: {} }]);
});

it('removes historical customer value and revenue without removing partner earnings or add-on selections', () => {
  const input = { total: 240, currentTotal: 220, customerTotal: 240, value: 220, revenue: 220, commission: 25, outstanding: 25, payouts: 50,
    commissionCalculation: { total: 240, groups: [{ base: 240 }] }, items: [{ addons: [{ value: 'M' }] }] };
  expect(partnerRevenueView(input)).toEqual({ commission: 25, outstanding: 25, payouts: 50, items: [{ addons: [{ value: 'M' }] }] });
  expect(partnerRevenueView(input, true)).toBe(input);
});
