import { z } from 'zod';
const id = z.number().int().positive().max(2147483647);
const brief = z.strictObject({ title: z.string().trim().min(1).max(180), idea: z.string().trim().min(1),
  onVideoCaptions: z.string().optional(), platformCaption: z.string().max(10000).optional(),
  hashtags: z.array(z.string().max(65)).max(30).optional() });
export const socialPlannerCreateData = brief.extend({ thumbnailUrl: z.string().max(4096).url().regex(/^https?:\/\//).nullable().optional() });
export const socialPlannerBriefChanges = brief.partial().refine(value => Object.keys(value).length > 0, 'Choose at least one brief field.');
export const socialPlannerPreviewInput = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('create'), data: socialPlannerCreateData }),
  z.strictObject({ mode: z.literal('update_brief'), id, changes: socialPlannerBriefChanges }),
  z.strictObject({ mode: z.literal('archive'), id }),
  z.strictObject({ mode: z.literal('plan'), id, scheduledDate: z.iso.date() }),
  z.strictObject({ mode: z.literal('start_production'), id }),
]);
export const socialPlannerPreviewOutput = z.strictObject({ before: z.json(), proposed: z.json(), recordDigest: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
  previewOnly: z.literal(true), persistedContent: z.literal(false), effects: z.array(z.string()) });
export type SocialPlannerPreviewInput = z.infer<typeof socialPlannerPreviewInput>;
