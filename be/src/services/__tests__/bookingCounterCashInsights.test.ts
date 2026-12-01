import { buildBookingCounterCashInsights, type CashCounter } from '../bookingCounterCashInsights.js';

const channels = [{ id: 5, name: 'Walk-In' }, { id: 8, name: 'Hostel Atlantis' }];
const metric = (qty: number, channelId = 5) => ({ channelId, qty, channel: { name: channels.find(c => c.id === channelId)?.name } });
const build = (counters: CashCounter[], legacyTickets: Parameters<typeof buildBookingCounterCashInsights>[0]['legacyTickets'] = [], fallbackGuests = new Map<string, number>()) => buildBookingCounterCashInsights({ counters, legacyTickets, channels, fallbackGuests });
const note = (tickets: unknown[]) => `-- CASH-SNAPSHOT START --\n${JSON.stringify({ version: 3, channels: { 5: { tickets } } })}\n-- CASH-SNAPSHOT END --`;
const row = (people: number, cash: number) => ({ currency: 'PLN', people, cash });

it('restores positive old cash tickets, without turning noncash guests or add-ons into people', () => {
  const result = build([{ id: 1, date: '2025-03-01' }], [
    { counterId: 1, productName: 'Boys Walk-In - Cash', quantity: 3, total: '300' },
    { counterId: 1, productName: 'Girls Hostel Atlantis - Cash', quantity: 2, total: 160 },
    { counterId: 1, productName: 'Walk-In Free', quantity: 7, total: 0 },
    { counterId: 1, productName: 'Walk-In Card', quantity: 4, total: 400 },
    { counterId: 1, productName: 'Cocktails Walk-In - Cash', quantity: 2, total: 60 },
  ]);
  expect(result).toMatchObject({ cashGuestsTotal: 5, cashPaymentsTotal: 520 });
  expect(result.cashByChannel).toEqual([{ channelId: 5, channelName: 'Walk-In', amount: 360 }, { channelId: 8, channelName: 'Hostel Atlantis', amount: 160 }]);
  expect(result.walkInTicketBreakdown.find(r => r.ticketType.includes('Cocktails'))?.guests).toBe(0);
});

it('does not count the same legacy cash again through migrated metrics or after cutover', () => {
  const tickets = [1, 2].map(counterId => ({ counterId, productName: 'Walk-In - Cash', quantity: 3, total: 300 }));
  const result = build([{ id: 1, date: '2025-09-30', metrics: [metric(300)] }, { id: 2, date: '2025-10-01', metrics: [metric(200)] }], tickets, new Map([['1|5', 9], ['2|5', 2]]));
  expect(result).toMatchObject({ cashGuestsTotal: 5, cashPaymentsTotal: 500 });
  expect(result.cashEntries).toHaveLength(2);
});

it('uses received cash ticket guests rather than all channel attendance and counts duplicate metric guests once', () => {
  const result = build([{ id: 1, date: '2026-11-01', metrics: [metric(100), metric(100)], notes: note([
    { name: 'Normal', currencies: [row(2, 200)] },
    { name: 'Card', paymentMethodName: 'Card', paymentStatus: 'received', currencies: [row(4, 400)] },
    { name: 'Awaiting', paymentMethodName: 'Bank transfer', paymentStatus: 'awaiting', currencies: [row(3, 300)] },
    { name: 'Free', currencies: [row(5, 0)] },
    { name: 'Online booking cash receipt', key: 'booking-cash:123', currencies: [row(2, 200)] },
  ]) }], [], new Map([['1|5', 16]]));
  expect(result).toMatchObject({ cashGuestsTotal: 2, cashPaymentsTotal: 200 });
  expect(result.walkInTicketBreakdown).toEqual([{ ticketType: 'Normal', currency: 'PLN', guests: 2, amount: 200 }]);
});

it('prefers explicit structured tickets to an old ledger representation', () => {
  const result = build([{ id: 1, date: '2025-09-01', metrics: [metric(100)], notes: note([{ name: 'Updated', currencies: [row(1, 100)] }]) }], [{ counterId: 1, productName: 'Walk-In Cash', quantity: 2, total: 200 }]);
  expect(result).toMatchObject({ cashGuestsTotal: 1, cashPaymentsTotal: 100 });
  expect(result.walkInTicketBreakdown).toHaveLength(1);
});

it('does not use attendance as cash guests when the structured entries are all noncash', () => {
  const result = build([{ id: 1, date: '2026-11-01', metrics: [metric(100)], notes: note([{ name: 'Card', paymentMethodName: 'Card', currencies: [row(7, 700)] }]) }], [], new Map([['1|5', 7]]));
  expect(result.cashGuestsTotal).toBe(0);
});

it('falls back safely for old metric-only and malformed-snapshot counters', () => {
  const result = build([{ id: 1, date: '2026-01-01', metrics: [metric(100)], notes: '-- CASH-SNAPSHOT START -- {broken -- CASH-SNAPSHOT END --' }], [], new Map([['1|5', 1]]));
  expect(result).toMatchObject({ cashPaymentsTotal: 100, cashGuestsTotal: 1, walkInTicketBreakdown: [] });
});

it('ignores malformed legacy snapshot rows without preventing the whole report from loading', () => {
  const result = build([{ id: 1, date: '2026-11-01', metrics: [metric(100)], notes: note([
    null, 'invalid', { name: 'Invalid method', paymentMethodName: 7, currencies: [row(3, 300)] },
    { key: 12, name: 99, currencies: [null, row(1, 100)] },
  ]) }]);
  expect(result).toMatchObject({ cashPaymentsTotal: 100, cashGuestsTotal: 1, walkInTicketBreakdown: [{ ticketType: '99', guests: 1 }] });
});
