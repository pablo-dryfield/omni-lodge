import { parsePhoneNumberFromString } from 'libphonenumber-js';
import { randomUUID } from 'node:crypto';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import { STAFF_WHATSAPP_INVITES_KEY, parseStaffInviteSettings, staffInviteBody, staffInviteDueAt, type StaffInviteSettings } from '../../config/staffWhatsAppInvites.js';
import { getConfigValue, getConfigValueActor, refreshConfigCacheKeys, updateConfigValue } from '../configService.js';
import { createManagedWhatsAppTemplate, listManagedWhatsAppTemplates, previewManagedWhatsAppTemplate } from '../whatsappTemplateManagementService.js';
import { assertMessageAccess, requestForActor } from './access.js';
import { contactKey, normalizeAddress, payloadHash, seal } from './policy.js';
import { rows } from './store.js';
import { whatsappAccount } from './whatsapp.js';
import type { DispatchPayload } from './types.js';

type StaffSource = { id: number; first_name: string; last_name: string; phone: string | null; arrival_date: string;
  approved: boolean; status: boolean; staff_type: string; staff_active: boolean; approval_key: string };
type Invitation = { id: string; subject_key: string; user_id: number | null; arrival_date: string; due_at: string;
  status: string; config_hash: string; campaign_id: string | null };
const sourceSql = `SELECT u.id,u."firstName" first_name,u."lastName" last_name,u.phone,u.arrival_date::text,
  u.approved,u.status,p.staff_type::text,p.active staff_active,
  COALESCE((SELECT a.id::text FROM task_automation_approvals a WHERE a.user_id=u.id ORDER BY a.approved_at DESC,a.id DESC LIMIT 1),'account') approval_key
  FROM users u JOIN staff_profiles p ON p.user_id=u.id`;
const subjectKey = (s: StaffSource) => `staff:${s.id}:approval:${s.approval_key}`;
const terminal = ['sent', 'delivered', 'read', 'failed', 'unknown', 'cancelled'];
export const canConfigureStaffInvites = (req: AuthenticatedRequest) =>
  ['admin', 'administrator', 'owner'].includes((req.authContext?.roleSlug ?? '').toLowerCase());
