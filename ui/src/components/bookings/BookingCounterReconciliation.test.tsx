import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { MemoryRouter } from 'react-router-dom';
import BookingCounterReconciliation from './BookingCounterReconciliation';
import { fetchCounterReconciliation, applyCounterReconciliation, applyBulkCounterReconciliation, type CounterReconciliationReport } from '../../api/bookingCounterReconciliation';
jest.mock('../../api/bookingCounterReconciliation', () => ({ fetchCounterReconciliation: jest.fn(), applyCounterReconciliation: jest.fn(), applyBulkCounterReconciliation: jest.fn() }));
const fetchReport = fetchCounterReconciliation as jest.Mock;
const applyReport = applyCounterReconciliation as jest.Mock;
const applyBulk = applyBulkCounterReconciliation as jest.Mock;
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
  applyBulk.mockResolvedValue({ reconciled: 10, batchId: 'batch-1' });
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
it('hides reconciliation for a source-date report instead of comparing different date bases', () => {
  show({ dateField: 'source_received_at' });
  expect(screen.queryByLabelText('Booking and counter reconciliation')).not.toBeInTheDocument();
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

const bulkFixture = () => ({ ...fixture, rows: [
  ...Array.from({ length: 10 }, (_, i) => ({ ...fixture.rows[0], key: `counter-${i + 1}`, counterId: i + 1, date: `2026-11-${String(i + 1).padStart(2, '0')}` })),
  fixture.rows[1], { ...fixture.rows[0], key: 'review', counterId: 99, status: 'review' as const, warnings: ['Review attendance first.'] },
] });
it('selects eligible differences across all pages, excludes review rows and requires a reason before submitting', async () => {
  const report = bulkFixture(), changed = jest.fn(); fetchReport.mockResolvedValue(report); show({ onDataChanged: changed });
  await screen.findByText('553'); fireEvent.click(screen.getByRole('button', { name: 'View differences' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all eligible differences' }));
  expect(screen.getByText('10 selected')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button', { name: '2', exact: true }));
  expect(screen.getByRole('checkbox', { name: 'Select 2026-11-09 Pub Crawl counter 9' })).toBeChecked();
  expect(screen.getByRole('checkbox', { name: /counter 99$/ })).toBeDisabled();
  fireEvent.click(screen.getByRole('button', { name: 'Preview selected' }));
  const submit = await screen.findByRole('button', { name: 'Reconcile selected counters' });
  expect(submit).toBeDisabled(); expect(applyBulk).not.toHaveBeenCalled();
  fireEvent.change(await screen.findByLabelText(/Reason for bulk reconciliation/), { target: { value: 'Reviewed all source refunds' } });
  fireEvent.click(submit);
  await waitFor(() => expect(changed).toHaveBeenCalledTimes(1));
  expect(applyBulk).toHaveBeenCalledWith(report.rows.slice(0, 10), 'Reviewed all source refunds');
});
it('keeps a failed batch visible with its error and does not report partial success', async () => {
  applyBulk.mockRejectedValue({ response: { data: { message: 'Counter #2: comparison changed. No selected counters were reconciled.' } } });
  const changed=jest.fn(); show({ onDataChanged:changed }); await screen.findByText('553');
  fireEvent.click(screen.getByRole('button', { name: 'View differences' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all eligible differences' }));
  fireEvent.click(screen.getByRole('button', { name: 'Preview selected' }));
  fireEvent.change(await screen.findByLabelText(/Reason for bulk reconciliation/), { target: { value: 'Reviewed sources' } });
  fireEvent.click(screen.getByRole('button', { name: 'Reconcile selected counters' }));
  await screen.findByText(/Counter #2: comparison changed/); expect(changed).not.toHaveBeenCalled();
  expect(screen.getByRole('dialog')).toBeInTheDocument();
});
it('respects the configured batch size', async () => {
  fetchReport.mockResolvedValue({ ...bulkFixture(), bulkLimit: 2 }); show(); await screen.findByText('553');
  fireEvent.click(screen.getByRole('button', { name: 'View differences' }));
  fireEvent.click(await screen.findByRole('checkbox', { name: 'Select all eligible differences' }));
  expect(screen.getByRole('button', { name: 'Preview selected' })).toBeDisabled();
  expect(screen.getByText(/Select up to 2 counters per batch/)).toBeInTheDocument();
});
it('does not expose selection or mutation controls to viewers', async () => {
  fetchReport.mockResolvedValue({ ...fixture, canReconcile: false }); show(); await screen.findByText('553');
  fireEvent.click(screen.getByRole('button', { name: 'View differences' }));
  expect(screen.queryByRole('checkbox', { name: 'Select all eligible differences' })).not.toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Preview selected' })).not.toBeInTheDocument();
});
