import axios from '../utils/axiosInstance';
export type AttributionRun = { id: string; trigger: string; started_at: string; finished_at: string | null; status: string; scanned: number; recovered: number; unresolved: number; error: string | null };
export type AttributionRecovery = { booking_id: number; field: string; recovered_value: string; recovered_at: string; run_id: string; evidence: { source: string; accountId: string; campaignId: string; adGroupId: string; adId: string; apiVersion: string; clickDate: string | null; labelBasis: string } };
export type AttributionReport = {
  config: { enabled: boolean; timezone: string; time: string; startedAt: string; attempts: number };
  bookings: Array<{ id: number; created_at: string; reconciliation_status: string | null; attempts: number | null; checked_at: string | null; message: string | null; missing_fields: string[] }>;
  total: number; page: number; pageSize: number; runs: AttributionRun[]; recoveries: AttributionRecovery[];
};
export const fetchAttributionReport = async (page: number): Promise<AttributionReport> => (await axios.get('/marketing/attribution', { params: { page } })).data;
export const runAttributionLookup = async (): Promise<{ status: string; scanned?: number; recovered?: number }> => (await axios.post('/marketing/attribution/run', {}, { timeout: 65000 })).data;
