import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { positiveId, type Capability } from './contracts.js';
import { callMcpApi } from './gateway.js';
import { assertPartnerStoredAccess } from './partnerStoredAccess.js';

const target = z.discriminatedUnion('type', [z.strictObject({ type: z.literal('new'), draftId: z.string().uuid() }), z.strictObject({ type: z.literal('existing'), packageId: positiveId })]);
const data = z.strictObject({ name: z.string().trim().min(1).max(160), active: z.boolean().default(true), items: z.array(z.strictObject({ productId: positiveId, quantity: positiveId,
  experienceTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/).optional() })).min(1).max(20) });
const input = z.strictObject({ partnerId: positiveId, target, data });
const mutation = input.extend({ reason: z.string().trim().min(3).max(1000) });
const state = z.looseObject({ partnerId: positiveId, partnerName: z.string(), partnerRevision: z.string().regex(/^[a-f0-9]{64}$/), operationCode: z.string().regex(/^[A-Za-z0-9_-]{3,64}$/), offering: z.json(), proposed: data,
  unchanged: z.boolean(), sourceDigest: z.string().regex(/^[a-f0-9]{64}$/), webhook: z.strictObject({ active: z.boolean(), origin: z.string().nullable(), detailsHidden: z.boolean() }) });
const common = { module: 'Partners', version: 1, pageAnyOf: ['partners'], permission: 'Existing Partners page, exact active company membership, native partner-owner/internal settings and packages feature; no partner preview or developer/agent management access' };
async function review(accessToken: string, capability: string, raw: z.infer<typeof input>) {
  const result = await callMcpApi(accessToken, { capability, method: 'POST', path: `/api/partners/${raw.partnerId}/package-preview`, body: { target: raw.target, data: raw.data }, write: false });
  if (result.status >= 400) throw new HttpError(result.status, 'The native partner portal refused this package preview. Check its current owner, products and feature permissions.');
  return state.parse(result.data);
}
export const partnerPackageCapabilities: Capability[] = [
  { ...common, name: 'partners.package_preview', risk: 'read', input, output: z.json(), backend: 'POST /api/partners/:partnerId/package-preview',
    description: 'Validate and preview a new or existing partner package using native owner/product/feature rules. Returns current values, source revision and normalized proposal without saving a package, creating a booking, fixing prices, applying a discount or queuing an event. Webhook destination metadata is shown only when native integration access permits it.',
    request: raw => { const p = input.parse(raw); return { capability: 'partners.package_preview', method: 'POST', path: `/api/partners/${p.partnerId}/package-preview`, body: { target: p.target, data: p.data }, write: false }; } },
  { ...common, name: 'partners.save_package', risk: 'high-impact', recovery: 'transactional-database-receipt-v1', input: mutation, output: z.json(), backend: 'POST /api/partners/:partnerId/offerings',
    authorizeStored: (userId, raw, preview) => assertPartnerStoredAccess(userId, z.looseObject({ partnerId: positiveId }).parse(raw).partnerId, 'packages', undefined,
      Boolean(state.parse(preview.before).webhook.origin)),
    description: 'Create or replace the reviewed partner package configuration, or disable/restore it with active=false/true. Use a stable new UUID draft ID for creation or the existing package ID for changes. Packages group approved experiences; customers still choose dates and guest counts, and booking quotes supply current prices. This creates no voucher/discount code and does not amend, cancel, charge or refund an existing booking.',
    intent: (raw, preview) => { const p = mutation.parse(raw), before = state.parse(preview.before); return { partnerId: p.partnerId, target: p.target.type === 'existing' ? p.target.packageId : 'new', data: before.proposed,
      revision: p.target.type === 'existing' ? before.sourceDigest : before.partnerRevision }; },
    preview: async (accessToken, raw) => {
      const p = mutation.parse(raw), before = await review(accessToken, 'partners.save_package', p);
      if (before.unchanged) throw new HttpError(409, 'This package already matches the proposed values. No additional event needs to be queued.');
      return { summary: `${p.target.type === 'new' ? 'Create' : 'Update'} package ${before.proposed.name}`, before, change: { ...before.proposed, reason: p.reason }, guard: { sourceDigest: before.sourceDigest },
        effects: ['Saves the selected approved experiences/order and optional configured times; customers select their own experience dates and guest counts.',
          before.proposed.active ? 'The package is available for future permitted selections; prices and availability are checked when booking.' : 'Disables future package selection. Existing bookings, reserved orders and payments remain intact.',
          'No fixed package price, discount/voucher, customer message, booking amendment, charge or refund is created.',
          before.webhook.active ? `Queues the existing partner event webhook${before.webhook.origin ? ` at ${before.webhook.origin}` : ' (destination requires integration access)'}. The receipt proves the queue commit, not remote delivery.` : 'No active partner event webhook is configured.',
          'Native before/after audit and recovery receipt commit with the package; lost responses are recovered without repeating the event.'],
        request: { capability: 'partners.save_package', method: 'POST', path: `/api/partners/${p.partnerId}/offerings`, body: { kind: 'package', code: before.operationCode, ...before.proposed,
          mcpTarget: p.target, expectedSourceDigest: before.sourceDigest, reason: p.reason }, write: true } };
    } },
];
