import type { ReactNode } from "react";
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, useLocation } from "react-router-dom";
import PaymentLinksPage from "./PaymentLinksPage";

const mockGet = jest.fn();
const mockPost = jest.fn();
const mockPatch = jest.fn();
const fullPermissions = {
  ready: true,
  loading: false,
  canView: true,
  canCreate: true,
  canUpdate: true,
  canDelete: true,
};
let mockBookingPermissions = { ...fullPermissions };
let mockBankTransferPermissions = { ...fullPermissions };

class TestResizeObserver implements ResizeObserver {
  observe(_target: Element): void {}
  unobserve(_target: Element): void {}
  disconnect(): void {}
}

global.ResizeObserver = TestResizeObserver;

jest.mock("../utils/axiosInstance", () => ({
  __esModule: true,
  default: {
    get: (...args: unknown[]) => mockGet(...args),
    post: (...args: unknown[]) => mockPost(...args),
    patch: (...args: unknown[]) => mockPatch(...args),
  },
}));

jest.mock("../components/access/PageAccessGuard", () => ({
  PageAccessGuard: ({ children }: { children: ReactNode }) => children,
}));

jest.mock("../hooks/useModuleAccess", () => ({
  useModuleAccess: (moduleSlug: string) => (
    moduleSlug === "bank-transfer-booking-management"
      ? mockBankTransferPermissions
      : mockBookingPermissions
  ),
}));

jest.mock("../store/hooks", () => ({ useAppSelector: (selector: (state: unknown) => unknown) => selector({ session: { roleSlug: "admin" } }) }));

const awaitingOrder = {
  publicId: "1a4f62ba-a79a-4af0-a6d4-9623a60cd775",
  status: "awaiting_transfer" as const,
  paymentStatus: "unpaid",
  paymentReference: "KTK-BT-000041",
  receivedPaymentReference: null,
  paymentDueAt: null,
  paymentNote: null,
  total: 240,
  currency: "PLN",
  customer: {
    fullName: "Ada Guest",
    email: "ada@example.com",
    phoneCountry: "PL",
    phone: "500600700",
  },
  items: [{
    productName: "Pub Crawl",
    quantity: 2,
    experienceDate: "2026-09-12",
    experienceTime: "21:00",
    addons: [],
    options: { participants: { men: 1, women: 1 } },
  }],
  createdBy: { id: 7, fullName: "Jamie Manager" },
  receivedBy: null,
  createdAt: "2026-09-07T10:00:00.000Z",
  paidAt: null,
  customerEmailSentAt: null,
  internalEmailSentAt: null,
  confirmationEmailComplete: false,
  notificationPreferences: {
    customerConfirmation: true,
    internalConfirmation: true,
  },
  bankTransferInstructionsEmailSentAt: "2026-09-07T10:01:00.000Z",
  bankTransferCancellationEmailSentAt: null,
  cancellationReason: null,
  cancelledAt: null,
};

const paymentReceivedOrder = {
  ...awaitingOrder,
  status: "payment_received" as const,
  paymentStatus: "paid",
  receivedPaymentReference: "BANK-8841",
  paymentNote: "Visible in PLN account",
  receivedBy: { id: 8, fullName: "Pablo Cabrera" },
  paidAt: "2026-09-07T11:00:00.000Z",
  customerEmailSentAt: "2026-09-07T11:01:00.000Z",
  internalEmailSentAt: "2026-09-07T11:01:00.000Z",
  confirmationEmailComplete: true,
};

let listedBankTransferOrders: unknown[] = [awaitingOrder];

const bankTransferAccount = {
  id: 4,
  name: "ING PLN",
  type: "bank",
  currency: "PLN",
  accountHolderName: "David Powe-Bowman",
  accountNumber: "PL19105014451000009773406781",
  swiftCode: "INGBPLPW",
  bankName: "ING Bank Śląski S.A.",
  instructions: null,
};

const LocationProbe = () => {
  const location = useLocation();
  return <output data-testid="location-search">{location.search}</output>;
};

const renderPage = (entry = "/bookings/payment-links?tab=bank-transfers") => render(
  <MemoryRouter initialEntries={[entry]}>
    <MantineProvider>
      <PaymentLinksPage />
      <LocationProbe />
    </MantineProvider>
  </MemoryRouter>,
);

