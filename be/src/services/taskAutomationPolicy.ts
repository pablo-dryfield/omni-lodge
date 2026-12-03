import dayjs from 'dayjs';
import type { TaskAutomationRule } from '../config/taskAutomationConfig.js';
import { normalizeCustomerPhone } from '../utils/customerPhone.js';

export const normalizeTaskPhone = (value: unknown): string | null => {
  if (typeof value !== 'string' || !value.trim().startsWith('+')) return null;
  return normalizeCustomerPhone(value);
};

type FeedbackEvidenceRule = {
  key: string; label: string; type: 'link' | 'image'; required?: boolean;
  minItems?: number | null; maxItems?: number | null; multiple?: boolean;
};
/** Keep configured image rules; provide an upload rule for older/custom templates. */
export function bookingFeedbackEvidenceRules<T extends FeedbackEvidenceRule>(rules: T[], kind: unknown): (T | FeedbackEvidenceRule)[] {
  if (kind !== 'booking_review') return rules;
  const imageRule = rules.find(rule => rule.type === 'image');
  if (imageRule) return rules.map(rule => rule === imageRule ? { ...rule, required: true, minItems: Math.max(1, rule.minItems ?? 0) } : rule);
  let key = 'booking_feedback_screenshot';
  const keys = new Set(rules.map(rule => rule.key));
  while (keys.has(key)) key += '_image';
  return [...rules, { key, label: 'Message sent to customer', type: 'image', required: true, multiple: true, minItems: 1, maxItems: 10 }];
}
export const taskSubjectKey = (kind: 'booking' | 'staff', id: number, arrivalDate?: string): string =>
  kind === 'booking' ? 'booking:' + id : 'staff:' + id + ':' + arrivalDate;
export const staffApprovalTaskKey = (userId: number, approvalId: string, templateId: number) =>
  'staff:' + userId + ':approval:' + approvalId + ':template:' + templateId;
export const staffApprovalTaskTitle = (name: string, suffix: string, templateName: string) =>
  (name.trim() + ' — ' + (suffix.trim() || templateName.trim())).slice(0, 700);
/** These workflows have their own approval/evidence controllers; never bypass them. */
export function supportsStationaryTemplate(config: Record<string, unknown> | null | undefined): boolean {
  const c = config ?? {};
  return !c.cleaningPhotoApprovalEnabled && !c.volunteerAttendance && !c.requireSocialMediaPlan && !c.completeOnSocialMediaPublish
    && !(Array.isArray(c.shiftEvidenceSources) && c.shiftEvidenceSources.length);
}

export type BookingTaskSubject = {
  platform: string; productId: number | null; experienceDate: string | null;
  status: string; attendanceStatus: string; attendedTotal: number | null; guestPhone: string | null;
};
export function bookingTaskDecision(rule: TaskAutomationRule, booking: BookingTaskSubject | null) {
  if (!booking?.experienceDate || !rule.startDate || booking.experienceDate < rule.startDate
      || !rule.platforms.includes(booking.platform.trim().toLowerCase())
      || (rule.productIds.length > 0 && !rule.productIds.includes(booking.productId ?? -1))) {
    return { matches: false, taskDate: null, waiver: 'source_no_longer_matches', hasPhone: false };
  }
  const taskDate = dayjs(booking.experienceDate).add(rule.offsetDays, 'day').format('YYYY-MM-DD');
  const waiver = booking.status === 'cancelled' ? 'booking_cancelled'
    : rule.kind === 'booking_review' && (booking.status === 'no_show' || booking.attendanceStatus === 'no_show')
      && !(Number(booking.attendedTotal) > 0) ? 'booking_no_show' : null;
  return { matches: true, taskDate, waiver, hasPhone: normalizeTaskPhone(booking.guestPhone) !== null };
}
export type TaskOwnerCandidate = { id: number; userId: number; date: string; published: boolean; templateId: number | null; roleSlug: string; active: boolean };
export function selectTaskOwner(rule: TaskAutomationRule, date: string, candidates: TaskOwnerCandidate[]) {
  const eligible = candidates.filter(c => c.active && c.published && c.date === date
    && c.templateId !== null && rule.shiftTemplateIds.includes(c.templateId) && rule.shiftRoleSlugs.includes(c.roleSlug));
  // One person may work several selected shifts. Keep one stable assignment.
  eligible.sort((a, b) => a.id - b.id);
  return new Set(eligible.map(c => c.userId)).size === 1 ? { ownerId: eligible[0].userId, assignmentId: eligible[0].id, issue: null }
    : { ownerId: null, assignmentId: null, issue: eligible.length ? 'Several published shifts match; assign a responsible shift.' : 'No published responsible shift on this date.' };
}
