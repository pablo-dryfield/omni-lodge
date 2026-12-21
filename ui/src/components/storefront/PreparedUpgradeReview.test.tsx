import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen } from '@testing-library/react';
import axios from '../../utils/axiosInstance';
import { PreparedUpgradeReview } from './PreparedUpgradeReview';
jest.mock('../../utils/axiosInstance', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

beforeEach(() => {
  jest.resetAllMocks();
  Object.defineProperty(window, 'matchMedia', { writable: true, value: jest.fn().mockImplementation(media => ({
    matches: false, media, onchange: null, addListener: jest.fn(), removeListener: jest.fn(),
    addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
  })) });
});

it('shows a verified payment conflict without resolving the review or resending a confirmation', async () => {
  const booking = { id: 101, reference: 'SYNTHETIC', product: 'Pub Crawl', platform: 'viator',
    startAt: '2030-12-31T18:30:00Z', guests: 2, addons: [] };
  (axios.get as jest.Mock).mockResolvedValue({ data: { data: { fingerprint: 'reviewed', original: booking,
    final: { ...booking, id: 102, platform: 'omnilodge' }, principal: 'new', priorPaymentAmount: 300,
    priorCommissionAmount: 87, amountReceived: 200, newTotal: 500, reason: 'Verified receipt' } } });
  (axios.post as jest.Mock).mockRejectedValue({ response: { data: { error: { message: 'The payment totals need financial reconciliation.' } } } });
  const onResolved = jest.fn();
  render(<MantineProvider><PreparedUpgradeReview publicId="synthetic" onResolved={onResolved} /></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Review paid upgrade' }));
  const apply = await screen.findByRole('button', { name: 'Apply final selection and send confirmation' });
  expect(apply).toBeDisabled();
  fireEvent.change(screen.getByLabelText(/Review reason and payment verification/), { target: { value: 'Compared the original and new receipts.' } });
  fireEvent.click(apply);
  expect(await screen.findByText('The payment totals need financial reconciliation.')).toBeInTheDocument();
  expect(axios.post).toHaveBeenCalledWith('/storefront-saved-carts/synthetic/upgrade-review', {
    fingerprint: 'reviewed', reason: 'Compared the original and new receipts.',
  });
  expect(onResolved).not.toHaveBeenCalled();
});

it('shows a failed review load without an approval action', async () => {
  (axios.get as jest.Mock).mockRejectedValue({ response: { data: [{ message: 'Booking management access is required.' }] } });
  render(<MantineProvider><PreparedUpgradeReview publicId="synthetic" onResolved={jest.fn()} /></MantineProvider>);
  fireEvent.click(screen.getByRole('button', { name: 'Review paid upgrade' }));
  expect(await screen.findByText('Booking management access is required.')).toBeInTheDocument();
  expect(screen.queryByRole('button', { name: 'Apply final selection and send confirmation' })).not.toBeInTheDocument();
  expect(axios.post).not.toHaveBeenCalled();
});