describe("PaymentLinksPage bank transfer bookings", () => {
  beforeEach(() => {
    mockBookingPermissions = { ...fullPermissions };
    mockBankTransferPermissions = { ...fullPermissions };
    mockGet.mockReset();
    mockPost.mockReset();
    mockPatch.mockReset();
    listedBankTransferOrders = [awaitingOrder];
    mockGet.mockImplementation((url: string) => {
      if (url === "/storefront/products") return Promise.resolve({ data: { products: [] } });
      if (url === "/storefront-bank-transfer-orders/catalog") {
        return Promise.resolve({ data: { products: [], bankTransferAccounts: [bankTransferAccount] } });
      }
      if (url === "/storefront-saved-carts") return Promise.resolve({ data: { data: [] } });
      if (url === "/storefront-ongoing-carts") return Promise.resolve({ data: {
        data: [], pagination: { page: 1, pageSize: 25, total: 0, totalPages: 1 },
        summary: { total: 0, checkoutStarted: 0, recoverySent: 0, recoveryOpened: 0 },
        filters: { products: [], countries: [], currencies: [] },
      } });
      if (url === "/storefront-ongoing-carts/recovered") return Promise.resolve({ data: { data: [] } });
      if (url === "/storefront-bank-transfer-orders") {
        return Promise.resolve({ data: { data: listedBankTransferOrders } });
      }
      return Promise.reject(new Error(`Unexpected GET ${url}`));
    });
    Object.defineProperty(window, "matchMedia", {
      writable: true,
      value: jest.fn().mockImplementation((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: jest.fn(),
        removeListener: jest.fn(),
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
        dispatchEvent: jest.fn(),
      })),
    });
  });

  it("loads only the requested ongoing page without fetching unrelated tabs and catalogs", async () => {
    renderPage("/bookings/payment-links?tab=ongoing");
    // The lazily loaded panel can take longer than the default 1s on a cold full-suite worker.
    expect(await screen.findByText("No ongoing carts", {}, { timeout: 5000 })).toBeInTheDocument();
    expect(mockGet).toHaveBeenCalledWith("/storefront-ongoing-carts", expect.objectContaining({ params: expect.objectContaining({ page: 1, pageSize: "25" }) }));
    expect(mockGet.mock.calls.map(call => call[0])).toEqual(["/storefront-ongoing-carts"]);
  });

  it("offers manual pricing on prepared links and sends it to preview and creation", async () => {
    mockGet.mockImplementation((url: string) => {
      if (url === "/storefront/products") return Promise.resolve({ data: { products: [{
        id: 28, slug: "pub-crawl-28", name: "Pub Crawl", price: { amount: 120, currency: "PLN" },
        config: { participantMode: "quantity", dateRequired: false, timeMode: "fixed", defaultStartTime: "21:00" }, addons: [],
      }] } });
      if (url === "/storefront-saved-carts") return Promise.resolve({ data: { data: [] } });
      return Promise.reject(new Error(`Unexpected GET ${url}`));
    });
    mockPost.mockImplementation((url: string) => Promise.resolve({ data: url.endsWith("/preview")
      ? { quote: { currency: "PLN", subtotal: 100, addonTotal: 0, discountTotal: 0, total: 100, items: [] } }
      : { data: { publicId: "prepared", quote: { items: [] } } } }));
    renderPage("/bookings/payment-links?tab=prepared");
    const newLink = (await screen.findAllByRole("button", { name: "New payment link" }))[0];
    await waitFor(() => expect(newLink).toBeEnabled());
    fireEvent.click(newLink);
    const dialog = await screen.findByRole("dialog", { name: "Create payment link" });
    const productInput = within(dialog).getByLabelText("Product");
    fireEvent.click(productInput);
    // Mantine's Modal marks this Select portal aria-hidden in jsdom; browser review covers real visibility.
    fireEvent.click(await screen.findByRole("option", { name: "Pub Crawl", hidden: true }));
    expect(productInput).toHaveValue("Pub Crawl");
    fireEvent.change(within(dialog).getByLabelText(/Manual amount before discounts/), { target: { value: "100" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review total" }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith("/storefront-saved-carts/preview",
      expect.objectContaining({ amountBeforeDiscountOverride: 100 })));
    fireEvent.click(within(dialog).getByRole("button", { name: "Create and copy link" }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith("/storefront-saved-carts",
      expect.objectContaining({ amountBeforeDiscountOverride: 100 })));
  });

  it("keeps earlier payment credit separate from discounts and submits the chosen new principal", async () => {
    const original = { id: 101, reference: "BR-SYNTHETIC", platform: "viator", product: "NYE Pub Crawl",
      date: "2030-12-31", startAt: "2030-12-31T20:00:00Z", guests: 2, status: "confirmed", paymentStatus: "paid",
      currency: "PLN", recordedValue: 213, recordedCommission: 87,
      customer: { fullName: "Synthetic Guest", email: "synthetic@example.invalid", phone: "", phoneCountry: "PL" } };
    mockGet.mockImplementation((url: string) => Promise.resolve({ data: url.endsWith("upgrade-bookings") ? { data: [original] }
      : url === "/storefront/products" ? { products: [{ id: 32, slug: "nye-pub-crawl-32", name: "NYE Pub Crawl",
        price: { amount: 250, currency: "PLN" }, config: { participantMode: "quantity", dateRequired: false,
          timeMode: "fixed", defaultStartTime: "19:30" }, addons: [] }] } : { data: [] } }));
    mockPost.mockResolvedValue({ data: { quote: { currency: "PLN", subtotal: 500, addonTotal: 0, discountTotal: 0,
      totalBeforeCredit: 500, priorPaymentCredit: 300, total: 200, items: [] } } });
    renderPage("/bookings/payment-links?tab=prepared");
    const create = (await screen.findAllByRole("button", { name: "New payment link" }))[0];
    await waitFor(() => expect(create).toBeEnabled());
    fireEvent.click(create);
    const dialog = await screen.findByRole("dialog", { name: "Create payment link" });
    fireEvent.click(within(dialog).getByRole("switch", { name: /Merge \/ Upgrade/ }));
    fireEvent.change(within(dialog).getByRole("textbox", { name: "Find original booking" }), { target: { value: "BR-SYNTHETIC" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Find original booking" }));
    fireEvent.click(await within(dialog).findByLabelText("Original booking"));
    fireEvent.click(await screen.findByRole("option", { name: /#101.*Synthetic Guest/, hidden: true }));
    expect(within(dialog).getByLabelText(/Full name/)).toHaveValue("Synthetic Guest");
    fireEvent.click(within(dialog).getByLabelText(/New booking.*OmniLodge/));
    fireEvent.change(within(dialog).getByLabelText(/Customer amount already paid/), { target: { value: "300" } });
    fireEvent.change(within(dialog).getByLabelText(/Payment evidence and upgrade reason/), { target: { value: "Gross payment verified on the receipt." } });
    fireEvent.click(within(dialog).getByLabelText("Product"));
    fireEvent.click(await screen.findByRole("option", { name: "NYE Pub Crawl", hidden: true }));
    fireEvent.change(within(dialog).getByLabelText("Guests"), { target: { value: "2" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Review total" }));
    await waitFor(() => expect(mockPost).toHaveBeenCalledWith("/storefront-saved-carts/preview", expect.objectContaining({
      bookingUpgrade: { bookingId: 101, principal: "new", priorPaymentAmount: 300, priorCommissionAmount: 87,
        reason: "Gross payment verified on the receipt." }, cart: expect.objectContaining({ discountCodes: [] }),
    })));
    expect(await within(dialog).findByText("Already paid")).toBeInTheDocument();
    expect(within(dialog).getByText("Customer pays")).toBeInTheDocument();
  });

  it("opens the bank transfer creator from its URL action and consumes the action", async () => {
    renderPage("/bookings/payment-links?tab=bank-transfers&action=create-bank-transfer");

    const dialog = await screen.findByRole("dialog", { name: "Create bank transfer booking" });
    expect(dialog).toBeInTheDocument();
    expect(screen.getByLabelText(/Full name/)).toBeRequired();
    expect(screen.getByLabelText(/Email/)).toBeRequired();
    expect(within(dialog).getByRole("switch", { name: /Send customer booking confirmation/ })).toBeChecked();
    expect(within(dialog).getByRole("switch", { name: /Send internal OmniLodge notification/ })).toBeChecked();
    expect(within(dialog).getByRole("switch", { name: /Allow past experience dates/ })).not.toBeChecked();
    await waitFor(() => {
      const query = new URLSearchParams(screen.getByTestId("location-search").textContent || "");
      expect(query.has("action")).toBe(false);
    });
    const query = new URLSearchParams(screen.getByTestId("location-search").textContent || "");
    expect(query.get("tab")).toBe("bank-transfers");
  });

  it("keeps bank-transfer creation available when unrelated Direct Sales requests fail", async () => {
    mockGet.mockImplementation((url: string) => {
      if (url === "/storefront-bank-transfer-orders/catalog") {
        return Promise.resolve({ data: { products: [], bankTransferAccounts: [bankTransferAccount] } });
      }
      if (url === "/storefront-bank-transfer-orders") {
        return Promise.resolve({ data: { data: [awaitingOrder] } });
      }
      if (url === "/storefront/products") return Promise.resolve({ data: { products: [] } });
      return Promise.reject(new Error("Unrelated Direct Sales endpoint failed"));
    });

    renderPage("/bookings/payment-links?tab=bank-transfers&action=create-bank-transfer");

    const dialog = await screen.findByRole("dialog", { name: "Create bank transfer booking" });
    await waitFor(() => expect(within(dialog).getByRole("button", { name: "Create booking" })).toBeEnabled());
    expect((await screen.findAllByText("Ada Guest")).length).toBeGreaterThan(0);
  });

  it("hides creation and payment actions without the matching module permissions", async () => {
    mockBankTransferPermissions = {
      ...mockBankTransferPermissions,
      canCreate: false,
      canUpdate: false,
    };
    renderPage("/bookings/payment-links?tab=bank-transfers&action=create-bank-transfer");

    expect(await screen.findAllByText("Ada Guest")).not.toHaveLength(0);
    expect(screen.queryByRole("dialog", { name: "Create bank transfer booking" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New booking" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Mark (payment )?received/ })).not.toBeInTheDocument();
    await waitFor(() => {
      const query = new URLSearchParams(screen.getByTestId("location-search").textContent || "");
      expect(query.has("action")).toBe(false);
    });
  });

  it("falls back safely and never loads bank data when dedicated view access is missing", async () => {
    mockBankTransferPermissions = {
      ...mockBankTransferPermissions,
      canView: false,
      canCreate: false,
      canUpdate: false,
    };

    renderPage("/bookings/payment-links?tab=bank-transfers&action=create-bank-transfer");

    expect(await screen.findByText("No payment links yet")).toBeInTheDocument();
    await waitFor(() => {
      const query = new URLSearchParams(screen.getByTestId("location-search").textContent || "");
      expect({ tab: query.get("tab"), hasAction: query.has("action") }).toEqual({
        tab: "prepared",
        hasAction: false,
      });
    });
    expect(screen.queryByRole("tab", { name: "Bank transfers" })).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Create bank transfer booking" })).not.toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "New payment link" }).length).toBeGreaterThan(0);
    expect(
      mockGet.mock.calls.some(([url]) => String(url).startsWith("/storefront-bank-transfer-orders")),
    ).toBe(false);
  });

  it("marks an awaiting order received with optional audit details", async () => {
    mockPatch.mockResolvedValue({ data: { data: paymentReceivedOrder } });
    renderPage();

    fireEvent.click(await screen.findByRole("button", { name: "Mark received" }));
    const dialog = await screen.findByRole("dialog", { name: "Confirm payment received" });
    expect(dialog).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("switch", { name: "Customer booking confirmation" }));
    fireEvent.change(within(dialog).getByLabelText(/Payment reference/), { target: { value: "BANK-8841" } });
    fireEvent.change(within(dialog).getByLabelText(/Internal note/), { target: { value: "Visible in PLN account" } });
    fireEvent.click(within(dialog).getByRole("button", { name: "Confirm payment received" }));

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith(
        `/storefront-bank-transfer-orders/${awaitingOrder.publicId}/payment-received`,
        expect.objectContaining({
          paymentReference: "BANK-8841",
          note: "Visible in PLN account",
          clientRequestId: expect.any(String),
          notifications: {
            customerConfirmation: false,
            internalConfirmation: true,
          },
        }),
      );
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Confirm payment received" })).not.toBeInTheDocument();
    });
    expect(screen.getAllByText("Payment received").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Bank ref: BANK-8841").length).toBeGreaterThan(0);
    expect(screen.getAllByText("Note: Visible in PLN account").length).toBeGreaterThan(0);
  });

  it("shows the transfer reference with no expiry and can resend instructions", async () => {
    const resentOrder = {
      ...awaitingOrder,
      bankTransferInstructionsEmailSentAt: "2026-09-07T12:00:00.000Z",
    };
    mockPost.mockResolvedValue({ data: { data: resentOrder } });
    renderPage();

    expect((await screen.findAllByText("Ref KTK-BT-000041")).length).toBeGreaterThan(0);
    expect(screen.getAllByText('No expiry').length).toBeGreaterThan(0);
    expect(screen.queryByText(/Overdue since/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Resend" }));

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        `/storefront-bank-transfer-orders/${awaitingOrder.publicId}/resend-instructions`,
      );
    });
    expect((await screen.findAllByText("Instructions sent")).length).toBeGreaterThan(0);
  });

  it("retries a failed paid-booking confirmation email", async () => {
    const missingConfirmation = {
      ...paymentReceivedOrder,
      internalEmailSentAt: null,
      confirmationEmailComplete: false,
    };
    const deliveredConfirmation = {
      ...missingConfirmation,
      internalEmailSentAt: "2026-09-07T12:30:00.000Z",
      confirmationEmailComplete: true,
    };
    listedBankTransferOrders = [missingConfirmation];
    mockPost.mockResolvedValue({ data: { data: deliveredConfirmation } });
    renderPage();

    const retryButtons = await screen.findAllByRole("button", { name: "Retry confirmation" });
    fireEvent.click(retryButtons[0]);

    await waitFor(() => {
      expect(mockPost).toHaveBeenCalledWith(
        `/storefront-bank-transfer-orders/${awaitingOrder.publicId}/retry-confirmation`,
      );
    });
    expect((await screen.findAllByText("Confirmation sent")).length).toBeGreaterThan(0);
    expect(screen.queryByRole("button", { name: "Retry confirmation" })).not.toBeInTheDocument();
  });

  it("cancels an awaiting reservation only after confirmation and removes it from the active queue", async () => {
    const cancelledOrder = {
      ...awaitingOrder,
      status: "cancelled" as const,
      bankTransferCancellationEmailSentAt: "2026-09-07T12:45:00.000Z",
      cancellationReason: "cancelled_by_staff",
      cancelledAt: "2026-09-07T12:44:00.000Z",
    };
    mockPatch.mockResolvedValue({ data: { data: cancelledOrder } });
    renderPage();

    const cancelButtons = await screen.findAllByRole("button", { name: "Cancel booking" });
    fireEvent.click(cancelButtons[0]);
    const dialog = await screen.findByRole("dialog", { name: "Cancel bank transfer booking" });
    fireEvent.change(within(dialog).getByLabelText(/Internal cancellation note/), {
      target: { value: "Customer changed plans" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "Cancel booking" }));

    await waitFor(() => {
      expect(mockPatch).toHaveBeenCalledWith(
        `/storefront-bank-transfer-orders/${awaitingOrder.publicId}/cancel`,
        { note: "Customer changed plans" },
      );
    });
    await waitFor(() => expect(screen.queryByText("Ada Guest")).not.toBeInTheDocument());
    expect(screen.getByText("Reservation cancelled")).toBeInTheDocument();
  });

  it("keeps cancelled bookings out of the queue until the archive switch is enabled", async () => {
    renderPage();
    await screen.findAllByText("Ada Guest");

    fireEvent.click(screen.getByRole("switch", { name: "Show cancelled bookings" }));

    await waitFor(() => {
      expect(mockGet).toHaveBeenCalledWith(
        "/storefront-bank-transfer-orders?includeCancelled=true",
      );
    });
  });
});
