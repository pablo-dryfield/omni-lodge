import type { PartnerSaleRow } from '../api/partnerReports';
import { partnerTableCsv } from './partnerTableExport';

const booking = {
  key: 'one', bookingIds: [12345], source: 'affiliate', reference: 'ORDER-1', date: '2026-12-15T10:03:22Z', status: 'confirmed', paymentStatus: 'paid', paymentMode: 'affiliate',
  currency: 'PLN', guests: 2, total: 240, commission: 25, paid: 0, outstanding: 25, products: ['Pub Crawl'], productIds: [28],
  experiences: [{ product: 'Pub Crawl', date: '2026-12-20', time: '21:00', guests: 2 }, { product: 'Second Experience', date: '2026-12-21', time: '14:00', guests: 2 }],
  guestName: 'Private Customer', customer: { email: 'private@example.test' },
} as unknown as PartnerSaleRow;

it('exports only the visible partner columns, even when hidden customer data is present in the input', () => {
  const csv = partnerTableCsv('overview', [booking], false);
  expect(csv).not.toContain('Booking Value');
  expect(csv).not.toContain('240.00');
  expect(csv).not.toContain('Private Customer');
  expect(csv).not.toContain('private@example.test');
  expect(csv).toContain('Commission');
  expect(csv).toContain('11:03:22 CET');
});
it('includes administrator booking values without repeating totals for multiple experiences', () => {
  const csv = partnerTableCsv('overview', [booking], true);
  expect(csv).toContain('Booking Value');
  expect(csv.match(/240\.00/g)).toHaveLength(1);
  expect(csv.match(/12345/g)).toHaveLength(1);
  expect(csv).not.toContain('ORDER-1');
  expect(csv.split('\r\n')).toHaveLength(3);
  expect(csv).not.toContain('Private Customer');
});
it('escapes spreadsheet formulas and CSV quotes in visible text', () => {
  const csv = partnerTableCsv('overview', [{ ...booking, reference: '=1+1', experiences: [{ ...booking.experiences[0], product: '=1+1' }, { ...booking.experiences[0], product: 'A "quoted", experience' }] }], false);
  expect(csv).toContain('"\'=1+1"');
  expect(csv).toContain('"A ""quoted"", experience"');
});
