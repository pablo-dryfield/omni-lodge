import axios from "../utils/axiosInstance";
export type PriorCash = { guests: number; amount: number; currency: string };
export type BalanceInput = {
  counterId: number;
  targetGuests: number;
  priorCash?: PriorCash;
  quoteHash?: string;
  requestId?: string;
};
export type BalanceQuote = {
  guestQuantity: number;
  targetGuests: number;
  coveredGuests: number;
  partySize: number;
  amount: number;
  fee: number;
  total: number;
  currency: string;
};
export type BalanceReceipt = {
  id: string;
  kind: string;
  status: string;
  amount: number;
  fee: number;
  total: number;
  currency: string;
  guestQuantity: number;
  checkoutUrl: string | null;
  paidAt: string | null;
  linkedBookingId: number | null;
  error: string | null;
  receipt: {
    brand?: string | null;
    last4?: string | null;
    paymentIntentId?: string;
    refundedAmount?: number;
  } | null;
};
export type BalanceState = {
  bookingId: number;
  blockedReason?: string | null;
  cardEnabled: boolean;
  cash: BalanceQuote;
  card: BalanceQuote;
  quoteHash: string;
  paymentStatus: string;
  active: BalanceReceipt | null;
  history: BalanceReceipt[];
  cashCollected: PriorCash;
  canCheckIn: boolean;
};
const action = async (id: number, name: string, input: BalanceInput) =>
  (await axios.post<BalanceState>(`/bookings/${id}/balance/${name}`, input))
    .data;
export const bookingBalanceApi = {
  quote: (id: number, input: BalanceInput) => action(id, "quote", input),
  cash: (id: number, input: BalanceInput) => action(id, "cash", input),
  card: (id: number, input: BalanceInput) => action(id, "card", input),
  refresh: (id: number, input: BalanceInput) => action(id, "refresh", input),
  cancel: (id: number, input: BalanceInput) => action(id, "cancel-card", input),
  history: async (id: number) =>
    (
      await axios.get<{ bookingId: number; collections: BalanceReceipt[]; paymentSummary?: {externalDeposit:number|null;receivedHere:number;recordedCustomerPayments:number|null} }>(
        `/bookings/${id}/balance/history`,
      )
    ).data,
};
