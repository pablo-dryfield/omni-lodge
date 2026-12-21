import axiosInstance from '../utils/axiosInstance';

export type CounterReconciliationChange = { channel: string; item: string; period: string; saved: number; current: number };
export type CounterReconciliationRow = {
  key: string; date: string; departureTime?: string | null; departureTimeZone?: string | null; productId: number | null; product: string; counterId: number | null;
  status: 'matched' | 'difference' | 'missing_counter' | 'review';
  pendingSync?: boolean;
  savedGuests: number; currentGuests: number; difference: number; bookingGuests: number;
  bookings?: Array<{ id: number; reference: string; platform: string; status: string; guests: number; updatedAt: string | null }>;
  changes: CounterReconciliationChange[]; warnings: string[]; fingerprint: string | null; syncError: string | null;
};
export type CounterReconciliationReport = {
  bulkLimit?: number;
  coverageWarnings?: string[];
  autoSync?: { enabled: boolean; intervalMinutes: number };
  reviewWindow?: { cutoffTime: string; timeZone: string; latestExperienceDate: string; includesToday: boolean };
  start: string; end: string; checkedAt: string; rows: CounterReconciliationRow[]; canReconcile: boolean;
  totals: { savedGuests: number; currentGuests: number; bookingGuests: number; difference: number;
    differences: number; missingCounters: number; reviewRequired: number };
  history: Array<{ id: number; counterId: number; actorId: number | null; at: string; reason: string;
    mode: 'manual' | 'automatic'; savedGuests: number; currentGuests: number }>;
};
export async function fetchCounterReconciliation(startDate: string, endDate: string, productTypeIds: number[], signal?: AbortSignal) {
  return (await axiosInstance.get<CounterReconciliationReport>('/bookings/counter-reconciliation', {
    params: { startDate, endDate, productTypeIds: productTypeIds.join(','), actionableOnly: true }, signal,
  })).data;
}
export async function applyCounterReconciliation(row: CounterReconciliationRow, reason: string) {
  return axiosInstance.post(`/bookings/counter-reconciliation/${row.counterId}`, { fingerprint: row.fingerprint, reason });
}

export async function applyBulkCounterReconciliation(rows: CounterReconciliationRow[], reason: string) {
  return (await axiosInstance.post<{ reconciled: number; batchId: string }>('/bookings/counter-reconciliation/bulk', {
    items: rows.map(row => ({ counterId: row.counterId, fingerprint: row.fingerprint })), reason,
  })).data;
}
