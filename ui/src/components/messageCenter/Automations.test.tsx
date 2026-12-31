import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MantineProvider } from '@mantine/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import Automations from './Automations';
import { automationApi } from '../../api/messageAutomations';
jest.mock('../../api/messageAutomations', () => ({ automationApi: { list: jest.fn(), history: jest.fn(), fields: jest.fn(), templates: jest.fn(), save: jest.fn() } }));
jest.mock('../../api/messageCenter', () => ({ messageApi: {}, messageError: (e: Error) => e.message }));
jest.mock('./MessageCard', () => ({ safeEmailDocument: (s: string) => s }));
jest.mock('./StaffInvitations',()=>({__esModule:true,default:()=>null}));
beforeEach(() => {
  window.matchMedia = jest.fn().mockImplementation(() => ({ matches: false, addListener: jest.fn(), removeListener: jest.fn(), addEventListener: jest.fn(), removeEventListener: jest.fn() }));
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  HTMLElement.prototype.scrollIntoView = jest.fn();
  (automationApi.list as jest.Mock).mockResolvedValue({ rows: [{ id: 'rule', name: 'Pub Crawl reminder', enabled: false, definition: { channel: 'whatsapp' }, matches: 1, sent: 0 }], hasMore: false });
  (automationApi.history as jest.Mock).mockResolvedValue({ rows: [{ id: 'delivery', booking_id: '42', reference: 'BR-LATEST', experience_date: '2026-12-13', experience_start_at: '2026-12-13T20:00:00Z', status: 'scheduled', due_at: '2026-12-13T19:45:00Z' }], hasMore: false });
});
it('allows a saved email reminder to include its booking QR without changing the saved template', async () => {
  const definition = { channel: 'email', account: 'primary', templateId: '10', conditions: { field: 'partySizeTotal', operator: 'gt', value: 0 }, timing: { field: 'experienceStartAt', offsetMinutes: -90, late: 'send', maxLateMinutes: 170 } };
  (automationApi.list as jest.Mock).mockResolvedValue({ rows: [{ id: 'email-rule', name: 'NYE email', enabled: false, definition, eligible_from: '2025-01-01T00:00:00Z' }], hasMore: false });
  (automationApi.fields as jest.Mock).mockResolvedValue({ fields: [{ key: 'partySizeTotal', label: 'Guests', kind: 'number' }, { key: 'experienceStartAt', label: 'Experience start', kind: 'datetime' }], operators: { number: ['gt'], datetime: [] } });
  (automationApi.templates as jest.Mock).mockResolvedValue([{ id: 10, name: 'NYE design', isActive: true }]);
  (automationApi.save as jest.Mock).mockResolvedValue({});
  render(<MantineProvider><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Automations channel="email" canCreate canUpdate onBooking={jest.fn()} onConversation={jest.fn()}/></QueryClientProvider></MantineProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  const qr = await screen.findByLabelText('Include booking QR code');
  expect(qr).not.toBeChecked();
  fireEvent.click(qr);
  fireEvent.click(screen.getByRole('button', { name: 'Save', exact: true }));
  await waitFor(() => expect(automationApi.save).toHaveBeenCalledWith(expect.objectContaining({ definition: { ...definition, includeBookingQr: true } }), 'email-rule'));
});
it('shows experience dates and removes the history overlay before opening booking details', async () => {
  const onBooking = jest.fn();
  render(<MantineProvider><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><Automations channel="whatsapp" canCreate={false} canUpdate={false} onBooking={onBooking} onConversation={jest.fn()}/></QueryClientProvider></MantineProvider>);
  fireEvent.click(await screen.findByRole('button', { name: 'History' }));
  expect(await screen.findByRole('columnheader', { name: 'Experience' })).toBeInTheDocument();
  fireEvent.click(await screen.findByRole('button', { name: 'BR-LATEST' }));
  expect(onBooking).toHaveBeenCalledWith(42);
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
});
