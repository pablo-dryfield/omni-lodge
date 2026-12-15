import { MantineProvider } from '@mantine/core';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import axios from '../../utils/axiosInstance';
import TaskReassignmentModal from './TaskReassignmentModal';

jest.mock('../../utils/axiosInstance', () => ({ __esModule: true, default: { get: jest.fn(), patch: jest.fn() } }));
const users = [{ value: '7', label: 'First Manager' }, { value: '9', label: 'Second Manager' }];
const task = { id: 41, automationId: '90', taskDate: '2026-12-15', userId: 7, updatedAt: '2026-12-15T12:00:00.000Z' };
beforeEach(() => {
  jest.resetAllMocks();
  Object.defineProperty(window, 'matchMedia', { writable: true, value: jest.fn().mockImplementation(media => ({ matches: false, media, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent() {} })) });
  Object.defineProperty(globalThis, 'ResizeObserver', { configurable: true, writable: true, value: class { observe() {} unobserve() {} disconnect() {} } });
  (axios.get as jest.Mock).mockResolvedValue({ data: { taskDate: task.taskDate, userId: 7, ownerMode: 'schedule', expectedUpdatedAt: task.updatedAt, users } });
  (axios.patch as jest.Mock).mockResolvedValue({ data: { success: true } });
});
it('reschedules an automated task without changing automatic responsibility', async () => {
  const saved = jest.fn();
  render(<MantineProvider><TaskReassignmentModal task={task} onClose={jest.fn()} onSaved={saved}/></MantineProvider>);
  fireEvent.change(await screen.findByLabelText(/Task Date/), { target: { value: '2026-12-16' } });
  fireEvent.change(screen.getByRole('textbox', { name: /Reason/ }), { target: { value: 'Cover tomorrow' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('/assistantManagerTasks/automations/tasks/90', expect.objectContaining({ action: 'reschedule', taskDate: '2026-12-16', ownerMode: 'schedule', expectedUpdatedAt: task.updatedAt })));
  await waitFor(() => expect(saved).toHaveBeenCalled());
});
it('changes only the selected person on an ordinary task and preserves other fields', async () => {
  render(<MantineProvider><TaskReassignmentModal task={{ ...task, automationId: null }} users={users} onClose={jest.fn()} onSaved={jest.fn()}/></MantineProvider>);
  fireEvent.click(await screen.findByRole('textbox', { name: 'Assigned To' }));
  fireEvent.click(await screen.findByRole('option', { name: 'Second Manager', hidden: true }));
  fireEvent.change(screen.getByRole('textbox', { name: /Reason/ }), { target: { value: 'Shift cover' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  await waitFor(() => expect(axios.patch).toHaveBeenCalledWith('/assistantManagerTasks/logs/41/manage', { taskDate: task.taskDate, userId: 9, expectedUpdatedAt: task.updatedAt, reassignmentReason: 'Shift cover' }));
});
it('shows a stale-edit error and keeps the dialog open', async () => {
  (axios.patch as jest.Mock).mockRejectedValue({ response: { data: [{ message: 'This task changed. Reload it before saving.' }] } });
  const saved = jest.fn();
  render(<MantineProvider><TaskReassignmentModal task={task} onClose={jest.fn()} onSaved={saved}/></MantineProvider>);
  fireEvent.change(await screen.findByLabelText(/Task Date/), { target: { value: '2026-12-16' } });
  fireEvent.change(screen.getByRole('textbox', { name: /Reason/ }), { target: { value: 'Shift cover' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
  expect(await screen.findByText('This task changed. Reload it before saving.')).toBeInTheDocument();
  expect(saved).not.toHaveBeenCalled();
});
