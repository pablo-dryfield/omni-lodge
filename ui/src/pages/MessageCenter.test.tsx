import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import MessageCenter, { safeEmailDocument } from "./MessageCenter";
import { messageApi } from "../api/messageCenter";
import { useModuleAccess } from "../hooks/useModuleAccess";
jest.mock("../api/messageCenter", () => ({
  messageApi: {
    options: jest.fn(),
    imports: jest.fn(),
    bookings: jest.fn(),
    importPreview: jest.fn(),
    openEmail: jest.fn(),
    list: jest.fn(),
    inbox: jest.fn(),
    detail: jest.fn(),
    read: jest.fn(),
    groups: jest.fn(),
    preview: jest.fn(),
    saveGroup: jest.fn(),
    campaigns: jest.fn(),
    campaign: jest.fn(),
    submit: jest.fn(),
    templates: jest.fn(),
  },
  messageError: (e: Error) => e.message || "Request failed",
}));
jest.mock("../hooks/useModuleAccess");
jest.mock("../components/access/PageAccessGuard", () => ({
  PageAccessGuard: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
jest.mock("./BookingsPage", () => ({
  __esModule: true,
  default: ({ emailWorkspace }: { emailWorkspace: boolean }) => (
    <div>{emailWorkspace ? "Moved booking imports" : "Bookings"}</div>
  ),
}));
const api = messageApi as jest.Mocked<typeof messageApi>;
const c = {
  id: "00000000-0000-4000-8000-000000000001",
  channel: "email" as const,
  account: "primary",
  address: "guest@example.test",
  name: "Test guest",
  subject: "Booking question",
  bookingIds: [123],
  lastMessageAt: "2026-12-11T12:00:00Z",
  lastInboundAt: "2026-12-11T12:00:00Z",
  lastOutboundAt: null,
  optedInAt: null,
  optedOutAt: null,
  unread: true,
};
const options = {
  products: [{ id: 28, name: "Pub crawl", productTypeId: 1 }],
  productTypes: [{ id: 1, name: "Main product" }],
  addons: [{ id: 1, name: "Cocktails" }],
  platforms: ["viator"],
  mailboxes: ["primary"],
  whatsapp: {
    configured: true,
    accountDisconnected: false,
    status: "connected",
    lastWebhookAt: null,
    lastErrorCode: null,
  },
};
const show = (url = "/message-center?tab=email") =>
  render(
    <MantineProvider>
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: {
              queries: { retry: false },
              mutations: { retry: false },
            },
          })
        }
      >
        <MemoryRouter initialEntries={[url]}>
          <MessageCenter />
        </MemoryRouter>
      </QueryClientProvider>
    </MantineProvider>,
  );
