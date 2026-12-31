import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { positiveId, type Capability } from './contracts.js';
import { callMcpApi } from './gateway.js';
import type { FixedApiRequest } from './delegation.js';
import { assertPartnerAdministrationStored } from './partnerStoredAccess.js';

const commission = z.strictObject({ type: z.enum(['fixed', 'percentage']), basis: z.enum(['person', 'experience', 'booking']), value: z.number().min(0).max(1000000) });
const agreement = z.strictObject({ allowBookingCreation: z.boolean(), allowIntegrations: z.boolean(), allowPackages: z.boolean(), productIds: z.array(positiveId).max(100),
  commissionPercent: z.number().min(0).max(100), commissionRule: commission.nullable(), productCommissions: z.array(z.strictObject({ productId: positiveId, rule: commission })).max(100),
  paymentModes: z.array(z.enum(['platform', 'partner', 'arrival'])).min(1), creditLimit: z.number().min(0).max(1000000), connectSplit: z.boolean(),
  allowCancellation: z.boolean(), allowAmendment: z.boolean(), allowRefunds: z.boolean(), cancellationHours: z.number().min(0).max(8760), allowedOrigins: z.array(z.string().max(2048)).max(30) });
const reason = z.string().trim().min(3).max(1000), digest = z.string().regex(/^[a-f0-9]{64}$/);
const createInput = z.strictObject({ channelId: positiveId, draftId: z.string().uuid(), agreement: agreement.partial() });
const agreementInput = z.strictObject({ partnerId: positiveId, changes: agreement.partial().optional(), status: z.enum(['active', 'suspended']).optional() })
  .refine(p => p.status !== undefined || Boolean(p.changes && Object.keys(p.changes).length), 'Choose agreement fields or an activation state.');
const target = z.discriminatedUnion('type', [z.strictObject({ type: z.literal('userId'), userId: positiveId }), z.strictObject({ type: z.literal('email'), email: z.email().max(254) })]);
const memberInput = z.strictObject({ partnerId: positiveId, target, role: z.enum(['owner', 'agent', 'developer']), active: z.boolean() });
const createWrite = createInput.extend({ reason }), agreementWrite = agreementInput.safeExtend({ reason }), memberWrite = memberInput.extend({ reason });
const partner = z.looseObject({ id: positiveId, channelId: positiveId, name: z.string(), status: z.string(), version: z.number().int().positive(), agreement });
const before = z.looseObject({ partner, webhook: z.strictObject({ active: z.boolean(), origin: z.string().nullable() }), revision: digest });
const creationState = z.looseObject({ channel: z.looseObject({ id: positiveId, name: z.string(), paymentMethodId: positiveId }), products: z.array(z.json()),
  proposed: z.looseObject({ agreement, name: z.string(), status: z.literal('active'), version: z.literal(1) }), publicCode: z.string().regex(/^[A-Za-z0-9_-]{43}$/), sourceDigest: digest });
const agreementState = z.looseObject({ before, products: z.array(z.json()), proposed: z.strictObject({ agreement, status: z.enum(['active', 'suspended']) }), sourceDigest: digest, unchanged: z.boolean() });
const memberState = z.looseObject({ before: before.extend({ user: z.looseObject({ id: positiveId, name: z.string(), email: z.string(), approved: z.boolean() }), member: z.json() }),
  proposed: z.strictObject({ userId: positiveId, role: z.enum(['owner', 'agent', 'developer']), active: z.boolean() }), sourceDigest: digest, unchanged: z.boolean() });
const common = { module: 'Partners', version: 1, pageAnyOf: ['partners'], roles: ['admin', 'administrator', 'owner', 'manager'],
  permission: 'Existing Partners page and native company-wide management access. External partner owners, developers, agents, previews and product-restricted users cannot administer companies, agreements or teams.' };
