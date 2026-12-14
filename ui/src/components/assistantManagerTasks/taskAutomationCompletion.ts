import type { AssistantManagerTaskEvidenceItem, AssistantManagerTaskEvidenceRule } from '../../types/assistantManagerTasks/AssistantManagerTask';

/** Match the international booking-phone validation enforced by the task status endpoint. */
export const hasUsableTaskPhone = (value: string): boolean =>
  /^\+[1-9]\d{6,14}$/.test(value.trim().replace(/[\s().-]/g, ''));

export const bookingFeedbackEvidenceRules = (
  rules: AssistantManagerTaskEvidenceRule[], kind: unknown, verifiedDelivery = false,
): AssistantManagerTaskEvidenceRule[] => {
  if (kind !== 'booking_review') return rules;
  if (verifiedDelivery) return rules;
  const imageRule = rules.find(rule => rule.type === 'image');
  if (imageRule) return rules.map(rule => rule === imageRule ? { ...rule, required: true, minItems: Math.max(1, rule.minItems ?? 0) } : rule);
  let key = 'booking_feedback_screenshot';
  const keys = new Set(rules.map(rule => rule.key));
  while (keys.has(key)) key += '_image';
  return [...rules, { key, label: 'Message sent to customer', type: 'image', required: true, multiple: true, minItems: 1, maxItems: 10 }];
};

export const getAutomationCompletionBlockReason = (
  kind: unknown, phone: string, evidenceItems: AssistantManagerTaskEvidenceItem[],
): string | null => {
  if (kind === 'booking_phone' && !hasUsableTaskPhone(phone)) {
    return 'Enter a valid phone number starting with + and the country code.';
  }
  if (kind === 'booking_review') {
    if (!hasUsableTaskPhone(phone)) return 'Save the customer phone number with + and the country code first.';
    if (!evidenceItems.some(item => item.type === 'image' && item.valid !== false && item.storagePath && item.mimeType?.startsWith('image/'))) {
      return 'Upload a screenshot of the message sent to the customer.';
    }
  }
  return null;
};
