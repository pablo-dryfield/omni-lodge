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
  Object.defineProperty(global, 'crypto', { configurable: true, value: { randomUUID: () => '00000000-0000-4000-8000-000000000001' } });
  (axiosInstance.get as jest.Mock).mockImplementation(async url => ({ data: url === '/storefront/products' ? { products: [{ id: 32, name: 'NYE Pub Crawl' }] } : { data: [{ id: 55, code: 'GROUP-DISCOUNT-25', name: 'Pub Crawl groups', isActive: true, type: 'fixed', value: 25, currency: 'PLN', applicationBasis: 'person', minGuests: 8, productIds: [28] }] } }));
});

it('keeps sending disabled by default and requires an explicit start date when enabling', async () => {
  render(<Editor />);
  expect(screen.getByLabelText('Enable this follow-up rule')).not.toBeChecked();
  expect(screen.getByLabelText('Apply the code automatically from the recovery link')).toBeChecked();
  expect(screen.getByRole('switch', { name: /Show experience highlight video/ })).toBeChecked();
  fireEvent.click(screen.getByLabelText('Enable this follow-up rule'));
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

it('adds an independent paused rule and lets staff select a reusable coupon without changing the original rule', async () => {
  render(<Editor />);
  fireEvent.click(screen.getByRole('button', { name: 'Add Rule' }));
  expect(screen.getByLabelText('Rule name')).toHaveValue('New follow-up rule');
  expect(screen.getByLabelText('Enable this follow-up rule')).not.toBeChecked();
  fireEvent.click(screen.getByLabelText('Discount code source', { selector: 'input' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Use an existing discount code' }));
  fireEvent.click(screen.getByLabelText('Discount code', { selector: 'input' }));
  fireEvent.click(await screen.findByRole('option', { name: 'GROUP-DISCOUNT-25 · Pub Crawl groups' }));
  expect(await screen.findByText(/PLN 25 off.*Per guest.*Minimum 8 guests/)).toBeInTheDocument();
  expect(screen.queryByLabelText('Personal code pattern')).not.toBeInTheDocument();
  fireEvent.click(screen.getByLabelText('Follow-up rule', { selector: 'input' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Original follow-up rule' }));
  expect(screen.getByLabelText('Personal code pattern')).toHaveValue('{customerFirstName}-DISCOUNT');
  expect(screen.getByLabelText('Subject')).toHaveValue(config.email.subject);
  expect(axiosInstance.post).not.toHaveBeenCalled();
});
