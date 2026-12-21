import { useState } from 'react';
import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axiosInstance from '../../utils/axiosInstance';
import { CartFollowupRulesEditor, type CartFollowupSettings } from './CartFollowupRulesEditor';

jest.mock('../../utils/axiosInstance', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
const config: CartFollowupSettings = { enabled: false, startsAt: null, productIds: [32], cartPublicIds: [], delayMinutes: 1440, minGuests: 1, timeZone: 'Europe/Warsaw',
  discount: { type: 'percentage', value: 10, codePattern: '{customerFirstName}-DISCOUNT', applyAutomatically: true, expiry: 'experience_start', expiryHours: 24, expiresAt: null },
  email: { subject: 'An offer for {customerFirstName}', headline: 'Make it happen', intro: 'Your saved experience is waiting.', buttonLabel: 'CLAIM MY OFFER' } };
const onError = jest.fn();
function Editor() {
  const [value, setValue] = useState(JSON.stringify(config));
  return <MantineProvider><CartFollowupRulesEditor value={value} onChange={setValue} onError={onError} /></MantineProvider>;
}
beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(global, 'ResizeObserver', { configurable: true, writable: true, value: class {
    observe = jest.fn(); unobserve = jest.fn(); disconnect = jest.fn();
  } });
  Element.prototype.scrollIntoView = jest.fn();
  Object.defineProperty(window, 'matchMedia', { configurable: true, writable: true,
    value: jest.fn(() => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() })) });
  (axiosInstance.get as jest.Mock).mockResolvedValue({ data: { products: [{ id: 32, name: 'NYE Pub Crawl' }] } });
});

it('keeps sending disabled by default and requires an explicit start date when enabling', async () => {
  render(<Editor />);
  expect(screen.getByLabelText('Enable personal discount follow-up')).not.toBeChecked();
  expect(screen.getByLabelText('Apply the code automatically from the recovery link')).toBeChecked();
  expect(screen.getByRole('switch', { name: /Show experience highlight video/ })).toBeChecked();
  fireEvent.click(screen.getByLabelText('Enable personal discount follow-up'));
  expect(await screen.findByText('Choose a start date before enabling.')).toBeInTheDocument();
  expect(axiosInstance.post).not.toHaveBeenCalled();
});
it('previews unsaved edits through the read-only preview endpoint, with a sandboxed email', async () => {
  (axiosInstance.post as jest.Mock).mockResolvedValue({ data: { data: { subject: 'Updated offer', htmlBody: '<h1>Preview</h1>' } } });
  render(<Editor />);
  fireEvent.change(screen.getByLabelText('First reminders sent from'), { target: { value: '2026-12-20T12:00' } });
  fireEvent.change(screen.getByLabelText('Subject'), { target: { value: 'Updated offer' } });
  fireEvent.change(screen.getByLabelText('Cart ID'), { target: { value: '00000000-0000-4000-8000-000000000001' } });
  fireEvent.click(screen.getByRole('button', { name: 'Preview This Cart' }));
  await waitFor(() => expect(axiosInstance.post).toHaveBeenCalledWith('/storefront-ongoing-carts/00000000-0000-4000-8000-000000000001/followup-preview', expect.objectContaining({ settings: expect.objectContaining({ enabled: false, email: expect.objectContaining({ subject: 'Updated offer' }) }) })));
  expect(await screen.findByTitle('Follow-up draft preview')).toHaveAttribute('sandbox', '');
  expect((axiosInstance.post as jest.Mock).mock.calls.every(([url]) => !url.includes('/send'))).toBe(true);
});
it('preserves selected product IDs when the catalogue is unavailable', async () => {
  (axiosInstance.get as jest.Mock).mockRejectedValue(new Error('offline'));
  render(<Editor />);
  expect(await screen.findByText('Product names could not be loaded. Existing selections are preserved.')).toBeInTheDocument();
  expect(screen.getByRole('option', { name: 'Product #32', hidden: true })).toHaveAttribute('aria-selected', 'true');
});
