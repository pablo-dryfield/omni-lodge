import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { positiveId, type Capability } from './contracts.js';
import { callMcpApi } from './gateway.js';
import { redactMcpResult } from './safety.js';
import { assertPartnerAdministrationStored, assertPartnerTrackingStored } from './partnerStoredAccess.js';

const reason = z.string().trim().min(3).max(1000);
const activation = z.strictObject({ partnerId: positiveId, userId: positiveId });
const activationWrite = activation.extend({ reason });
const tags = z.strictObject({ partnerId: positiveId, userId: positiveId.optional(), id: z.string().min(1).max(200).optional(),
  utmSource: z.string().trim().min(1).max(255), utmMedium: z.string().trim().min(1).max(255), utmCampaign: z.string().trim().min(1).max(512) });
const common = { module: 'Partners', version: 1, pageAnyOf: ['partners'],
  permission: 'Existing Partners page, exact native company/user membership and role. Company-wide administration is required to activate tracking; conflict checks retain native own-link and active membership boundaries.' };
const admins = ['admin', 'administrator', 'owner', 'manager'];
const stateSchema = z.looseObject({ before: z.looseObject({ partner: z.looseObject({ id: positiveId, name: z.string(), version: positiveId, agreement: z.json() }),
  user: z.looseObject({ id: positiveId, name: z.string(), email: z.string() }), webhook: z.strictObject({ active: z.boolean(), origin: z.string().nullable() }) }),
  sourceDigest: z.string().regex(/^[a-f0-9]{64}$/), alreadyEnabled: z.boolean(), proposed: activation });
const path = (id: number, suffix: string) => `/api/partners/${id}/tracking-links${suffix}`;
const linkForm = tags.extend({ version: z.string().regex(/^[a-f0-9]{64}$/).optional(), draftId: z.string().uuid().optional(),
  label: z.string().trim().min(1).max(120), destinationUrl: z.string().url().max(2048) })
  .refine(p => Boolean(p.id) ? Boolean(p.version) && !p.draftId : Boolean(p.draftId) && !p.version, 'Choose an existing link ID and version, or a new stable UUID draft ID.');
const linkWrite = linkForm.safeExtend({ reason });
const linkState = z.looseObject({ partnerId: positiveId, partnerName: z.string(), userId: positiveId, before: z.json().nullable(),
  proposed: z.looseObject({ id: z.string(), userId: positiveId, label: z.string(), destinationUrl: z.string().url(), url: z.string().url(), utmSource: z.string(), utmMedium: z.string(), utmCampaign: z.string() }),
  sourceDigest: z.string().regex(/^[a-f0-9]{64}$/), webhook: z.strictObject({ active: z.boolean(), origin: z.string().nullable() }) });

