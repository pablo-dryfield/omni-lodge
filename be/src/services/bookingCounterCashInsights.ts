import { isReceivedWalkInCash, type WalkInPaymentMetadata } from './walkInPaymentUtils.js';
import { LEGACY_COUNTER_CUTOFF, isLegacyCashProduct, legacyChannelSlug, resolveLegacyChannelSlug } from './legacyCounterTickets.js';

type TicketRow = { ticketType: string; currency: string; guests: number; amount: number };
type CashMetric = { channelId?: number | null; qty: unknown; channel?: { name?: string } | null };
export type CashCounter = { id: number; date: string; notes?: string | null; metrics?: CashMetric[] };
export type LegacyCashTicket = { counterId: number; quantity: unknown; total: unknown; productName: string };
type SnapshotTicket = WalkInPaymentMetadata & { key?: string; name?: string; currencies?: Array<{ currency?: string; people?: unknown; cash?: unknown }> };
type SnapshotChannel = { tickets?: SnapshotTicket[] };

const numeric = (value: unknown): number => Number.isFinite(Number(value)) ? Number(value) : 0;
const money = (value: unknown): number => Math.round(numeric(value) * 100) / 100;
const quantity = (value: unknown): number => Math.max(0, Math.round(numeric(value)));
const currency = (value: unknown): string => /^[A-Z]{3}$/.test(String(value ?? '').toUpperCase()) ? String(value).toUpperCase() : 'PLN';
const snapshotChannels = (notes?: string | null): Record<string, SnapshotChannel> => {
  const start = '-- CASH-SNAPSHOT START --';
  const end = '-- CASH-SNAPSHOT END --';
  const first = notes?.indexOf(start) ?? -1;
  const last = first >= 0 ? notes!.indexOf(end, first + start.length) : -1;
  if (last < 0) return {};
  try {
    const parsed = JSON.parse(notes!.slice(first + start.length, last));
    return parsed?.channels && typeof parsed.channels === 'object' && !Array.isArray(parsed.channels) ? parsed.channels : {};
  } catch { return {}; }
};

