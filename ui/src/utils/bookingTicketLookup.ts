import type { UnifiedOrder } from '../store/bookingPlatformsTypes';

export type BookingTicketKind = 'numeric' | 'viator' | 'getyourguide' | 'getyourguide_ticket' | 'reference';
export type BookingTicketCode = { kind: BookingTicketKind; code: string };
export type BookingScanKind = 'found' | 'checked_in' | 'not_found' | 'ambiguous' | 'unmapped_ticket';

/** Accept known ticket shapes only. QR URLs are never opened or followed. */
export function parseBookingTicketCode(value: string): BookingTicketCode | null {
  const code = value.trim().toUpperCase();
  if (/^\d+$/.test(code)) {
    const id = Number(code);
    return Number.isSafeInteger(id) && id > 0 ? { kind: 'numeric', code } : null;
  }
  if (/^BR-\d{1,20}$/.test(code)) return { kind: 'viator', code };
  if (/^GYG[A-Z0-9]{8,20}$/.test(code)) return { kind: 'getyourguide', code };
  // GetYourGuide's standard QR contains an opaque token, NOT the printed GYG
  // booking reference. Recognize it to explain the missing lookup accurately.
  if (/^[A-Z0-9]{32}-[A-Z0-9]{5}$/.test(code)) return { kind: 'getyourguide_ticket', code: value.trim() };
  if (/^[A-Z0-9][A-Z0-9._/-]{1,191}$/.test(code) && /[A-Z]/.test(code) && !/^HTTPS?:/i.test(code)) return {kind:'reference',code};
  return null;
}

type LookupResult =
  | { kind: 'found'; bookingId: number; searchValue: string }
  | { kind: 'not_found' | 'ambiguous' | 'unmapped_ticket'; searchValue: string };

export function lookupBookingTicket(orders: readonly UnifiedOrder[], value: string): LookupResult {
  const ticket = parseBookingTicketCode(value);
  if (!ticket) return { kind: 'not_found', searchValue: value.trim() };
  if (ticket.kind === 'getyourguide_ticket') return { kind: 'unmapped_ticket', searchValue: ticket.code };
  // Viator's supplied ticket encodes a bare ten-digit reference. Keep its BR-
  // form visible even when the booking is outside this counter. An exact
  // internal-ID match below still retains the canonical OmniLodge ID.
  const unmatchedSearchValue = ticket.kind === 'numeric' && /^\d{10}$/.test(ticket.code)
    ? `BR-${ticket.code}` : ticket.code;
  const matches = new Map<number, string>();
  for (const order of orders) {
    const rawBookingId = order.rawData?.bookingId;
    if ((typeof rawBookingId !== 'number' && typeof rawBookingId !== 'string')
      || (typeof rawBookingId === 'string' && !/^\d+$/.test(rawBookingId.trim()))) continue;
    const bookingId = Number(rawBookingId);
    if (!Number.isSafeInteger(bookingId) || bookingId <= 0) continue;
    const reference = String(order.platformBookingId ?? '').trim().toUpperCase();
    const platform = String(order.platform).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (ticket.kind === 'numeric' && bookingId === Number(ticket.code)) matches.set(bookingId, String(bookingId));
    if (platform === 'viator' && (ticket.kind === 'numeric' || ticket.kind === 'viator')) {
      const viatorReference = ticket.kind === 'numeric' ? `BR-${ticket.code}` : ticket.code;
      if (reference === viatorReference || `BR-${reference}` === viatorReference) matches.set(bookingId, viatorReference);
    }
    if ((ticket.kind === 'reference' || ticket.kind === 'numeric') && reference === ticket.code) matches.set(bookingId, reference);
    if (platform === 'getyourguide' && ticket.kind === 'getyourguide' && reference === ticket.code) {
      matches.set(bookingId, reference);
    }
  }
  if (matches.size > 1) return { kind: 'ambiguous', searchValue: ticket.code };
  const match = matches.entries().next().value;
  return match
    ? { kind: 'found', bookingId: match[0], searchValue: match[1] }
    : { kind: 'not_found', searchValue: unmatchedSearchValue };
}

export const bookingScanWarning = (kind: Exclude<BookingScanKind, 'found'>) => {
  if (kind === 'checked_in') return {
    title: 'Already checked in',
    message: 'This booking has already been checked in. Verify it with the team before admitting anyone again.',
    help: 'You can manually open Checked In to review the booking and confirm who has already entered.',
  };
  if (kind === 'ambiguous') return {
    title: 'Multiple bookings matched',
    message: 'This code matches more than one booking. No booking has been selected.',
    help: 'Clear the search and verify the platform booking reference or customer details manually.',
  };
  if (kind === 'unmapped_ticket') return {
    title: 'GetYourGuide booking reference needed',
    message: 'This QR contains a separate ticket token. A matching printed booking reference could not be read reliably.',
    help: 'Clear the search and enter the GYG booking reference printed on the ticket, or try scanning it closer.',
  };
  return {
    title: 'No booking found',
    message: 'This booking could not be found in the current counter. Verify the ticket before admitting the customer.',
    help: 'Check the booking reference, experience date, departure time, product, and selected channels.',
  };
};
