import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import HttpError from '../errors/HttpError.js';
import { parseWhatsAppGroups } from '../services/messageCenter/whatsappGroupPolicy.js';
dayjs.extend(utc);
dayjs.extend(timezone);

export const STAFF_WHATSAPP_INVITES_KEY = 'MESSAGE_CENTER_STAFF_WHATSAPP_INVITES';
export const STAFF_INVITE_TYPES = ['volunteer', 'long_term', 'assistant_manager', 'manager', 'guide'] as const;
export type StaffInviteSettings = {
  enabled: boolean; startDate: string | null; daysAfterArrival: number; sendTime: string;
  timeZone: string; staffTypes: string[]; templateId: string | null;
  staffConsent?: { confirmed: true; source: string };
  groups: Array<{ id: string; name: string; url: string }>;
};
export const DEFAULT_STAFF_INVITES: StaffInviteSettings = {
  enabled: false, startDate: null, daysAfterArrival: 1, sendTime: '12:00',
  timeZone: 'Europe/Warsaw', staffTypes: [...STAFF_INVITE_TYPES], templateId: null, groups: [],
};
const fail = (message: string): never => { throw new HttpError(400, message); };
export function validStaffInviteDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
}
export function staffInviteBody(settings: Pick<StaffInviteSettings, 'groups'>): string {
  return ['Welcome to KTK! Please join our team WhatsApp groups:', '',
    ...settings.groups.flatMap(group => [group.name, group.url, '']),
    'Please keep staff group invitations within the team.'].join('\n').trim();
}
export function parseStaffInviteSettings(raw: unknown): StaffInviteSettings {
  let value = raw;
  if (typeof raw === 'string') { try { value = JSON.parse(raw); } catch { return fail('Staff invitations must be valid JSON.'); } }
  if (value == null) return { ...DEFAULT_STAFF_INVITES, groups: [], staffTypes: [...STAFF_INVITE_TYPES] };
  if (typeof value !== 'object' || Array.isArray(value)) return fail('Use a staff invitation configuration object.');
  const v = value as Record<string, unknown>;
  if (typeof v.enabled !== 'boolean') return fail('Choose whether staff invitations are enabled.');
  const startDate = v.startDate == null || v.startDate === '' ? null : v.startDate;
  if (startDate !== null && !validStaffInviteDate(startDate)) return fail('Choose a valid earliest staff arrival date.');
  if (!Number.isInteger(v.daysAfterArrival) || Number(v.daysAfterArrival) < 0 || Number(v.daysAfterArrival) > 90)
    return fail('Days after arrival must be between 0 and 90.');
  if (typeof v.sendTime !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(v.sendTime)) return fail('Use a sending time in HH:mm format.');
  if (typeof v.timeZone !== 'string') return fail('Choose a timezone.');
  try { new Intl.DateTimeFormat('en', { timeZone: v.timeZone }).format(); } catch { return fail('Choose a valid timezone.'); }
  if (!Array.isArray(v.staffTypes) || !v.staffTypes.length || v.staffTypes.some(x => !(STAFF_INVITE_TYPES as readonly unknown[]).includes(x)))
    return fail('Select eligible staff types.');
  const groups = parseWhatsAppGroups({ groups: v.groups, weekdays: {}, products: {} }).groups;
  if (groups.length > 20 || new Set(groups.map(g => g.url)).size !== groups.length) return fail('Use up to 20 different staff groups.');
  const templateId = v.templateId == null || v.templateId === '' ? null : String(v.templateId);
  if (templateId && !/^[1-9]\d{0,30}$/.test(templateId)) return fail('Select a saved WhatsApp template.');
  const settings: StaffInviteSettings = { enabled: v.enabled, startDate: startDate as string | null,
    daysAfterArrival: Number(v.daysAfterArrival), sendTime: v.sendTime, timeZone: v.timeZone,
    staffTypes: [...new Set(v.staffTypes as string[])], templateId, groups };
  if (v.staffConsent !== undefined) {
    const c = v.staffConsent as Record<string, unknown> | null;
    if (!c || Array.isArray(c) || c.confirmed !== true || typeof c.source !== 'string' || !c.source.trim() || c.source.length > 1000)
      return fail('Record the source of staff consent for onboarding WhatsApp messages.');
    settings.staffConsent = { confirmed: true, source: c.source.trim() };
  }
  if (Array.from(staffInviteBody(settings)).length > 1024) return fail('The invitation message exceeds Meta\'s 1,024-character body limit. Shorten group names or split the workflow.');
  if (settings.enabled && (!settings.startDate || !templateId || !groups.length)) return fail('Enabled staff invitations need an arrival start date, groups and a saved template.');
  return settings;
}
export function staffInviteDueAt(arrivalDate: string, settings: StaffInviteSettings): Date {
  if (!validStaffInviteDate(arrivalDate)) return fail('Staff arrival date is invalid.');
  // Calendar days first, then construct the local time. A DST change must not shift noon.
  const date = dayjs.utc(arrivalDate).add(settings.daysAfterArrival, 'day').format('YYYY-MM-DD');
  return dayjs.tz(`${date} ${settings.sendTime}`, settings.timeZone).toDate();
}
