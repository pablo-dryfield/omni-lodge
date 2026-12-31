import { z } from 'zod';
import HttpError from '../../errors/HttpError.js';
import { positiveId, readData, type Capability } from './contracts.js';
import { parsePartnerBilling } from '../partners/partnerBillingService.js';
import { parseSalesPageConfig, salesAppearanceDefaults, type SalesPageConfig } from '../partners/partnerSalesPresentation.js';
import { mcpSalesLinkIdentity } from '../partners/partnerSalesPageSettings.js';
import { assertPartnerStoredAccess } from './partnerStoredAccess.js';

const reason = z.string().trim().min(3).max(1000);
const common = { module: 'Partners', version: 1, pageAnyOf: ['partners'],
  permission: 'Existing Partners page, current active company membership, native per-user notification or owner/internal payment-settings access; no partner preview or API credential writes' };
const flag = z.boolean().optional();
const notificationChanges = z.strictObject({ secondaryEmail: z.string().max(254).optional(), trackingBookings: flag, integrationBookings: flag, paymentsReceived: flag }).refine(p => Object.keys(p).length > 0, 'Choose at least one notification preference.');
const notificationInput = z.strictObject({ partnerId: positiveId, userId: positiveId.optional(), changes: notificationChanges, reason });
const preferences = z.strictObject({ version: z.number().int().min(0), secondaryEmail: z.string(), trackingBookings: z.boolean(), integrationBookings: z.boolean(), paymentsReceived: z.boolean() });
const notificationState = z.looseObject({ userId: positiveId, recipient: z.looseObject({ email: z.string(), name: z.string() }), preferences,
  pendingCounts: z.record(z.string(), z.number().int().min(0)), sourceDigest: z.string().regex(/^[a-f0-9]{64}$/) });
const text = (max: number) => z.string().max(max);
const billing = z.strictObject({ version: z.number().int().min(0), invoiceRequested: z.boolean(), useBankTransfer: z.boolean(), individualName: text(200), individualAddress: text(1000),
  companyName: text(200), taxId: text(64), companyAddress: text(1000), bankName: text(200), bankAddress: text(1000), accountName: text(200), accountNumber: text(64), swift: text(11) });
const billingChanges = billing.omit({ version: true }).partial().refine(p => Object.keys(p).length > 0, 'Choose at least one payment-detail field.');
const billingInput = z.strictObject({ partnerId: positiveId, changes: billingChanges, reason });
const billingState = z.looseObject({ details: billing, vatPercent: z.number() });
const endpoint = (id: number, suffix: string) => `/api/partners/${id}/${suffix}`;
function requireVisibleConfiguration(value: unknown) {
  // These native forms replace complete typed values. Never write credential
  // masking markers back over an undisclosed original setting.
  const serialized = JSON.stringify(value);
  if (serialized && /\[credential(?: removed|-bearing link removed)\]/.test(serialized)) throw new HttpError(409, 'This configuration contains protected values. Use its native settings form rather than replacing masked values through MCP.');
}
const appearanceFields: Record<string, z.ZodType> = {};
for (const [key, value] of Object.entries(salesAppearanceDefaults)) {
  appearanceFields[key] = typeof value === 'boolean' ? z.boolean()
    : key === 'brandDisplay' ? z.enum(['name', 'logo', 'both'])
    : key === 'entryMode' ? z.enum(['catalog', 'single', 'product'])
    : key === 'entryProductId' ? positiveId.nullable()
    : key === 'productIds' ? z.array(positiveId).max(200).nullable()
    : z.string().max(key === 'logoUrl' ? 2048 : key === 'description' ? 1000 : 160);
}
const appearance = z.strictObject(appearanceFields).partial();
const savedLink = z.strictObject({ id: z.string().uuid().optional(), draftId: z.string().uuid().optional(), name: z.string().trim().min(1).max(100), active: z.boolean(), overrides: appearance })
  .refine(p => Boolean(p.id) !== Boolean(p.draftId), 'Use the existing saved ID or a new stable UUID draft ID.');
