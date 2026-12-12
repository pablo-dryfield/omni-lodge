import type { UnifiedOrder } from '../store/bookingPlatformsTypes';
import { bookingScanWarning, lookupBookingTicket, parseBookingTicketCode } from './bookingTicketLookup';

const order = (bookingId: number, platform: string, reference: string, quantity = 1): UnifiedOrder => ({
  id: String(bookingId), platformBookingId: reference, platform, rawData: { bookingId },
  productId: '28', productName: 'Pub Crawl', date: '2026-11-30', timeslot: '21:00',
  quantity, menCount: 0, womenCount: 0, customerName: 'Test guest', status: 'confirmed',
});
const opaqueToken = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ123456-ABCDE';

it('adds BR- to a bare Viator barcode when selecting the matching booking', () => {
  const bookings = [order(42, 'viator', 'BR-1234567890', 4)];
  const before = JSON.stringify(bookings);
  expect(lookupBookingTicket(bookings, '1234567890')).toEqual({
    kind: 'found', bookingId: 42, searchValue: 'BR-1234567890',
  });
  expect(JSON.stringify(bookings)).toBe(before); // Looking up a group never checks anyone in.
});

it('accepts an explicit Viator reference and legacy unprefixed stored references', () => {
  expect(lookupBookingTicket([order(42, 'Viator', '1234567890')], ' br-1234567890 '))
    .toEqual({ kind: 'found', bookingId: 42, searchValue: 'BR-1234567890' });
});

it('preserves leading zeros in a Viator reference until it is matched', () => {
  expect(lookupBookingTicket([order(42, 'viator', 'BR-0012345678')], '0012345678'))
    .toEqual({ kind: 'found', bookingId: 42, searchValue: 'BR-0012345678' });
});

it('keeps the Viator prefix in search when a ten-digit ticket has no booking in the current counter', () => {
  expect(lookupBookingTicket([], '1234567890'))
    .toEqual({ kind: 'not_found', searchValue: 'BR-1234567890' });
  expect(lookupBookingTicket([], '0012345678'))
    .toEqual({ kind: 'not_found', searchValue: 'BR-0012345678' });
  expect(lookupBookingTicket([], '41001'))
    .toEqual({ kind: 'not_found', searchValue: '41001' });
});

it('retains a matching internal ID even when it has ten digits', () => {
  expect(lookupBookingTicket([order(1234567890, 'omnilodge', 'store-order-1')], '1234567890'))
    .toEqual({ kind: 'found', bookingId: 1234567890, searchValue: '1234567890' });
});

it('keeps OmniLodge numeric barcode lookup and canonicalizes its leading zeros', () => {
  expect(lookupBookingTicket([order(42, 'omnilodge', 'store-order-1')], '00042'))
    .toEqual({ kind: 'found', bookingId: 42, searchValue: '42' });
});

it('does not guess when a numeric code matches both an internal ID and a different Viator booking', () => {
  const bookings = [order(42, 'viator', 'BR-1234567890'), order(1234567890, 'omnilodge', 'store-order-1')];
  expect(lookupBookingTicket(bookings, '1234567890')).toEqual({ kind: 'ambiguous', searchValue: '1234567890' });
  expect(lookupBookingTicket(bookings, 'BR-1234567890'))
    .toEqual({ kind: 'found', bookingId: 42, searchValue: 'BR-1234567890' });
});

it('rejects duplicate platform references but tolerates duplicate lines of the same internal booking', () => {
  const booking = order(42, 'viator', 'BR-1234567890');
  expect(lookupBookingTicket([booking, { ...booking }], '1234567890').kind).toBe('found');
  expect(lookupBookingTicket([booking, order(43, 'viator', 'BR-1234567890')], '1234567890').kind).toBe('ambiguous');
});

it('matches a GetYourGuide booking reference exactly without matching another platform or a substring', () => {
  const bookings = [order(42, 'getyourguide', 'GYGA1234BCDE'), order(43, 'viator', 'GYGA1234BCDE')];
  expect(lookupBookingTicket(bookings, 'gyga1234bcde'))
    .toEqual({ kind: 'found', bookingId: 42, searchValue: 'GYGA1234BCDE' });
  expect(lookupBookingTicket(bookings, 'GYGA1234BCD').kind).toBe('not_found');
  expect(lookupBookingTicket([bookings[1]], 'GYGA1234BCDE').kind).toBe('not_found');
});

it('reports a standard GetYourGuide token as unmapped rather than inventing a booking reference', () => {
  expect(parseBookingTicketCode(opaqueToken)?.kind).toBe('getyourguide_ticket');
  expect(parseBookingTicketCode(opaqueToken.toLowerCase())?.code).toBe(opaqueToken.toLowerCase());
  expect(lookupBookingTicket([order(42, 'getyourguide', 'GYGA1234BCDE')], opaqueToken))
    .toEqual({ kind: 'unmapped_ticket', searchValue: opaqueToken });
  expect(bookingScanWarning('unmapped_ticket')).toEqual(expect.objectContaining({
    title: 'GetYourGuide booking reference needed',
    help: expect.stringContaining('GYG booking reference printed'),
  }));
});

it.each(['https://example.com/42', '<script>42</script>', '0', '-1', '1.5', '9007199254740992'])
('does not accept unrelated payload %s', code => {
  expect(parseBookingTicketCode(code)).toBeNull();
});

it('uses only the supplied counter scope and does not query or mutate external platforms', () => {
  expect(lookupBookingTicket([], 'BR-1234567890')).toEqual({ kind: 'not_found', searchValue: 'BR-1234567890' });
  expect(lookupBookingTicket([order(42, 'airbnb', '1234567890')], '1234567890')).toMatchObject({kind:'found',bookingId:42});
});

it('matches configured platform-reference QRs without loose substring or name matching',()=>{
 const b=[order(42,'airbnb','HM-A1B2C3'),order(43,'civitatis','CRT/ABC_123')];
 expect(lookupBookingTicket(b,'hm-a1b2c3')).toMatchObject({kind:'found',bookingId:42});
 expect(lookupBookingTicket(b,'CRT/ABC_123')).toMatchObject({kind:'found',bookingId:43});
 expect(lookupBookingTicket(b,'ABC_123').kind).toBe('not_found');
 expect(lookupBookingTicket([...b,order(44,'airbnb','HM-A1B2C3')],'HM-A1B2C3').kind).toBe('ambiguous');
});