/** Read both ledger generations. Cash receipts and additional Walk-In guests are deliberately distinct. */
export function buildBookingCounterCashInsights(params: {
  counters: CashCounter[];
  legacyTickets: LegacyCashTicket[];
  channels: Array<{ id: number; name: string }>;
  fallbackGuests: Map<string, number>;
}) {
  const channelMap = new Map(params.channels.map(row => [legacyChannelSlug(row.name), row]));
  const legacyByCounter = new Map<number, LegacyCashTicket[]>();
  params.legacyTickets.forEach(row => {
    if (!isLegacyCashProduct(row.productName) || money(row.total) <= 0) return;
    const bucket = legacyByCounter.get(row.counterId) ?? [];
    bucket.push(row);
    legacyByCounter.set(row.counterId, bucket);
  });
  const cashEntries: Array<{ counterId: number; counterDate: string; channelId: number | null; channelName: string; amount: number }> = [];
  const cashByChannel = new Map<string, { channelId: number | null; channelName: string; amount: number }>();
  const breakdown = new Map<string, TicketRow>();
  let cashGuestsTotal = 0;
  const addTicket = (row: TicketRow) => {
    const key = `${row.ticketType.toLowerCase()}|${row.currency}`;
    const previous = breakdown.get(key) ?? { ...row, guests: 0, amount: 0 };
    previous.guests += row.guests;
    previous.amount = money(previous.amount + row.amount);
    breakdown.set(key, previous);
  };
  const addReceipt = (counter: CashCounter, channelId: number | null, channelName: string, amount: number) => {
    if (amount <= 0) return;
    cashEntries.push({ counterId: counter.id, counterDate: counter.date, channelId, channelName, amount });
    const key = `${channelId ?? 'unknown'}|${channelName}`;
    const previous = cashByChannel.get(key) ?? { channelId, channelName, amount: 0 };
    previous.amount = money(previous.amount + amount);
    cashByChannel.set(key, previous);
  };

  for (const counter of params.counters) {
    const snapshots = snapshotChannels(counter.notes);
    const explicitChannels = new Set<string>();
    const snapshotGuests = new Map<string, number>();
    for (const [channelId, entry] of Object.entries(snapshots)) {
      if (!Array.isArray(entry?.tickets) || entry.tickets.length === 0) continue;
      explicitChannels.add(channelId);
      let guests = 0;
      for (const ticket of entry.tickets) {
        if (!ticket || typeof ticket !== 'object') continue;
        // These are receipts for online bookings already included in the booking guest total.
        if ((typeof ticket.key === 'string' && ticket.key.startsWith('booking-cash:'))
          || (ticket.paymentMethodName !== undefined && typeof ticket.paymentMethodName !== 'string')
          || !isReceivedWalkInCash(ticket)) continue;
        for (const row of Array.isArray(ticket.currencies) ? ticket.currencies : []) {
          if (!row || typeof row !== 'object') continue;
          if (money(row.cash) <= 0) continue;
          const count = quantity(row.people);
          guests += count;
          addTicket({ ticketType: String(ticket.name ?? '').trim() || 'Walk-in', currency: currency(row.currency), guests: count, amount: money(row.cash) });
        }
      }
      snapshotGuests.set(channelId, guests);
    }

    // The old product rows are ticket categories, not the current experience product IDs.
    // Prefer them before cutover, unless that channel has explicit structured tickets.
    const legacyChannels = new Map<string, { id: number | null; name: string; amount: number; guests: number }>();
    if (counter.date < LEGACY_COUNTER_CUTOFF) {
      for (const row of legacyByCounter.get(counter.id) ?? []) {
        const channel = channelMap.get(resolveLegacyChannelSlug(row.productName)) ?? channelMap.get(legacyChannelSlug('Walk-In'));
        const id = channel?.id ?? null;
        if (explicitChannels.has(String(id))) continue;
        const key = String(id ?? 'unknown');
        const previous = legacyChannels.get(key) ?? { id, name: channel?.name ?? 'Walk-In', amount: 0, guests: 0 };
        previous.amount = money(previous.amount + money(row.total));
        // Add-ons carry money but do not create additional guests.
        const guests = /cocktail|t-shirt|tshirt|polaroid|photo/i.test(row.productName) ? 0 : quantity(row.quantity);
        previous.guests += guests;
        legacyChannels.set(key, previous);
        addTicket({ ticketType: row.productName, currency: 'PLN', guests, amount: money(row.total) });
      }
    }
    for (const entry of legacyChannels.values()) {
      addReceipt(counter, entry.id, entry.name, entry.amount);
      cashGuestsTotal += entry.guests;
    }

    // Aggregate duplicate metric rows before counting a channel's guests once.
    const receipts = new Map<string, { id: number | null; name: string; amount: number }>();
    for (const metric of counter.metrics ?? []) {
      const id = metric.channelId == null ? null : Number(metric.channelId);
      const key = String(id ?? 'unknown');
      if (legacyChannels.has(key) || money(metric.qty) <= 0) continue;
      const previous = receipts.get(key) ?? { id, name: metric.channel?.name?.trim() || (id ? `Channel ${id}` : 'Unknown channel'), amount: 0 };
      previous.amount = money(previous.amount + money(metric.qty));
      receipts.set(key, previous);
    }
    for (const [key, entry] of receipts) {
      addReceipt(counter, entry.id, entry.name, entry.amount);
      cashGuestsTotal += explicitChannels.has(key) ? snapshotGuests.get(key) ?? 0 : params.fallbackGuests.get(`${counter.id}|${key}`) ?? 0;
    }
  }
  return {
    cashPaymentsTotal: money(cashEntries.reduce((sum, row) => sum + row.amount, 0)),
    cashGuestsTotal,
    cashEntries,
    cashByChannel: [...cashByChannel.values()].sort((a, b) => b.amount - a.amount || a.channelName.localeCompare(b.channelName)),
    walkInTicketBreakdown: [...breakdown.values()].sort((a, b) => b.amount - a.amount || a.ticketType.localeCompare(b.ticketType) || a.currency.localeCompare(b.currency)),
  };
}