beforeEach(() => {
  jest.clearAllMocks();
  (useModuleAccess as jest.Mock).mockReturnValue({
    ready: true,
    canView: true,
    canCreate: true,
    canUpdate: true,
    canDelete: true,
  });
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: jest.fn().mockImplementation((query) => ({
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
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.defineProperty(window, "crypto", {
    configurable: true,
    value: { randomUUID: () => "00000000-0000-4000-8000-000000000099" },
  });
  api.options.mockResolvedValue(options);
  api.imports.mockResolvedValue({ rows: [], hasMore: false });
  api.bookings.mockResolvedValue({ rows: [], hasMore: false });
  api.inbox.mockResolvedValue({ rows: [c], nextCursor: null });
  api.list.mockResolvedValue({
    rows: [
      { ...c, channel: "whatsapp", account: "phone:generation", subject: null },
    ],
    hasMore: false,
  });
  api.read.mockResolvedValue({} as never);
  api.detail.mockResolvedValue({
    ...c,
    hasMore: false,
    messages: [
      {
        id: "m1",
        providerId: "abcdef",
        direction: "inbound",
        at: c.lastMessageAt,
        status: null,
        contextId: null,
        text: "Can we join?",
        html: "<p>Can we join?</p>",
      },
    ],
  });
  api.campaigns.mockResolvedValue({ rows: [], hasMore: false });
  api.groups.mockResolvedValue([]);
  api.templates.mockResolvedValue({ simple: [], managed: [] });
  api.preview.mockResolvedValue({
    bookingCount: 2,
    contactCount: 1,
    missingContact: 0,
    audienceHash: "snapshot",
    recipients: [
      {
        key: "one",
        address: c.address,
        name: c.name,
        bookingIds: [123, 124],
        productNames: ["Pub crawl"],
        guestCount: 4,
      },
    ],
  });
});
it("does not request mailbox or customer data without access", async () => {
  (useModuleAccess as jest.Mock).mockReturnValue({
    ready: true,
    canView: false,
  });
  show();
  expect(
    screen.getByText("You do not have permission to use Message Center."),
  ).toBeInTheDocument();
  await waitFor(() => expect(api.inbox).not.toHaveBeenCalled());
  expect(api.options).not.toHaveBeenCalled();
});
it("loads the email inbox without sending and includes import tools in the unified inbox", async () => {
  show();
  expect(await screen.findByText("Booking question")).toBeInTheDocument();
  expect(api.inbox).toHaveBeenCalledWith("primary", "", undefined);
  expect(api.submit).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Import tools" }));
  expect(await screen.findByText("Moved booking imports")).toBeInTheDocument();
});
it("opens a conversation and offers reply, reply-all and forward; HTML is sandboxed", async () => {
  show("/message-center?tab=email&conversation=" + c.id);
  expect(await screen.findByTitle("Email m1")).toHaveAttribute("sandbox", "");
  expect(screen.getByRole("button", { name: "Reply all" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Forward" })).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Plain text" }));
  expect(screen.getByText("Can we join?")).toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Email design" }));
  expect(screen.getByTitle("Email m1")).toHaveAttribute("sandbox", "");
  expect(safeEmailDocument("<script>alert(1)</script>")).toContain(
    "default-src 'none'",
  );
  expect(api.submit).not.toHaveBeenCalled();
});
it("uses the WhatsApp tab and reports a disconnected account clearly", async () => {
  api.options.mockResolvedValue({
    ...options,
    whatsapp: {
      ...options.whatsapp,
      accountDisconnected: true,
      lastErrorCode: "partner_removed",
    },
  });
  show("/message-center?tab=whatsapp");
  expect(
    await screen.findByText("WhatsApp is disconnected"),
  ).toBeInTheDocument();
  expect(api.inbox).not.toHaveBeenCalled();
  expect(await screen.findByText("guest@example.test")).toBeInTheDocument();
});
it("requires a new audience preview after filters change", async () => {
  show();
  fireEvent.click(screen.getByRole("button", { name: "Broadcast" }));
  fireEvent.change(await screen.findByLabelText("Subject"), {
    target: { value: "Tonight" },
  });
  fireEvent.change(screen.getByLabelText("Message"), {
    target: { value: "Meeting time update" },
  });
  expect(
    screen.getByRole("button", { name: "Send to 0 contacts" }),
  ).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Preview recipients" }));
  expect(await screen.findByText("2 bookings")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Send to 1 contacts" }),
  ).toBeEnabled();
  fireEvent.change(screen.getByLabelText("Experience date from"), {
    target: { value: "2026-12-11" },
  });
  expect(
    screen.getByRole("button", { name: "Send to 1 contacts" }),
  ).toBeDisabled();
  expect(api.submit).not.toHaveBeenCalled();
});

it("combines matching mail and import records while retaining archive-only emails", async () => {
  api.inbox.mockResolvedValue({
    rows: [{ ...c, providerThreadId: "abc123" }],
    nextCursor: null,
  });
  api.imports.mockResolvedValue({
    rows: [
      {
        id: "51",
        messageId: "abc123",
        threadId: "abc123",
        subject: "Booking question",
        fromAddress: "guest@example.test",
        at: c.lastMessageAt,
        ingestionStatus: "ignored",
        failureReason: "Sender not approved",
      },
      {
        id: "52",
        messageId: "def456",
        threadId: "def456",
        subject: "Archive-only booking",
        fromAddress: "operator@example.test",
        at: c.lastMessageAt,
        ingestionStatus: "failed",
        failureReason: "Product mapping missing",
      },
    ],
    hasMore: false,
  });
  show();
  expect(await screen.findByText("Archive-only booking")).toBeInTheDocument();
  expect(screen.getAllByText("Booking question")).toHaveLength(1);
  expect(screen.getByText("ignored")).toBeInTheDocument();
  expect(screen.getByText("failed")).toBeInTheDocument();
  expect(api.submit).not.toHaveBeenCalled();
});
it("shows stored HTML and exact ingestion errors even when Gmail is unavailable", async () => {
  api.inbox.mockRejectedValue(new Error("Gmail unavailable"));
  api.importPreview.mockResolvedValue({
    account: "primary",
    threadId: "def456",
    processing: {
      id: 52,
      messageId: "def456",
      ingestionStatus: "ignored",
      failureReason: "Sender not approved",
      events: [],
    },
    message: {
      id: "import:52",
      providerId: "def456",
      direction: "inbound",
      at: c.lastMessageAt,
      status: null,
      contextId: null,
      text: "Stored body",
      html: "<p>Stored email</p>",
      processing: {
        id: 52,
        messageId: "def456",
        ingestionStatus: "ignored",
        failureReason: "Sender not approved",
        events: [],
      },
    },
  });
  show("/message-center?tab=email&import=52");
  expect(await screen.findByTitle("Email import:52")).toHaveAttribute(
    "sandbox",
    "",
  );
  expect(screen.getByText("Sender not approved")).toBeInTheDocument();
  expect(await screen.findByText("Gmail unavailable")).toBeInTheDocument();
  expect(
    screen.getByRole("button", { name: "Open live conversation" }),
  ).toBeInTheDocument();
  expect(api.submit).not.toHaveBeenCalled();
});
