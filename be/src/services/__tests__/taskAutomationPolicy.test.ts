import { DEFAULT_TASK_AUTOMATION_RULES } from '../../config/taskAutomationConfig';
import { bookingTaskDecision, bookingFeedbackEvidenceRules, normalizeTaskPhone, selectTaskOwner, staffApprovalTaskKey, staffApprovalTaskTitle, supportsStationaryTemplate, taskSubjectKey } from '../taskAutomationPolicy';

const rule = { ...DEFAULT_TASK_AUTOMATION_RULES[1], startDate: '2026-12-01', shiftTemplateIds: [7] };
const booking = { platform: 'airbnb', productId: 28, experienceDate: '2026-12-06', status: 'confirmed', attendanceStatus: 'checked_in_full', attendedTotal: 2, guestPhone: '+48 123 456 789' };
describe('stationary task policy', () => {
  it('distinguishes selected templates and real reapprovals while keeping descriptive person titles', () => {
    expect(staffApprovalTaskKey(7, '20', 10)).not.toBe(staffApprovalTaskKey(7, '20', 11));
    expect(staffApprovalTaskKey(7, '20', 10)).not.toBe(staffApprovalTaskKey(7, '21', 10));
    expect(staffApprovalTaskTitle('Jamie Example', 'Equipment handover', 'Default template')).toBe('Jamie Example — Equipment handover');
    expect(staffApprovalTaskTitle('Jamie Example', '', 'House orientation')).toBe('Jamie Example — House orientation');
    expect(supportsStationaryTemplate({ evidenceRules: [{ type: 'image', required: true }] })).toBe(true);
    expect(supportsStationaryTemplate({ cleaningPhotoApprovalEnabled: true })).toBe(false);
    expect(supportsStationaryTemplate({})).toBe(true);
  });
  it('creates next-day tasks across a Sunday/week boundary and normalizes contact data', () => {
    expect(bookingTaskDecision(rule, booking)).toMatchObject({ taskDate: '2026-12-07', hasPhone: true, waiver: null });
    expect(normalizeTaskPhone('Unavailable')).toBeNull();
    expect(normalizeTaskPhone('0048 123 456 789')).toBeNull();
    expect(normalizeTaskPhone('123456789')).toBeNull();
    expect(normalizeTaskPhone('+48 123 456 789')).toBe('+48123456789');
  });
  it('waives cancellation and complete no-shows, but preserves partly attending groups', () => {
    expect(bookingTaskDecision(rule, { ...booking, status: 'cancelled' }).waiver).toBe('booking_cancelled');
    expect(bookingTaskDecision(rule, { ...booking, attendanceStatus: 'no_show', attendedTotal: 0 }).waiver).toBe('booking_no_show');
    expect(bookingTaskDecision(rule, { ...booking, attendanceStatus: 'no_show', attendedTotal: 1 }).waiver).toBeNull();
  });
  it('does not create for an unselected source and follows an amended experience date', () => {
    expect(bookingTaskDecision(rule, { ...booking, platform: 'viator' }).matches).toBe(false);
    expect(bookingTaskDecision(rule, { ...booking, experienceDate: '2027-01-01' }).taskDate).toBe('2027-01-02');
    expect(taskSubjectKey('booking', 42)).toBe('booking:42');
  });
  it('keeps task dates fixed when owners swap, and waits for publication', () => {
    const candidate = { id: 5, userId: 10, date: '2026-12-07', published: true, templateId: 7, roleSlug: 'manager', active: true };
    expect(selectTaskOwner(rule, '2026-12-07', [{ ...candidate, published: false }]).ownerId).toBeNull();
    expect(selectTaskOwner(rule, '2026-12-07', [candidate]).ownerId).toBe(10);
    expect(selectTaskOwner(rule, '2026-12-07', [{ ...candidate, userId: 11 }])).toMatchObject({ ownerId: 11, assignmentId: 5 });
    expect(selectTaskOwner(rule, '2026-12-08', [candidate]).ownerId).toBeNull();
    expect(selectTaskOwner(rule, '2026-12-07', [candidate, { ...candidate, id: 6, userId: 12 }]).ownerId).toBeNull();
  });
  it('matches weekday or weekend templates once, and never chooses between different people', () => {
    const multi = { ...rule, shiftTemplateIds: [7, 8] };
    const candidate = { id: 8, userId: 70, date: '2026-12-07', published: true, templateId: 8, roleSlug: 'manager', active: true };
    expect(selectTaskOwner(multi, candidate.date, [candidate])).toMatchObject({ ownerId: 70, assignmentId: 8 });
    expect(selectTaskOwner(multi, candidate.date, [candidate, { ...candidate, id: 7, templateId: 7 }])).toMatchObject({ ownerId: 70, assignmentId: 7 });
    expect(selectTaskOwner(multi, candidate.date, [candidate, { ...candidate, id: 7, userId: 71, templateId: 7 }])).toMatchObject({ ownerId: null, issue: expect.stringContaining('Several') });
    for (const patch of [{ templateId: 9 }, { active: false }, { published: false }, { roleSlug: 'guide' }, { date: '2026-12-08' }])
      expect(selectTaskOwner(multi, candidate.date, [{ ...candidate, ...patch }]).ownerId).toBeNull();
  });
});


it('requires a message screenshot on feedback tasks without changing the saved template', () => {
  expect(bookingFeedbackEvidenceRules([], 'booking_review')).toEqual([expect.objectContaining({ type: 'image', required: true, minItems: 1 })]);
  const configured = { key: 'message', label: 'Message', type: 'image' as const, required: false, minItems: 0 };
  expect(bookingFeedbackEvidenceRules([configured], 'booking_review')).toEqual([{ ...configured, required: true, minItems: 1 }]);
  expect(configured.required).toBe(false);
  expect(bookingFeedbackEvidenceRules([], 'booking_phone')).toEqual([]);
});
