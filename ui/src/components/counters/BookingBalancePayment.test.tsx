import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import BookingBalancePayment from "./BookingBalancePayment";
import QRCode from 'qrcode';
import { bookingBalanceApi, type BalanceState } from "../../api/bookingBalance";
jest.mock("../../api/bookingBalance", () => ({
  bookingBalanceApi: {
    quote: jest.fn(),
    cash: jest.fn(),
    card: jest.fn(),
    refresh: jest.fn(),
    cancel: jest.fn(),
  },
}));
jest.mock("qrcode", () => ({
  __esModule: true,
  default: {
    toDataURL: jest.fn().mockResolvedValue("data:image/png;base64,ZmFrZQ=="),
  },
}));
const api = bookingBalanceApi as jest.Mocked<typeof bookingBalanceApi>;
const quote = {
  guestQuantity: 1,
  targetGuests: 1,
  coveredGuests: 0,
  partySize: 3,
  amount: 30,
  fee: 0,
  total: 30,
  currency: "PLN",
};
const state: BalanceState = {
  bookingId: 51,
  cardEnabled: true,
  cash: quote,
  card: quote,
  quoteHash: "original-quote",
  paymentStatus: "unpaid",
  active: null,
  history: [],
  cashCollected: { guests: 0, amount: 0, currency: "PLN" },
  canCheckIn: false,
};
const pending: BalanceState = {
  ...state,
  active: {
    id: "payment-id",
    kind: "card",
    status: "pending",
    amount: 30,
    fee: 0,
    total: 30,
    currency: "PLN",
    guestQuantity: 1,
    checkoutUrl: "https://checkout.stripe.com/synthetic",
    paidAt: null,
    linkedBookingId: null,
    error: null,
    receipt: null,
  },
};
function show(onSettled = jest.fn()) {
  const client = new QueryClient({
    defaultOptions: {
      queries: { retry: false, gcTime: 0 },
      mutations: { retry: false },
    },
  });
  const view = render(
    <QueryClientProvider client={client}>
      <BookingBalancePayment
        bookingId={51}
        counterId={5}
        targetGuests={1}
        onSettled={onSettled}
      />
    </QueryClientProvider>,
  );
  return { client, onSettled, ...view };
}
beforeEach(() => {
  jest.clearAllMocks();
  api.quote.mockResolvedValue(state);
  let sequence=0;
  Object.defineProperty(window, "crypto", {
    configurable: true,
    value:{randomUUID:jest.fn(()=>`00000000-0000-4000-8000-${String(++sequence).padStart(12,'0')}`)},
  });
  (QRCode.toDataURL as jest.Mock).mockResolvedValue('data:image/png;base64,ZmFrZQ==');
});
it("keeps scanning/check-in blocked until Stripe payment is verified, and reuses a failed card request ID", async () => {
  api.card
    .mockRejectedValueOnce(new Error("Network interrupted"))
    .mockResolvedValueOnce(pending);
  api.refresh.mockResolvedValue({
    ...state,
    paymentStatus: "partial",
    canCheckIn: true,
  });
  const { onSettled } = show();
  fireEvent.click(
    await screen.findByRole("button", { name: "Pay by card · PLN 30.00" }),
  );
  expect(await screen.findByText("Network interrupted")).toBeInTheDocument();
  expect(onSettled).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Pay by card · PLN 30.00" }),
  );
  expect(
    await screen.findByAltText("Scan to pay the booking balance"),
  ).toBeInTheDocument();
  expect(api.card.mock.calls[0][1].requestId).toBe(
    api.card.mock.calls[1][1].requestId,
  );
  expect(api.card.mock.calls[1][1]).toMatchObject({
    counterId: 5,
    targetGuests: 1,
    quoteHash: "original-quote",
  });
  expect(
    screen.queryByRole("button", { name: /Cash received/ }),
  ).not.toBeInTheDocument();
  expect(onSettled).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Check payment" }));
  await waitFor(() => expect(onSettled).toHaveBeenCalledTimes(1));
  expect(onSettled).toHaveBeenCalledWith(
    expect.objectContaining({ canCheckIn: true, paymentStatus: "partial" }),
  );
  expect(api.cash).not.toHaveBeenCalled();
});
it("does not let an older quote replace a newly created pending card payment", async () => {
  let release: (value: BalanceState) => void = () => {};
  api.quote.mockResolvedValueOnce(state).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  api.card.mockResolvedValue(pending);
  const { client } = show();
  await screen.findByRole("button", { name: /Cash received/ });
  void client.refetchQueries({ queryKey: ["booking-balance"] });
  await waitFor(() => expect(api.quote).toHaveBeenCalledTimes(2));
  fireEvent.click(screen.getByRole("button", { name: /Pay by card/ }));
  await screen.findByRole("button", { name: "Check payment" });
  await act(async () => {
    release(state);
    await Promise.resolve();
  });
  expect(
    screen.getByRole("button", { name: "Check payment" }),
  ).toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: /Cash received/ }),
  ).not.toBeInTheDocument();
});
it("records cash only after explicit staff confirmation and passes back the saved cash totals", async () => {
  const received = {
    ...state,
    paymentStatus: "partial",
    canCheckIn: true,
    cashCollected: { guests: 1, amount: 30, currency: "PLN" },
  };
  api.cash.mockResolvedValue(received);
  const { onSettled } = show();
  await screen.findByRole("button", { name: "Cash received · PLN 30.00" });
  expect(api.cash).not.toHaveBeenCalled();
  fireEvent.click(
    screen.getByRole("button", { name: "Cash received · PLN 30.00" }),
  );
  await waitFor(() => expect(onSettled).toHaveBeenCalledWith(received));
  expect(api.card).not.toHaveBeenCalled();
});
