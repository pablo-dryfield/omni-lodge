import axiosInstance from '../utils/axiosInstance';
import type { OriginRule } from '../utils/bookingOriginReport';

export type BookingOriginRulesResponse = { rules: OriginRule[]; configKey: string; canManage: boolean };
export async function fetchBookingOriginRules(signal?: AbortSignal): Promise<BookingOriginRulesResponse> {
  return (await axiosInstance.get<BookingOriginRulesResponse>('/bookings/origin-rules', { signal })).data;
}
