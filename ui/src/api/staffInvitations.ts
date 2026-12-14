import axios from '../utils/axiosInstance';
export type StaffInviteSettings = {
  enabled: boolean; startDate: string | null; daysAfterArrival: number; sendTime: string;
  timeZone: string; staffTypes: string[]; templateId: string | null;
  staffConsent?: { confirmed: true; source: string };
  groups: Array<{ id: string; name: string; url: string }>;
};
export type StaffInviteData = { canConfigure: boolean; settings?: StaffInviteSettings; body?: string; hasMore?: boolean;
  history?: Array<{ id: string; user_id: number | null; firstName: string | null; lastName: string | null;
    arrival_date: string; due_at: string; status: string; last_error: string | null; conversation_id: string | null }> };
const base = '/message-center/staff-invitations';
export const staffInvitesApi = {
  read: async (offset = 0) => (await axios.get<StaffInviteData>(base, { params: { offset } })).data,
  save: async (settings: StaffInviteSettings) => (await axios.put<{ settings: StaffInviteSettings; body: string }>(base, { settings })).data,
  submitTemplate: async (settings: StaffInviteSettings,password:string) => (await axios.post<{ templateId: string; status: string }>(`${base}/template`, { settings,password })).data,
};
