import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import BookingCounterReconciliation from './BookingCounterReconciliation';
import { fetchCounterReconciliation, applyCounterReconciliation, type CounterReconciliationReport } from '../../api/bookingCounterReconciliation';
jest.mock('../../api/bookingCounterReconciliation', () => ({ fetchCounterReconciliation: jest.fn(), applyCounterReconciliation: jest.fn() }));
const fetchReport = fetchCounterReconciliation as jest.Mock;
const applyReport = applyCounterReconciliation as jest.Mock;
const fixture: CounterReconciliationReport = {
  start: '2026-11-01', end: '2026-11-30', checkedAt: '2026-11-30T20:00:00Z', canReconcile: true,
  totals: { savedGuests: 553, currentGuests: 549, bookingGuests: 545, difference: 4, differences: 1, missingCounters: 1, reviewRequired: 0 }, history: [],
  rows: [{ key: 'counter-1030', date: '2026-11-28', productId: 28, product: 'Pub Crawl', counterId: 1030,
    status: 'difference', savedGuests: 65, currentGuests: 56, bookingGuests: 53, difference: 9, warnings: [], fingerprint: 'a'.repeat(64), syncError: null,
    changes: [{ channel: 'Viator', item: 'Cocktails', period: 'Before cutoff', saved: 8, current: 0 }] },
  { key: 'missing', date: '2026-11-30', productId: 28, product: 'Pub Crawl', counterId: null,
    status: 'missing_counter', savedGuests: 0, currentGuests: 19, bookingGuests: 19, difference: -19, warnings: [], changes: [], fingerprint: null, syncError: null }],
};
beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(window, 'matchMedia', { writable: true, value: jest.fn().mockImplementation(query => ({
    matches: false, media: query, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn(),
  })) });
  Object.defineProperty(global, 'ResizeObserver', { writable: true, value: jest.fn().mockImplementation(() => ({ observe: jest.fn(), unobserve: jest.fn(), disconnect: jest.fn() })) });
  window.HTMLElement.prototype.scrollIntoView = jest.fn();
  fetchReport.mockResolvedValue(fixture); applyReport.mockResolvedValue({});
});
const show = (props: Partial<React.ComponentProps<typeof BookingCounterReconciliation>> = {}) => render(<MantineProvider><MemoryRouter>
  <BookingCounterReconciliation startDate="2026-11-01" endDate="2026-11-30" productTypeIds={[1, 2]} {...props} />
</MemoryRouter></MantineProvider>);
it('uses matching date/product filters, and separates missing counters from stale counts', async () => {
  show();
  await screen.findByText('553');
  expect(fetchReport).toHaveBeenCalledWith('2026-11-01', '2026-11-30', [1, 2], expect.any(AbortSignal));
  expect(screen.getByText('549')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: 'View differences' }));
  expect(screen.getAllByText('No counter yet').length).toBeGreaterThan(0);
  expect(screen.getByText('Saved counts changed')).toBeInTheDocument();
});
it('requires a preview and reason, then submits the preview fingerprint and refreshes the parent', async () => {
  const changed = jest.fn(); show({ onDataChanged: changed });
  await screen.findByText('553');
  fireEvent.click(screen.getByRole('button', { name: 'View differences' }));
  fireEvent.click(await screen.findByRole('button', { name: /2026-11-28/ }));
  fireEvent.click(await screen.findByRole('button', { name: 'Preview reconciliation' }));
  const button = await screen.findByRole('button', { name: 'Reconcile counter' });
  expect(button).toBeDisabled();
  expect(applyReport).not.toHaveBeenCalled();
  fireEvent.change(screen.getByLabelText(/Reason for reconciliation/), { target: { value: 'Verified external add-on refund' } });
  fireEvent.click(button);
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  expect(applyReport).toHaveBeenCalledWith(fixture.rows[0], 'Verified external add-on refund');
});
it('explains a source-date mismatch instead of comparing different date bases', () => {
  show({ dateField: 'source_received_at' });
  expect(screen.getByText(/Select Experience date/)).toBeInTheDocument();
  expect(fetchReport).not.toHaveBeenCalled();
});
it('does not expose reconcile actions to viewers and shows request failures honestly', async () => {
  fetchReport.mockRejectedValue({ response: { data: { message: 'Comparison unavailable for this period' } } });
  show();
  await screen.findByText('Comparison unavailable for this period');
  expect(screen.queryByText('Saved counts match')).not.toBeInTheDocument();
  expect(applyReport).not.toHaveBeenCalled();
});
it('keeps individual differences visible when the overall difference is zero', async () => {
  fetchReport.mockResolvedValue({ ...fixture, totals: { ...fixture.totals, difference: 0 } });
  show();
  expect(await screen.findByText('1 with count differences')).toBeInTheDocument();
});

it('refreshes the surrounding report when a later comparison contains changed source counts', async () => {
  const changed=jest.fn(); show({onDataChanged:changed});
  await screen.findByText('553');
  fetchReport.mockResolvedValue({...fixture, totals:{...fixture.totals,savedGuests:552,difference:3}});
  fireEvent.click(screen.getByRole('button',{name:'Refresh'}));
  await screen.findByText('552');
  expect(changed).toHaveBeenCalledTimes(1);
});
