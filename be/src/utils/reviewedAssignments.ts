import { z } from 'zod';
const id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
export const reviewedAssignmentSchema = z.strictObject({
  shiftInstanceId: id, userId: id, roleInShift: z.string().trim().min(1).max(80),
  shiftRoleId: id.nullable().optional(), overrideReason: z.string().trim().min(3).max(2000).nullable().optional(),
});
export const reviewedAssignmentsSchema = z.array(reviewedAssignmentSchema).min(1).max(1000);
export type ReviewedAssignment = z.infer<typeof reviewedAssignmentSchema>;