export const partnerTrackingCapabilities: Capability[] = [
  { ...common, name: 'partners.tracking_link_preview', risk: 'read', input: linkForm, output: z.json(), backend: 'POST /api/partners/:partnerId/tracking-links/preview',
    description: 'Validate one proposed new or edited tracking link and render its exact website URL. Existing owner/agent membership and enabled attribution, approved website origins, tag conflicts, existing link version and protection for tags with bookings all apply. Pure preview; no link, attribution, event, webhook or message is created.',
    request: raw => { const { partnerId, ...body } = linkForm.parse(raw); return { capability: 'partners.tracking_link_preview', method: 'POST', path: path(partnerId, '/preview'), body, write: false }; } },
  { ...common, name: 'partners.save_tracking_link', risk: 'high-impact', recovery: 'transactional-database-receipt-v1', input: linkWrite, output: z.json(), backend: 'POST /api/partners/:partnerId/tracking-links',
    authorizeStored: (userId, raw, preview) => assertPartnerTrackingStored(userId, linkWrite.parse(raw).partnerId, linkState.parse(preview.before).userId),
    description: 'Review and create or edit one exact Partner tracking link using the native affiliate assignment service. External owner/agent users can manage only their own enabled login; company-wide managers can choose an active enabled member. Keeps historical attribution, blocks tag changes after matching bookings, and cannot transfer ownership or bypass an approved destination origin. New links require a stable UUID draft ID. No payment, booking, invite or customer message is created.',
    intent: (raw, preview) => { const p = linkWrite.parse(raw), state = linkState.parse(preview.before);
      // A caller-chosen new UUID or an unrelated config revision cannot make
      // the same uncertain/recently committed link effect a new attempt.
      return { partnerId: p.partnerId, ownerId: state.userId, linkId: state.before ? state.proposed.id : null,
        label: state.proposed.label, destinationUrl: state.proposed.destinationUrl,
        tags: ['utmSource','utmMedium','utmCampaign'].map(field => String(state.proposed[field]).toLowerCase()) }; },
    preview: async (token, raw) => {
      const { partnerId, reason: explanation, ...body } = linkWrite.parse(raw);
      const result = await callMcpApi(token, { capability: 'partners.save_tracking_link', method: 'POST', path: path(partnerId, '/preview'), body, write: false });
      if (result.status >= 400) throw new HttpError(result.status, 'The native tracking link preview was refused. Check membership, link version, destination and tag ownership.');
      const state = linkState.parse(result.data);
      if (state.partnerId !== partnerId || body.userId !== undefined && state.userId !== body.userId) throw new HttpError(409, 'The preview does not match the selected company and login.');
      const safe = redactMcpResult(state.proposed) as Record<string, unknown>;
      if (safe.destinationUrl !== state.proposed.destinationUrl || safe.url !== state.proposed.url) throw new HttpError(409, 'This link contains protected credentials. Use the native settings boundary instead of saving masked values.');
      return { summary: `${state.before ? 'Edit' : 'Create'} tracking link ${state.proposed.label} for ${state.partnerName}`, before: state,
        change: { ...state.proposed, reason: explanation }, guard: state.sourceDigest,
        effects: ['Saves the reviewed link and native attribution assignment together with configuration history, partner audit and a recovery receipt.',
          state.before ? 'Keeps the existing owner and attribution start time. Tags with matching bookings cannot be changed; use a new link instead.' : 'Attribution starts when this save commits; past bookings are not reassigned or backfilled.',
          state.webhook.active ? `Queues the existing partner event webhook at ${state.webhook.origin}; the receipt proves queue commit, not remote delivery.` : 'No active partner event webhook is configured.',
          'Does not enable a login, create bookings, change prices/commission agreements, send messages or move money.',
          'A lost acknowledgement recovers the committed result without creating another tracking link or event.'],
        request: { capability: 'partners.save_tracking_link', method: 'POST', path: path(partnerId, ''), write: true,
          body: { ...body, userId: state.userId, expectedSourceDigest: state.sourceDigest, reason: explanation } } };
    } },
  { ...common, name: 'partners.tracking_activation_preview', roles: admins, risk: 'read', input: activation, output: z.json(), backend: 'POST /api/partners/:partnerId/tracking-links/activation-preview',
    description: 'Preview enabling referral attribution for one existing active Partner/Affiliate login in an exact partner company. Shows current membership, existing attribution, commission agreement and configured webhook origin. Does not create links, attribution, accounts, events or messages.',
    request: raw => { const p = activation.parse(raw); return { capability: 'partners.tracking_activation_preview', method: 'POST', path: path(p.partnerId, '/activation-preview'), body: { userId: p.userId }, write: false }; } },
  { ...common, name: 'partners.check_tracking_link', risk: 'read', input: tags, output: z.json(), backend: 'POST /api/partners/:partnerId/tracking-links/check',
    description: 'Check the native availability and existing-booking/self/other-use hints for an exact source, medium and campaign combination. Preserves native own-link access and hides other affiliates\' identities. Does not reserve tags, create or edit a link, reassign attribution, calculate a payment or send a message.',
    request: raw => { const { partnerId, ...body } = tags.parse(raw); return { capability: 'partners.check_tracking_link', method: 'POST', path: path(partnerId, '/check'), body, write: false }; } },
  { ...common, name: 'partners.enable_tracking', roles: admins, risk: 'high-impact', recovery: 'transactional-database-receipt-v1', input: activationWrite, output: z.json(), backend: 'POST /api/partners/:partnerId/tracking-links/enable',
    authorizeStored: userId => assertPartnerAdministrationStored(userId),
    description: 'Review and enable tracking-link eligibility for an existing active partner owner/agent login. Retains the same account and durable attribution history; the partner agreement governs future commission from its effective time. Does not transfer an existing association, create a tracking URL, change earlier booking snapshots, pay money or send an invitation.',
    intent: (raw, preview) => { const p = activationWrite.parse(raw); return { partnerId: p.partnerId, userId: p.userId, sourceDigest: stateSchema.parse(preview.before).sourceDigest }; },
    preview: async (token, raw) => {
      const p = activationWrite.parse(raw);
      const result = await callMcpApi(token, { capability: 'partners.enable_tracking', method: 'POST', path: path(p.partnerId, '/activation-preview'), body: { userId: p.userId }, write: false });
      if (result.status >= 400) throw new HttpError(result.status, 'The native tracking activation preview was refused. Check the selected company, login and membership.');
      const state = stateSchema.parse(result.data);
      if (state.alreadyEnabled) throw new HttpError(409, 'Tracking is already enabled for this login.');
      return { summary: `Enable tracking for ${state.before.user.name} in ${state.before.partner.name}`, before: state,
        change: { ...state.proposed, reason: p.reason }, guard: state.sourceDigest,
        effects: ['Creates one durable account-to-partner attribution association effective at commit, using the existing login and partner commission agreement.',
          'The existing login resolves to this partner portal; an affiliate account keeps the same login and account type.',
          'Existing booking/payment records and earlier commission history are preserved. No tracking URL, account, credential, invitation, charge or transfer is created.',
          state.before.webhook.active ? `Queues the existing partner event webhook at ${state.before.webhook.origin}; the receipt proves queue commit, not provider delivery.` : 'No active partner event webhook is configured.',
          'A lost acknowledgement recovers the recorded result without creating another association or event.'],
        request: { capability: 'partners.enable_tracking', method: 'POST', path: path(p.partnerId, '/enable'), write: true,
          body: { userId: p.userId, version: state.before.partner.version, expectedSourceDigest: state.sourceDigest, reason: p.reason } } };
    } },
];
