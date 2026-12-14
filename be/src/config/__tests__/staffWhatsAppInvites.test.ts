import { DEFAULT_STAFF_INVITES, parseStaffInviteSettings, staffInviteBody, staffInviteDueAt } from '../staffWhatsAppInvites';
const groups = Array.from({ length: 9 }, (_, i) => ({ id: 'group-' + i, name: ['KTK Promotion','KTK General Chat','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday'][i], url: 'https://chat.whatsapp.com/ExampleStaffGroup' + i }));
it('defaults to next-day noon, disabled, with no private groups in source defaults', () => {
  expect(parseStaffInviteSettings(null)).toMatchObject({ enabled: false, daysAfterArrival: 1, sendTime: '12:00', groups: [] });
});
it('fits two staff groups plus all seven weekdays without buttons or booking variables', () => {
  const c = parseStaffInviteSettings({ ...DEFAULT_STAFF_INVITES, groups });
  const body = staffInviteBody(c);
  expect(body).toContain('KTK Promotion'); expect(body).toContain('Sunday');
  expect(Array.from(body).length).toBeLessThanOrEqual(1024); expect(body).not.toContain('{{');
});
it.each(['https://example.com/invite','http://chat.whatsapp.com/abcdefghijk','https://chat.whatsapp.com.evil.test/abcdefghijk'])('rejects non-WhatsApp invites %s', url => {
  expect(() => parseStaffInviteSettings({ ...DEFAULT_STAFF_INVITES, groups: [{ ...groups[0], url }] })).toThrow();
});
it('requires explicit date, groups and template before enabling; rejects invalid dates and duplicate invites', () => {
  expect(() => parseStaffInviteSettings({ ...DEFAULT_STAFF_INVITES, enabled: true })).toThrow();
  expect(() => parseStaffInviteSettings({ ...DEFAULT_STAFF_INVITES, startDate: '2026-02-30' })).toThrow();
  expect(() => parseStaffInviteSettings({ ...DEFAULT_STAFF_INVITES, groups: [groups[0], { ...groups[0], id: 'other' }] })).toThrow();
});
it.each([['2027-03-27','2027-03-28T10:00:00.000Z'],['2027-10-30','2027-10-31T11:00:00.000Z'],['2026-12-31','2027-01-01T11:00:00.000Z']])('keeps next-day local noon across DST and year boundaries %s', (date, expected) => {
  expect(staffInviteDueAt(date, DEFAULT_STAFF_INVITES).toISOString()).toBe(expected);
});
