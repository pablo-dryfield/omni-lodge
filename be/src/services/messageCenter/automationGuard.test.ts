jest.mock('../../config/database.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/EmailTemplate.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(() => true), refreshConfigCacheKeys: jest.fn() }));
jest.mock('../whatsappTemplateManagementService.js', () => ({ listManagedWhatsAppTemplates: jest.fn(), previewManagedWhatsAppTemplate: jest.fn() }));
jest.mock('./access.js', () => ({ assertMessageAccess: jest.fn(), requestForActor: jest.fn() }));
jest.mock('./store.js', () => ({ rows: jest.fn() }));
jest.mock('./whatsapp.js', () => ({ whatsappAccount: () => 'current-account' }));
jest.mock('./emailTemplates.js', () => ({ renderBookingEmailTemplate: jest.fn() }));
jest.mock('./emailBookingQr.js', () => ({ attachBookingEmailQr: jest.fn() }));
import { normalizeRule, renderAutomation, guardAutomationDispatch } from './automationGuard.js';
import EmailTemplate from '../../models/EmailTemplate.js';
import { renderBookingEmailTemplate } from './emailTemplates.js';
import { attachBookingEmailQr } from './emailBookingQr.js';
import { rows } from './store.js';
import { listManagedWhatsAppTemplates, previewManagedWhatsAppTemplate } from '../whatsappTemplateManagementService.js';

const raw = {
  channel: 'whatsapp', templateId: '123',
  conditions: { field: 'productId', operator: 'eq', value: 28 },
  timing: { field: 'experienceStartAt', offsetMinutes: -15, late: 'send', maxLateMinutes: 95 },
};
const consent = { confirmed: true, source: 'Owner confirmed ticket holders consented to booking reminders.' };
const booking = { id: 42, productId: 28, guestPhone: '+48123456789', status: 'confirmed' };
let preference: Record<string, unknown> | undefined;
let conversation: Record<string, unknown> | undefined;
beforeEach(() => {
  jest.clearAllMocks();
  process.env.CONFIG_ENCRYPTION_KEY = 'test-only-consent-key';
  preference = undefined; conversation = undefined;
  (rows as jest.Mock).mockImplementation(async (sql: string) => sql.includes('contact_preferences') ? (preference ? [preference] : []) : (conversation ? [conversation] : []));
  (listManagedWhatsAppTemplates as jest.Mock).mockResolvedValue([{ metaTemplateId: '123', category: 'UTILITY', status: 'APPROVED', bookingSendSupported: true }]);
  (previewManagedWhatsAppTemplate as jest.Mock).mockResolvedValue({ body: 'Reminder', missingVariables: [] });
});
it('keeps existing rules opt-in-only unless ticket consent is explicitly recorded', async () => {
  const definition = normalizeRule(raw);
  expect(definition).not.toHaveProperty('bookingConsent');
  await expect(renderAutomation(definition, booking)).rejects.toThrow('opt-in has not been recorded');
});
it('blocks customer feedback that staff already completed or waived',async()=>{
  const definition={...normalizeRule(raw),taskPlannerRuleId:'booking-review'};
  const config=await import('../configService.js');
  jest.mocked(config.getConfigValue).mockImplementation(key=>key==='TASK_AUTOMATION_RULES'?[{id:'booking-review',name:'Feedback',kind:'booking_review',enabled:true,startDate:'2026-12-14',platforms:['airbnb'],productIds:[28],staffTypes:[],offsetDays:1,shiftTemplateIds:[7],shiftRoleSlugs:['manager'],instructions:'Feedback'}]:true);
  jest.mocked(rows).mockResolvedValue([{id:7}] as never);
  await expect(renderAutomation(definition,booking)).rejects.toThrow('already completed or waived');
});
it.each([null, false, {}, { confirmed: false, source: 'Ticket' }, { confirmed: true, source: '' }, { confirmed: true, source: 'x'.repeat(1001) }])('rejects malformed or undocumented consent %p', bookingConsent => {
  expect(() => normalizeRule({ ...raw, bookingConsent })).toThrow();
});
it('does not accept ticket consent on email rules', () => {
  expect(() => normalizeRule({ ...raw, channel: 'email', bookingConsent: consent })).toThrow();
});
it.each(['yes', 1, null])('rejects a malformed QR setting %p', includeBookingQr => {
  expect(() => normalizeRule({ ...raw, channel: 'email', includeBookingQr })).toThrow('booking QR');
});
it('keeps QR opt-in and email-only without changing existing WhatsApp definitions', () => {
  expect(normalizeRule(raw)).not.toHaveProperty('includeBookingQr');
  expect(normalizeRule({ ...raw, channel: 'email', includeBookingQr: false })).not.toHaveProperty('includeBookingQr');
  expect(() => normalizeRule({ ...raw, includeBookingQr: true })).toThrow('only applies to email');
});
it.each([42, '42'])('binds a scheduled email QR to database booking ID %s and preserves ordinary email rendering', async id => {
  const saved = { isActive: true, templateType: 'react_email', subjectTemplate: 'Reminder', bodyTemplate: 'Saved design' };
  const email = { subject: 'Reminder', textBody: 'Come 15 minutes early', htmlBody: '<p>Reminder</p>' };
  const attachment = { bookingId: 42, contentId: 'booking-qr-42@omnilodge', contentBase64: 'cXI=' };
  (EmailTemplate.findByPk as jest.Mock).mockResolvedValue(saved);
  (renderBookingEmailTemplate as jest.Mock).mockResolvedValue(email);
  (attachBookingEmailQr as jest.Mock).mockResolvedValue({ ...email, bookingQrAttachment: attachment });
  const b = { ...booking, id, guestEmail: 'synthetic@example.test' };
  const basic = normalizeRule({ ...raw, channel: 'email' });
  expect((await renderAutomation(basic, b)).payload).toEqual({ text: email.textBody, html: email.htmlBody, subject: email.subject, mode: 'new' });
  expect(attachBookingEmailQr).not.toHaveBeenCalled();
  const qr = await renderAutomation({ ...basic, includeBookingQr: true }, b);
  expect(attachBookingEmailQr).toHaveBeenCalledWith(email, 42);
  expect(qr.payload).toMatchObject({ bookingQrAttachment: attachment, emailDraft: { bookingId: 42, templateId: 123, bodyTemplate: 'Saved design' } });
  preference = { opted_out_at: new Date().toISOString(), opted_in_at: null };
  await expect(renderAutomation({ ...basic, includeBookingQr: true }, b)).rejects.toThrow('opted out');
  expect(attachBookingEmailQr).toHaveBeenCalledTimes(1);
});
it('allows an approved utility reminder and carries verified consent into first-message dispatch', async () => {
  const definition = normalizeRule({ ...raw, bookingConsent: consent });
  expect(definition.bookingConsent).toEqual(consent);
  await expect(renderAutomation(definition, booking)).resolves.toMatchObject({ account: 'current-account', payload: { templateId: '123', consentConfirmed: true, bookingConsentOnly: true } });
  expect(rows).toHaveBeenCalledTimes(2); // reads only: no blanket contact opt-in writes
});
it('rejects a marketing template even with an owner-confirmed ticket consent source', async () => {
  (listManagedWhatsAppTemplates as jest.Mock).mockResolvedValue([{ metaTemplateId: '123', category: 'MARKETING', status: 'APPROVED', bookingSendSupported: true }]);
  await expect(renderAutomation(normalizeRule({ ...raw, bookingConsent: consent }), booking)).rejects.toThrow('utility booking template');
});
it.each([false,true])('accepts Marketing only for a currently active feedback task and preserves scoped consent: %s', async active => {
  const config=await import('../configService.js');
  jest.mocked(config.getConfigValue).mockImplementation(key=>key==='TASK_AUTOMATION_RULES'?[{id:'booking-review',name:'Feedback',kind:'booking_review',enabled:active,startDate:'2026-12-14',platforms:['airbnb'],productIds:[28],staffTypes:[],offsetDays:1,shiftTemplateIds:[7],shiftRoleSlugs:['manager'],instructions:'Feedback'}]:true);
  (listManagedWhatsAppTemplates as jest.Mock).mockResolvedValue([{metaTemplateId:'123',category:'MARKETING',status:'APPROVED',bookingSendSupported:true}]);
  const definition=normalizeRule({...raw,taskPlannerRuleId:'booking-review',bookingConsent:{confirmed:true,source:'Owner confirmed ticket consent covers next-day feedback requests.'}});
  if(!active) await expect(renderAutomation(definition,booking)).rejects.toThrow('feedback task rule is disabled');
  else {
    await expect(renderAutomation(definition,booking)).resolves.toMatchObject({payload:{consentConfirmed:true,bookingConsentOnly:true}});
    preference={opted_out_at:new Date().toISOString(),opted_in_at:null};
    await expect(renderAutomation(definition,booking)).rejects.toThrow('opted out');
  }
});
it.each(['preference', 'conversation'])('preserves a later opt-out in %s', async source => {
  const opted = { opted_in_at: '2026-12-01T10:00:00Z', opted_out_at: '2026-12-02T10:00:00Z' };
  if (source === 'preference') preference = opted; else conversation = opted;
  await expect(renderAutomation(normalizeRule({ ...raw, bookingConsent: consent }), booking)).rejects.toThrow('opted out');
});
it('passes recorded contact consent to the provider when no conversation exists yet', async () => {
  preference = { opted_in_at: '2026-12-01T10:00:00Z', opted_out_at: null };
  await expect(renderAutomation(normalizeRule(raw), booking)).resolves.toMatchObject({ payload: { consentConfirmed: true } });
});
it('rechecks opt-out immediately before a queued automation can send', async () => {
  const definition = normalizeRule({ ...raw, bookingConsent: consent });
  (rows as jest.Mock).mockImplementation(async (sql: string) => {
    if (sql.includes('message_automation_deliveries')) return [{ rule_id: 'rule', booking_id: 42, rule_version: 2, discovered_at: new Date().toISOString() }];
    if (sql.includes('message_automation_rules')) return [{ id: 'rule', enabled: true, version: 2, updated_by: 1, eligible_from: '2025-01-01T00:00:00Z', definition }];
    if (sql.includes('FROM bookings b')) return [{ ...booking, createdAt: '2026-12-01T00:00:00Z', experienceStartAt: new Date().toISOString() }];
    if (sql.includes('contact_preferences')) return [{ opted_out_at: new Date().toISOString(), opted_in_at: null }];
    return [];
  });
  await expect(guardAutomationDispatch('delivery', 'contact', 1)).rejects.toThrow('opted out');
});
