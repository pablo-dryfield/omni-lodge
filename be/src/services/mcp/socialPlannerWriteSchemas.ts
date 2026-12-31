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
]);
export type SocialPlannerPreviewInput = z.infer<typeof socialPlannerPreviewInput>;
