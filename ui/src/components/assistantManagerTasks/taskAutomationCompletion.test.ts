import { bookingFeedbackEvidenceRules, getAutomationCompletionBlockReason } from './taskAutomationCompletion';
import type { AssistantManagerTaskEvidenceItem } from '../../types/assistantManagerTasks/AssistantManagerTask';

const screenshot: AssistantManagerTaskEvidenceItem = { id: 'uploaded', ruleKey: 'booking_feedback_screenshot', type: 'image', storagePath: '/private/task/message.webp', mimeType: 'image/webp' };

describe('booking follow-up completion', () => {
  it('uses the verified automatic delivery instead of adding a manual screenshot rule', () => {
    expect(bookingFeedbackEvidenceRules([], 'booking_review', true)).toEqual([]);
    expect(bookingFeedbackEvidenceRules([], 'booking_review')).toEqual([expect.objectContaining({ type: 'image', required: true })]);
  });
  it.each(['', '   ', 'Unavailable', '123', '+000000000', '0000000', '+48abc123456789', '123456789', '0044 (7700) 900-123'])(
    'blocks phone collection without an international number: %j', phone => {
      expect(getAutomationCompletionBlockReason('booking_phone', phone, [])).toMatch(/country code/);
    },
  );
  it.each(['+48 123 456 789', '+44 (7700) 900-123'])(
    'allows a usable international phone to be saved and the task completed: %s', phone => {
      expect(getAutomationCompletionBlockReason('booking_phone', phone, [])).toBeNull();
    },
  );
  it('requires both the booking phone and an uploaded image for the linked feedback task', () => {
    expect(getAutomationCompletionBlockReason('booking_review', '', [screenshot])).toMatch(/phone number/);
    expect(getAutomationCompletionBlockReason('booking_review', '+48123456789', [])).toMatch(/screenshot/);
    expect(getAutomationCompletionBlockReason('booking_review', '+48123456789', [{ ...screenshot, storagePath: null }])).toMatch(/screenshot/);
    expect(getAutomationCompletionBlockReason('booking_review', '+48123456789', [screenshot])).toBeNull();
  });
  it('does not impose a booking requirement on ordinary or staff approval tasks', () => {
    expect(getAutomationCompletionBlockReason(undefined, '', [])).toBeNull();
    expect(getAutomationCompletionBlockReason('staff_approval', '', [])).toBeNull();
  });
  it('adds a screenshot upload to legacy templates and reuses a configured image rule', () => {
    expect(bookingFeedbackEvidenceRules([], 'booking_review')).toEqual([expect.objectContaining({ type: 'image', required: true, minItems: 1 })]);
    const configured = { key: 'proof', label: 'Customer message', type: 'image' as const, required: false, minItems: 0 };
    expect(bookingFeedbackEvidenceRules([configured], 'booking_review')).toEqual([{ ...configured, required: true, minItems: 1 }]);
    expect(bookingFeedbackEvidenceRules([], 'booking_phone')).toEqual([]);
  });
});
