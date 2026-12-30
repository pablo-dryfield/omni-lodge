import { z } from 'zod';

const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const note = z.string().trim().max(2000).optional();
export const shiftRequestSnapshotSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const createReviewedShiftRequestSchema = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('swap'), fromAssignmentId: id, toAssignmentId: id,
    roles: z.array(z.enum(['manager', 'leader', 'guide'])).min(1).max(3).optional(), requestNote: note }),
  z.strictObject({ type: z.literal('takeover'), assignmentId: id, requestNote: note }),
  z.strictObject({ type: z.literal('drop'), assignmentId: id, requestNote: note }),
]);
export const participantShiftRequestReviewSchema = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('create'), change: createReviewedShiftRequestSchema }),
  z.strictObject({ action: z.literal('respond'), requestId: id, accept: z.boolean(), note }),
  z.strictObject({ action: z.literal('cancel'), requestId: id, note }),
]);
export const managerShiftRequestReviewSchema = z.strictObject({ approve: z.boolean(), reason: note });
export type ParticipantShiftRequestReview = z.infer<typeof participantShiftRequestReviewSchema>;
export type ExistingShiftRequestReview = Exclude<ParticipantShiftRequestReview, { action: 'create' }>
  | { action: 'decide'; requestId: number; approve: boolean; reason?: string };