function admin(req: AuthenticatedRequest) {
  if (!canConfigureStaffInvites(req)) throw new HttpError(403, 'Only administrators and owners can configure staff invitations.');
}
async function configuration() {
  await refreshConfigCacheKeys([STAFF_WHATSAPP_INVITES_KEY, 'MESSAGE_CENTER_ENABLED', 'MESSAGE_AUTOMATION_ENABLED']);
  const settings = parseStaffInviteSettings(getConfigValue(STAFF_WHATSAPP_INVITES_KEY));
  const actorId = getConfigValueActor(STAFF_WHATSAPP_INVITES_KEY);
  return { settings, actorId, hash: payloadHash({ settings, actorId }) };
}
export function eligibleStaffInvite(s: StaffSource | undefined, settings: StaffInviteSettings): s is StaffSource {
  return !!s && s.approved === true && s.status === true && s.staff_active === true
    && settings.staffTypes.includes(s.staff_type) && !!settings.startDate && !!s.arrival_date && s.arrival_date >= settings.startDate;
}
async function templatePreview(settings: StaffInviteSettings, requireApproved = true) {
  const template = (await listManagedWhatsAppTemplates()).find(t => t.metaTemplateId === settings.templateId);
  if (!template || (requireApproved && template.status !== 'APPROVED')) throw new HttpError(409, 'The staff invitation template is missing or awaiting Meta approval.');
  if (template.name !== `ktk_staff_groups_${payloadHash(staffInviteBody(settings)).slice(0, 12)}`)
    throw new HttpError(409, 'Choose the dedicated staff invitation template submitted for these groups.');
  if (!['UTILITY','MARKETING'].includes(template.category)) throw new HttpError(409, 'Choose an approved messaging template for staff onboarding.');
  const preview = await previewManagedWhatsAppTemplate({ metaTemplateId: settings.templateId });
  if (preview.body !== staffInviteBody(settings) || preview.missingVariables.length || !preview.sendSupported)
    throw new HttpError(409, 'The staff template does not match these group invitations. Submit the updated invitation template.');
  return { template, preview };
}
async function recipientPayload(settings: StaffInviteSettings, s: StaffSource, id: string) {
  const supplied = normalizeAddress('whatsapp', s.phone);
  if (!supplied) throw new HttpError(409, 'Save a valid staff phone number starting with + and its country code.');
  // Canonical country-code formatting may remove a national trunk zero (for example +886 09...).
  // Check consent on both forms so normalization can never bypass an existing opt-out.
  const address = parsePhoneNumberFromString(supplied)?.number ?? supplied;
  const keys = [...new Set([supplied, address].map((value) => contactKey('whatsapp', value)))], account = whatsappAccount();
  const preferences = await rows<{ opted_in_at: string | null; opted_out_at: string | null }>(
    "SELECT opted_in_at,opted_out_at FROM message_center_contact_preferences WHERE channel='whatsapp' AND contact_key IN (:keys)", { keys });
  const conversations = await rows<{ opted_in_at: string | null; opted_out_at: string | null }>(
    "SELECT opted_in_at,opted_out_at FROM message_center_conversations WHERE channel='whatsapp' AND account_key=:account AND contact_key IN (:keys)", { account, keys });
  const opted = (value: { opted_in_at: string | null; opted_out_at: string | null } | undefined) => !!value?.opted_in_at && (!value.opted_out_at || Date.parse(value.opted_in_at) > Date.parse(value.opted_out_at));
  const consent = [...preferences, ...conversations];
  if (consent.some((value) => value.opted_out_at && !opted(value)))
    throw new HttpError(409, 'This staff member opted out of WhatsApp messages.');
  if (!consent.some(opted) && !settings.staffConsent) throw new HttpError(409, 'WhatsApp opt-in has not been recorded for this staff member.');
  await templatePreview(settings);
  return { address, account, payload: { text: staffInviteBody(settings), subject: '', mode: 'new',
    templateId: settings.templateId!, consentConfirmed: true, bookingConsentOnly: true, staffInviteDeliveryId: id } as DispatchPayload };
}
export async function staffInvitationSettings(req: AuthenticatedRequest, offset = 0) {
  if (!canConfigureStaffInvites(req)) return { canConfigure: false };
  const { settings } = await configuration();
  const history = await rows(`SELECT i.id,i.user_id,u."firstName",u."lastName",i.arrival_date,i.due_at,
    COALESCE(r.status,i.status) status,COALESCE(r.last_error,i.last_error) last_error,r.conversation_id
    FROM staff_whatsapp_invitations i LEFT JOIN users u ON u.id=i.user_id
    LEFT JOIN message_center_recipients r ON r.campaign_id=i.campaign_id
    ORDER BY i.due_at DESC,i.id DESC LIMIT 26 OFFSET :offset`, { offset });
  return { canConfigure: true, settings, body: staffInviteBody(settings), history: history.slice(0, 25), hasMore: history.length > 25 };
}
export async function saveStaffInvitationSettings(req: AuthenticatedRequest) {
  admin(req);
  const settings = parseStaffInviteSettings(req.body.settings);
  if (settings.enabled) { await assertMessageAccess(req, 'create'); await templatePreview(settings); }
  await updateConfigValue({ key: STAFF_WHATSAPP_INVITES_KEY, value: settings, actorId: req.authContext!.id,
    reason: 'Staff WhatsApp group invitation configuration' });
  return { settings, body: staffInviteBody(settings) };
}
export async function submitStaffInvitationTemplate(req: AuthenticatedRequest) {
  admin(req);
  const settings = parseStaffInviteSettings({ ...req.body.settings, enabled: false });
  if (!settings.groups.length) throw new HttpError(400, 'Add the staff group invitations first.');
  // Links are static in this dedicated template, so customer booking variables can never reveal them.
  const name = `ktk_staff_groups_${payloadHash(staffInviteBody(settings)).slice(0, 12)}`;
  const existing = (await listManagedWhatsAppTemplates()).find(t => t.name === name && t.language === 'en_US');
  const template = existing ?? await createManagedWhatsAppTemplate({ name, language: 'en_US', category: 'UTILITY', parameterFormat: 'POSITIONAL',
    components: [{ type: 'BODY', text: staffInviteBody(settings) }], bookingBindings: {}, deliveryConfig: {} }, req.authContext!.id);
  return { templateId: template.metaTemplateId, status: template.status };
}
export async function guardStaffInvitationDispatch(id: string, expectedKey: string, actorId: number) {
  const { settings, hash, actorId: owner } = await configuration();
  if (!settings.enabled || getConfigValue('MESSAGE_CENTER_ENABLED') !== true || getConfigValue('MESSAGE_AUTOMATION_ENABLED') !== true)
    throw new HttpError(409, 'Staff invitations are paused.');
  const [invitation] = await rows<Invitation>('SELECT * FROM staff_whatsapp_invitations WHERE id=:id', { id });
    if (!invitation || !['queued','sending'].includes(invitation.status) || invitation.config_hash !== hash || owner !== actorId || !invitation.user_id)
    throw new HttpError(409, 'The staff invitation configuration or account changed.');
  const req = await requestForActor(actorId);
  admin(req); await assertMessageAccess(req, 'create');
  const [staff] = await rows<StaffSource>(sourceSql + ' WHERE u.id=:id', { id: invitation.user_id });
  if (!eligibleStaffInvite(staff, settings) || subjectKey(staff) !== invitation.subject_key)
    throw new HttpError(409, 'This is no longer an active approved staff arrival.');
  const due = staffInviteDueAt(staff.arrival_date, settings);
  if (due.toISOString() !== new Date(invitation.due_at).toISOString() || due.getTime() > Date.now())
    throw new HttpError(409, 'The staff arrival or sending time changed.');
  const rendered = await recipientPayload(settings, staff, id);
  if (contactKey('whatsapp', rendered.address) !== expectedKey) throw new HttpError(409, 'The staff phone number changed.');
  return rendered.payload;
}
let lastEvaluation = 0;
export async function processStaffInvitations() {
  if (process.env.DISABLE_BACKGROUND_JOBS === 'true' || process.env.DISABLE_OUTBOUND_MESSAGES === 'true') return;
  await refreshConfigCacheKeys(['MESSAGE_AUTOMATION_INTERVAL_SECONDS', 'MESSAGE_AUTOMATION_SCAN_BATCH', 'MESSAGE_AUTOMATION_WORK_SECONDS']);
  if (Date.now() - lastEvaluation < Number(getConfigValue('MESSAGE_AUTOMATION_INTERVAL_SECONDS') ?? 60) * 1000) return;
  lastEvaluation = Date.now();
  const { settings, hash, actorId } = await configuration();
  if (!settings.enabled || getConfigValue('MESSAGE_CENTER_ENABLED') !== true || getConfigValue('MESSAGE_AUTOMATION_ENABLED') !== true || !actorId) return;
  const req = await requestForActor(actorId);
  admin(req); await assertMessageAccess(req, 'create');
  // A deleted/expired conversation must not erase the durable deduplication receipt.
  await rows(`UPDATE staff_whatsapp_invitations i SET status=CASE WHEN r.status='skipped' THEN 'blocked' ELSE r.status END,
    last_error=r.last_error,campaign_id=CASE WHEN r.status='skipped' THEN NULL ELSE i.campaign_id END,updated_at=now()
    FROM message_center_recipients r WHERE r.campaign_id=i.campaign_id AND i.status IN ('queued','sending')
    AND r.status IN ('sent','delivered','read','failed','unknown','skipped','cancelled') RETURNING i.id`);
  const staff = await rows<StaffSource>(sourceSql + ` WHERE u.approved=true AND u.status=true AND p.active=true
    AND u.arrival_date>=CAST(:start AS date) AND u.arrival_date<=(now() AT TIME ZONE :zone)::date AND p.staff_type::text IN (:types)
    AND NOT EXISTS(SELECT 1 FROM staff_whatsapp_invitations i WHERE i.user_id=u.id AND i.subject_key='staff:'||u.id||':approval:'||
      COALESCE((SELECT a.id::text FROM task_automation_approvals a WHERE a.user_id=u.id ORDER BY a.approved_at DESC,a.id DESC LIMIT 1),'account')
      AND (i.campaign_id IS NOT NULL OR i.status IN ('sent','delivered','read','failed','unknown','cancelled')))
    ORDER BY COALESCE((SELECT min(i.updated_at) FROM staff_whatsapp_invitations i WHERE i.user_id=u.id),'epoch'::timestamptz),u.id LIMIT :limit`,
  { start: settings.startDate, zone: settings.timeZone, types: settings.staffTypes, limit: Number(getConfigValue('MESSAGE_AUTOMATION_SCAN_BATCH') ?? 250) });
  const deadline = Date.now() + Number(getConfigValue('MESSAGE_AUTOMATION_WORK_SECONDS') ?? 10) * 1000;
  for (const s of staff) {
    if (Date.now() >= deadline) break;
    await sequelize.transaction(async transaction => {
    await rows("SELECT pg_advisory_xact_lock(hashtext('staff-whatsapp-invitation'),:id)", { id: s.id }, transaction);
    const key = subjectKey(s), due = staffInviteDueAt(s.arrival_date, settings);
    let [item] = await rows<Invitation>('SELECT * FROM staff_whatsapp_invitations WHERE subject_key=:key FOR UPDATE', { key }, transaction);
    if (item?.campaign_id || item && terminal.includes(item.status)) return;
    const id = item?.id ?? randomUUID();
    if (!item) {
      await rows(`INSERT INTO staff_whatsapp_invitations(id,subject_key,user_id,arrival_date,due_at,status,config_hash)
        VALUES(:id,:key,:user,:arrival,:due,'scheduled',:hash) RETURNING id`, { id, key, user: s.id, arrival: s.arrival_date, due, hash }, transaction);
      item = { id, subject_key: key, user_id: s.id, arrival_date: s.arrival_date, due_at: due.toISOString(), status: 'scheduled', config_hash: hash, campaign_id: null };
    }
    await rows("UPDATE staff_whatsapp_invitations SET arrival_date=:arrival,due_at=:due,config_hash=:hash,status='scheduled',last_error=NULL,updated_at=now() WHERE id=:id RETURNING id",
      { id, arrival: s.arrival_date, due, hash }, transaction);
    if (due.getTime() > Date.now()) return;
    let rendered: Awaited<ReturnType<typeof recipientPayload>>;
    try { rendered = await recipientPayload(settings, s, id); }
    catch (error) {
      if (!(error instanceof HttpError)) throw error;
      await rows("UPDATE staff_whatsapp_invitations SET status='blocked',last_error=:error,updated_at=now() WHERE id=:id RETURNING id",
        { id, error: error.message.slice(0, 500) }, transaction); return;
    }
    const campaign = randomUUID();
    await rows(`INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,criteria,payload_encrypted,request_hash,status,created_by)
      VALUES(:id,'Staff group invitations','whatsapp',:account,'individual','{}',CAST(:payload AS jsonb),:hash,'queued',:actor) RETURNING id`,
    // Keep an empty server-only queue marker. An older release without the staff
    // guard cannot reconstruct this message and therefore cannot send its links.
    { id: campaign, account: rendered.account, payload: seal({staffInviteDeliveryId:id,text:'',subject:'',mode:'new'}), hash: payloadHash({ id, hash }), actor: actorId }, transaction);
    await rows(`INSERT INTO message_center_recipients(id,campaign_id,contact_key,address_encrypted,display_name,booking_ids,status)
      VALUES(:id,:campaign,:key,CAST(:address AS jsonb),:name,'{}','queued') RETURNING id`,
    { id: randomUUID(), campaign, key: contactKey('whatsapp', rendered.address), address: seal(rendered.address), name: [s.first_name, s.last_name].filter(Boolean).join(' ') }, transaction);
    await rows("UPDATE staff_whatsapp_invitations SET status='queued',campaign_id=:campaign,updated_at=now() WHERE id=:id RETURNING id", { id, campaign }, transaction);
  });
  }
}