const salesInput = z.strictObject({ partnerId: positiveId, defaults: appearance.optional(), links: z.array(savedLink).max(50).optional(), reason })
  .refine(p => p.links !== undefined || Boolean(p.defaults && Object.keys(p.defaults).length), 'Choose page defaults or a complete saved-link list.');
const salesState = z.looseObject({ version: z.number().int().positive(), sourceDigest: z.string().regex(/^[a-f0-9]{64}$/), approvedProductIds: z.array(positiveId), defaults: appearance,
  links: z.array(z.looseObject({ id: z.string().uuid(), code: z.string().regex(/^[A-Za-z0-9_-]{43}$/), name: z.string(), active: z.boolean(), overrides: appearance })), url: z.string().url(), webhook: z.strictObject({ active: z.boolean(), origin: z.string().nullable() }) });

export const partnerSettingsCapabilities: Capability[] = [
  { ...common, name: 'partners.update_notifications', risk: 'high-impact', recovery: 'transactional-database-receipt-v1',
    authorizeStored: (userId, raw, preview) => assertPartnerStoredAccess(userId, z.looseObject({ partnerId: positiveId }).parse(raw).partnerId, 'notifications', z.looseObject({ userId: positiveId }).parse(preview.before).userId),
    description: 'Review and update one partner login\'s email notification preferences. External users may change only themselves; internal management may select an active company member. Shows the exact destination and pending deliveries affected. Opt-in starts from now, without historical backfill. Does not send immediately, recall in-flight email or retry an uncertain delivery.',
    input: notificationInput, output: z.json(), backend: 'PUT /api/partners/:partnerId/notifications',
    intent: (raw, preview) => ({ partnerId: notificationInput.parse(raw).partnerId, values: z.object({ userId: positiveId, preferences, deliveryEmail: z.string() }).parse(preview.change), sourceDigest: notificationState.parse(preview.before).sourceDigest }),
    preview: async (accessToken, raw) => {
      const p = notificationInput.parse(raw), path = endpoint(p.partnerId, 'notifications');
      const before = notificationState.parse(await readData(accessToken, 'partners.update_notifications', path + (p.userId ? `?userId=${p.userId}` : '')));
      const values = { ...before.preferences, ...p.changes };
      // Match the native one-address validation; no header/recipient list is a
      // legitimate preference value. The native service validates again.
      values.secondaryEmail = values.secondaryEmail.trim();
      if (values.secondaryEmail && !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(values.secondaryEmail)) throw new HttpError(400, 'Enter one valid secondary email address, or leave it blank.');
      const disabled = ['trackingBookings', 'integrationBookings', 'paymentsReceived'].filter(kind => !values[kind as keyof typeof values]);
      const skipped = disabled.reduce((n, kind) => n + (before.pendingCounts[kind] ?? 0), 0);
      return { summary: `Update partner notifications for ${before.recipient.name}`, before,
        change: { userId: before.userId, preferences: values, deliveryEmail: values.secondaryEmail || before.recipient.email, reason: p.reason },
        effects: ['Newly enabled notification kinds start from this save; historical bookings/payments are not backfilled.',
          `${skipped} currently pending notification(s) in disabled kinds will be skipped. In-flight messages may still complete.`,
          'Existing failed/unknown outcomes remain unchanged; no immediate send, retry or customer consent change occurs.'],
        guard: { userId: before.userId, sourceDigest: before.sourceDigest },
        request: { capability: 'partners.update_notifications', method: 'PUT', path, body: { ...values, userId: before.userId, expectedSourceDigest: before.sourceDigest, reason: p.reason }, write: true } };
    } },
  { ...common, name: 'partners.update_payment_details', risk: 'high-impact', recovery: 'transactional-database-receipt-v1',
    authorizeStored: (userId, raw) => assertPartnerStoredAccess(userId, z.looseObject({ partnerId: positiveId }).parse(raw).partnerId, 'payment-details'),
    description: 'Review and update the partner\'s individual/company identity, optional invoice preference and bank-transfer details. Existing owner/internal-management restrictions and native IBAN/SWIFT checks apply. VAT stays included in agreed gross amounts. Does not transfer money, change commission, generate an invoice or alter earlier payment snapshots.',
    input: billingInput, output: z.json(), backend: 'PUT /api/partners/:partnerId/company-details',
    intent: (raw, preview) => ({ partnerId: billingInput.parse(raw).partnerId, values: z.object({ details: billing }).parse(preview.change), version: billingState.parse(preview.before).details.version }),
    preview: async (accessToken, raw) => {
      const p = billingInput.parse(raw), path = endpoint(p.partnerId, 'company-details');
      const before = billingState.parse(await readData(accessToken, 'partners.update_payment_details', path));
      requireVisibleConfiguration(before.details);
      const values = parsePartnerBilling({ ...before.details, ...p.changes });
      return { summary: `Update partner #${p.partnerId} payment details`, before, change: { details: values, reason: p.reason },
        effects: ['Saves identity, invoice and bank-transfer preferences only; does not move or collect money.',
          'Previously recorded payment/invoice billing snapshots and agreed commissions remain intact.',
          `When an invoice is requested, ${before.vatPercent}% VAT is included in the agreed gross amount, not added on top.`,
          'Concurrent detail edits or a revoked partner-owner membership require a fresh authorized review.'],
        guard: before, request: { capability: 'partners.update_payment_details', method: 'PUT', path, body: { ...values, reason: p.reason }, write: true } };
    } },
  { ...common, name: 'partners.save_sales_page', risk: 'high-impact', recovery: 'transactional-database-receipt-v1',
    authorizeStored: (userId, raw) => assertPartnerStoredAccess(userId, z.looseObject({ partnerId: positiveId }).parse(raw).partnerId, 'sales-page'),
    description: 'Review and save the partner booking page\'s allowed appearance defaults and optional complete saved-link list. Supports creating, editing, disabling/enabling and removing public booking-page variants. Current approved products, integrations feature and native owner/developer/internal rules apply. Omitted links are removed only when a complete replacement list is supplied; omitted defaults stay intact. These are booking-page links, separate from affiliate tracking links. Does not change prices, commissions, bookings or send messages.',
    input: salesInput, output: z.json(), backend: 'PUT /api/partners/:partnerId/sales-page',
    intent: (raw, preview) => ({ partnerId: salesInput.parse(raw).partnerId, values: z.object({ defaults: appearance, links: z.array(z.json()) }).parse(preview.change), sourceDigest: salesState.parse(preview.before).sourceDigest }),
    preview: async (accessToken, raw) => {
      const p = salesInput.parse(raw), path = endpoint(p.partnerId, 'sales-page');
      const before = salesState.parse(await readData(accessToken, 'partners.save_sales_page', path));
      requireVisibleConfiguration({ defaults: before.defaults, links: before.links });
      const current = { defaults: before.defaults, links: before.links } as SalesPageConfig;
      const links = p.links ?? before.links.map(link => ({ id: link.id, name: link.name, active: link.active, overrides: link.overrides }));
      const defaults = { ...before.defaults, ...p.defaults };
      const proposed = parseSalesPageConfig({ defaults, links }, current, before.approvedProductIds, index => mcpSalesLinkIdentity(links[index]));
      const removed = before.links.filter(link => !proposed.links.some(next => next.id === link.id)).map(link => ({ id: link.id, name: link.name }));
      return { summary: `Save partner #${p.partnerId} booking pages`, before, change: { ...proposed, removedLinks: removed, reason: p.reason },
        effects: ['Publishes the reviewed booking-page appearance immediately. Existing integration and approved-product policy still applies.',
          `${removed.length} saved link(s) are removed. Removed or disabled links stop opening; the main booking page remains.`,
          before.webhook.active ? `Queues the existing partner event webhook at ${before.webhook.origin}; the receipt proves configuration/queue commit, not remote webhook delivery.` : 'No active partner event webhook is configured.',
          'New saved links use stable draft IDs so revalidation and lost-response recovery cannot create another link.',
          'No booking, price, commission, payment, tracking-link assignment or outgoing message is changed.'],
        guard: before, request: { capability: 'partners.save_sales_page', method: 'PUT', path,
          body: { version: before.version, expectedSourceDigest: before.sourceDigest, defaults, links, reason: p.reason }, write: true } };
    } },
];
