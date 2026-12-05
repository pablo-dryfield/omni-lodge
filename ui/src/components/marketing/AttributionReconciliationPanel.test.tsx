import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import AttributionReconciliationPanel from './AttributionReconciliationPanel';
import { fetchAttributionReport, runAttributionLookup } from '../../api/adsAttribution';
let mockRole = 'admin';
jest.mock('../../store/hooks', () => ({ useAppSelector: (select: (state: unknown) => unknown) => select({ session: { roleSlug: mockRole } }) }));
jest.mock('../../api/adsAttribution', () => ({ fetchAttributionReport: jest.fn(), runAttributionLookup: jest.fn() }));
const report = { config: { enabled: true, timezone: 'Europe/Warsaw', time: '04:00', startedAt: '2026-12-03T15:47:26Z', attempts: 14 }, total: 1, page: 1, pageSize: 25, runs: [], recoveries: [], bookings: [{ id: 12323, missing_fields: ['utm_campaign'], attempts: 2, message: 'No unambiguous Google Ads match yet.' }] };
beforeEach(() => {
  Object.defineProperty(window, 'matchMedia', { writable: true, value: () => ({ matches: false, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn() }) });
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
});
beforeEach(() => { mockRole = 'admin'; jest.clearAllMocks(); (fetchAttributionReport as jest.Mock).mockResolvedValue(report); });
const show = () => render(<MantineProvider><AttributionReconciliationPanel /></MantineProvider>);
it('does not fetch or expose administration for staff', () => {
  mockRole = 'guide'; show(); expect(screen.queryByText('Attribution checks')).not.toBeInTheDocument(); expect(fetchAttributionReport).not.toHaveBeenCalled();
});
it('loads diagnostics on demand and shows schedule, missing fields and retries', async () => {
  show(); expect(fetchAttributionReport).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText('Attribution checks'));
  expect(await screen.findByText('#12323')).toBeInTheDocument();
  expect(screen.getByText('Daily at 04:00 · Europe/Warsaw')).toBeInTheDocument();
  expect(screen.getByText('Campaign')).toBeInTheDocument(); expect(screen.getByText('2/14')).toBeInTheDocument();
  (runAttributionLookup as jest.Mock).mockResolvedValue({ status: 'completed', scanned: 1, recovered: 1 });
  fireEvent.click(await screen.findByRole('button', { name: 'Run now' }));
  expect(await screen.findByText('1 bookings checked · 1 fields recovered')).toBeInTheDocument();
  await waitFor(() => expect(fetchAttributionReport).toHaveBeenCalledTimes(2));
});
it('displays saved worker failures clearly without hiding unresolved bookings', async () => {
  (fetchAttributionReport as jest.Mock).mockResolvedValue({ ...report, runs: [{ id: '1', status: 'failed', finished_at: '2026-12-05', error: 'Google authorization unavailable (HTTP 403).', started_at: '2026-12-05', scanned: 0, recovered: 0, unresolved: 0 }] });
  show(); fireEvent.click(screen.getByText('Attribution checks'));
  expect(await screen.findByText('Last lookup failed')).toBeInTheDocument();
  expect(screen.getAllByText('Google authorization unavailable (HTTP 403).')).toHaveLength(2);
  expect(screen.getByText('#12323')).toBeInTheDocument();
});
