import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from '../../utils/axiosInstance';
import StationaryTasksPanel from './StationaryTasksPanel';

jest.mock('../../utils/axiosInstance', () => ({ __esModule: true, default: { get: jest.fn(), patch: jest.fn(), post: jest.fn(), put: jest.fn() } }));
const rule = { id: 'phone', name: 'Collect customer phone', enabled: true, kind: 'booking_phone', startDate: '2026-12-03',
  platforms: ['airbnb'], productIds: [], staffTypes: [], offsetDays: 0, shiftTemplateId: 7, shiftRoleSlugs: ['manager'], instructions: 'Save the customer phone number.' };
const task = { id: '1', rule_id: 'phone', title: 'Collect customer phone', kind: 'booking_phone', task_date: '2026-12-03', status: 'pending', owner_id: 7, canEdit: true, booking_id: '42',
  guest_first_name: 'Guest', guest_last_name: 'Example', guest_phone: '', platform: 'airbnb', platform_booking_id: 'ABC123', owner_first_name: 'Manager', owner_last_name: 'Example',
  updated_at: '2026-12-03T08:00:00Z', meta: { instructions: 'Save the customer phone number.' } };
const data = { tasks: [task], rules: [rule], counts: [{ status: 'pending', count: '1', unassigned: '0' }], diagnostics: [], products: [], taskTemplates: [],
  canManage: false, canSynchronize: false, canConfigure: false, pageSize: 50 };
const view = () => render(<MantineProvider><StationaryTasksPanel shiftTemplates={[]} /></MantineProvider>);
describe('Stationary task planner', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    Object.defineProperty(window, 'matchMedia', { writable: true, value: jest.fn().mockImplementation(media => ({ matches: false, media, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} })) });
    Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
    (axios.get as jest.Mock).mockResolvedValue({ data });
    (axios.patch as jest.Mock).mockResolvedValue({ data: { success: true } });
  });
  it('opens the booking task and submits its phone with the expected version', async () => {
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Open task' }));
    fireEvent.change(await screen.findByLabelText('Customer phone number'), { target: { value: '+48123456789' } });
    fireEvent.click(screen.getByRole('button', { name: 'Complete task' }));
    await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('/assistantManagerTasks/automations/tasks/1',
      expect.objectContaining({ action: 'complete', phone: '+48123456789', expectedUpdatedAt: '2026-12-03T08:00:00.000Z' }), { withCredentials: true }));
  });
  it('shows unassigned work without giving an assistant manager a completion action', async () => {
    (axios.get as jest.Mock).mockResolvedValue({ data: { ...data, tasks: [{ ...task, owner_id: null, canEdit: false }], counts: [{ status: 'pending', count: '1', unassigned: '1' }] } });
    view();
    expect(await screen.findByText(/1 pending task has no single responsible person/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open task' }));
    expect(screen.queryByRole('button', { name: 'Complete task' })).not.toBeInTheDocument();
    expect(await screen.findByText(/This task is unassigned/)).toBeInTheDocument();
  });
  it('keeps the review action blocked until a phone exists', async () => {
    (axios.get as jest.Mock).mockResolvedValue({ data: { ...data, tasks: [{ ...task, kind: 'booking_review', meta: { waitingForPhone: true } }] } });
    view();
    fireEvent.click(await screen.findByRole('button', { name: 'Open task' }));
    expect(await screen.findByRole('button', { name: 'Complete task' })).toBeDisabled();
    expect(screen.getByLabelText('I sent the customer an invitation for honest feedback')).toBeDisabled();
  });
});