const request = (capability: string, suffix: string, body: Record<string, unknown>, write = false, method: FixedApiRequest['method'] = 'POST'): FixedApiRequest => ({ capability, method, path: '/api/partners' + suffix, body, write });
const memberBody = (p: z.infer<typeof memberInput>) => ({ role: p.role, active: p.active, ...(p.target.type === 'userId' ? { userId: p.target.userId } : { email: p.target.email }) });
async function review(capability: string, token: string, suffix: string, body: Record<string, unknown>) {
  const result = await callMcpApi(token, request(capability, suffix, body));
  if (result.status >= 400) throw new HttpError(result.status, 'The native partner administration preview was refused. Check current company-wide authority, selected records and values.');
  return result.data;
}
const hookEffect = (state: z.infer<typeof before>) => state.webhook.active
  ? `Queues the existing partner event webhook at ${state.webhook.origin}; the receipt proves its queue commit, not remote delivery.` : 'No active partner event webhook is configured.';
export const partnerAdministrationCapabilities: Capability[] = [
  { ...common, name: 'partners.creation_preview', risk: 'read', input: createInput, output: z.json(), backend: 'POST /api/partners/creation-preview',
    description: 'Validate enabling an existing Channel as a partner company, using every native agreement field and a stable UUID draft. Returns current channel/products and normalized proposed agreement. Does not save a company, user, membership, booking or provider request.',
    request: raw => request('partners.creation_preview', '/creation-preview', createInput.parse(raw)) },
  { ...common, name: 'partners.agreement_preview', risk: 'read', input: agreementInput, output: z.json(), backend: 'POST /api/partners/:partnerId/administration-preview',
    description: 'Preview native company-wide changes to a partner agreement, approved products, commission rules, payment arrangements, booking/change/refund features, allowed origins or activation status. Omitted fields retain current values. Does not save or move money.',
    request: raw => { const p = agreementInput.parse(raw); return request('partners.agreement_preview', `/${p.partnerId}/administration-preview`, { kind: 'agreement', ...(p.changes ? { changes: p.changes } : {}), ...(p.status ? { status: p.status } : {}) }); } },
  { ...common, name: 'partners.member_preview', risk: 'read', input: memberInput, output: z.json(), backend: 'POST /api/partners/:partnerId/administration-preview',
    description: 'Preview adding, changing, deactivating or restoring one existing login user in an exact partner company. Resolves an exact user ID or email, shows current and proposed owner/agent/developer membership, and never creates an account or changes its password or account type.',
    request: raw => { const p = memberInput.parse(raw); return request('partners.member_preview', `/${p.partnerId}/administration-preview`, { kind: 'member', ...memberBody(p) }); } },
  { ...common, name: 'partners.create_company', risk: 'high-impact', recovery: 'transactional-database-receipt-v1', input: createWrite, output: z.json(), backend: 'POST /api/partners',
    authorizeStored: userId => assertPartnerAdministrationStored(userId),
    description: 'Enable one existing Channel as a partner company with a reviewed normalized agreement. No login, membership, affiliate upgrade, booking, charge or message is created. Uses a stable draft identity and transactional native audit/receipt recovery, without duplicating a company after a lost response.',
    intent: (raw, preview) => ({ channelId: createWrite.parse(raw).channelId, agreement: creationState.parse(preview.before).proposed.agreement, sourceDigest: creationState.parse(preview.before).sourceDigest }),
    preview: async (token, raw) => {
      const p = createWrite.parse(raw), state = creationState.parse(await review('partners.create_company', token, '/creation-preview', { channelId: p.channelId, draftId: p.draftId, agreement: p.agreement }));
      return { summary: `Enable ${state.channel.name} as a partner company`, before: state, change: { ...state.proposed, channelId: p.channelId, reason: p.reason }, guard: state.sourceDigest,
        effects: ['Creates one active partner profile for the selected existing Channel; its approved products and feature switches are exactly the reviewed agreement.',
          'Creates a public booking-page identity, but no user login, team membership, affiliate/tracking-link assignment, credential, customer booking, charge or message.',
          'The native partner.created audit event and recovery receipt commit atomically. Repeated or uncertain acknowledgements do not create another company.'],
        request: request('partners.create_company', '', { channelId: p.channelId, draftId: p.draftId, agreement: state.proposed.agreement, expectedSourceDigest: state.sourceDigest, reason: p.reason }, true) };
    } },
  { ...common, name: 'partners.update_agreement', risk: 'high-impact', recovery: 'transactional-database-receipt-v1', input: agreementWrite, output: z.json(), backend: 'PUT /api/partners/:partnerId/agreement',
    authorizeStored: userId => assertPartnerAdministrationStored(userId),
    description: 'Review and save native partner agreement fields or suspend/reactivate an exact company. Covers product and per-product commission rules, payment/credit arrangements, integrations/packages/booking features and exact allowed origins. Preserves native effective agreement-history events and saved booking snapshots. No transfer or refund is performed.',
    intent: (raw, preview) => ({ partnerId: agreementWrite.parse(raw).partnerId, proposed: agreementState.parse(preview.before).proposed, sourceDigest: agreementState.parse(preview.before).sourceDigest }),
    preview: async (token, raw) => {
      const p = agreementWrite.parse(raw), state = agreementState.parse(await review('partners.update_agreement', token, `/${p.partnerId}/administration-preview`, { kind: 'agreement', ...(p.changes ? { changes: p.changes } : {}), ...(p.status ? { status: p.status } : {}) }));
      if (state.unchanged) throw new HttpError(409, 'This agreement already matches the proposed values.');
      return { summary: `Update ${state.before.partner.name} agreement`, before: state, change: { ...state.proposed, reason: p.reason }, guard: state.sourceDigest,
        effects: ['Updates the live agreement and company activation state when committed. Native eligibility, future pricing and affiliate effective-history rules apply.',
          'Suspension blocks the partner portal/API. It does not cancel customer bookings, revoke already-created provider payments or recall in-flight messages.',
          'Saved PartnerBooking snapshots and prior transfers/refunds are not rewritten; the native agreement.updated event retains the before/after agreement and effective timestamp.', hookEffect(state.before)],
        request: request('partners.update_agreement', `/${p.partnerId}/agreement`, { agreement: state.proposed.agreement, status: state.proposed.status, version: state.before.partner.version, expectedSourceDigest: state.sourceDigest, reason: p.reason }, true, 'PUT') };
    } },
  { ...common, name: 'partners.save_member', risk: 'high-impact', recovery: 'transactional-database-receipt-v1', input: memberWrite, output: z.json(), backend: 'POST /api/partners/:partnerId/members',
    authorizeStored: userId => assertPartnerAdministrationStored(userId),
    description: 'Review and add/change one exact existing login\'s partner membership, including deactivation/restoration and owner/agent/developer role changes. Company-wide management only, matching the native Team tab. Does not create or promote an OmniLodge account, change its password, assign attribution or send an invitation.',
    intent: (raw, preview) => ({ partnerId: memberWrite.parse(raw).partnerId, proposed: memberState.parse(preview.before).proposed, sourceDigest: memberState.parse(preview.before).sourceDigest }),
    preview: async (token, raw) => {
      const p = memberWrite.parse(raw), state = memberState.parse(await review('partners.save_member', token, `/${p.partnerId}/administration-preview`, { kind: 'member', ...memberBody(p) }));
      if (state.unchanged) throw new HttpError(409, 'This membership already matches the proposed values.');
      return { summary: `${state.proposed.active ? 'Set' : 'Deactivate'} ${state.before.user.name} membership in ${state.before.partner.name}`, before: state,
        change: { ...state.proposed, accountEmail: state.before.user.email, reason: p.reason }, guard: state.sourceDigest,
        effects: [`${state.proposed.active ? 'Enables' : 'Disables'} the selected membership as ${state.proposed.role}. Native partner capabilities and the login\'s existing account permissions remain in force.`,
          state.before.user.approved ? 'The target login is approved.' : 'The target login is not approved; membership does not approve or activate its login.',
          'Does not create an account, change its OmniLodge account type/password, upgrade an affiliate, assign tracking links or send an invitation.', hookEffect(state.before)],
        request: request('partners.save_member', `/${p.partnerId}/members`, { ...state.proposed, expectedSourceDigest: state.sourceDigest, reason: p.reason }, true) };
    } },
];
