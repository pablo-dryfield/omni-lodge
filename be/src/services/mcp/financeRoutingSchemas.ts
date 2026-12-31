import { z } from 'zod';
const id = z.number().int().positive().max(2147483647);
const optionalId = id.nullable().optional();
export const financeRoutingData = z.strictObject({
  targetScope: z.enum(['global','staff_type','user']),
  staffType: z.enum(['volunteer','long_term','assistant_manager','manager','guide']).nullable().optional(),
  userId: optionalId, matchKind: z.enum(['default','component','component_category','system_source']),
  componentId: optionalId, matchKey: z.string().regex(/^[a-z0-9][a-z0-9_:-]*$/).max(180).nullable().optional(),
  destination: z.enum(['staff_vendor','volunteer_fund','excluded']), fundId: optionalId,
  effectiveStart: z.iso.date().nullable().optional(), effectiveEnd: z.iso.date().nullable().optional(),
  isActive: z.boolean().optional(),
});
export const financeRoutingChanges = financeRoutingData.partial().refine(value => Object.keys(value).length > 0, 'Choose at least one editable field.');
export const financeRoutingIds = z.array(id).min(1).max(200).refine(ids => new Set(ids).size === ids.length, 'Choose each rule only once.');
export const financeRoutingPreviewInput = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('create'), data: financeRoutingData }),
  z.strictObject({ mode: z.literal('update'), ruleId: id, changes: financeRoutingChanges }),
  z.strictObject({ mode: z.literal('deactivate'), ruleId: id }),
  z.strictObject({ mode: z.literal('bulk_update'), ruleIds: financeRoutingIds, changes: financeRoutingChanges }),
]);
export type FinanceRoutingPreviewInput = z.infer<typeof financeRoutingPreviewInput>;
