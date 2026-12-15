import { automationTaskDate, manuallyAssignedTaskUser, validTaskDate } from '../taskAutomationReassignmentPolicy';

it('preserves a manager date across source refreshes while automatic tasks still follow the source', () => {
  expect(automationTaskDate({ managerTaskDate: '2026-12-17' }, '2026-12-16', '2026-12-15')).toBe('2026-12-17');
  expect(automationTaskDate({}, '2026-12-16', '2026-12-15')).toBe('2026-12-16');
  expect(automationTaskDate({}, null, '2026-12-15')).toBe('2026-12-15');
});
it('does not interpret malformed values as manager overrides', () => {
  expect(validTaskDate('2026-02-31')).toBe(false);
  expect(validTaskDate('2026-02-28')).toBe(true);
  expect(manuallyAssignedTaskUser({ managerOwnerId: 7 })).toBe(7);
  expect(manuallyAssignedTaskUser({ managerOwnerId: '7' })).toBeNull();
  expect(manuallyAssignedTaskUser({ managerOwnerId: -7 })).toBeNull();
});
