import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { MantineProvider } from "@mantine/core";
import AffiliatesPage from "./AffiliatesPage";
import {
  fetchAffiliateOverview,
  saveAffiliateAssignments,
  type AffiliateOverviewResponse,
} from "../api/affiliates";
jest.mock("../api/affiliates", () => ({
  fetchAffiliateOverview: jest.fn(),
  saveAffiliateAssignments: jest.fn(),
  createAffiliatePayout: jest.fn(),
  undoAffiliatePayout: jest.fn(),
}));
jest.mock("../store/hooks", () => ({ useAppDispatch: () => mockDispatch,
  useAppSelector: (select: (state: { session: { affiliatePartner: null } }) => unknown) => select({ session: { affiliatePartner: null } }) }));
jest.mock("../api/users", () => ({ useActiveUsers: () => ({ data: [] }) }));
jest.mock("../actions/userActions", () => ({
  createUser: jest.fn(),
  updateUser: jest.fn(),
}));
jest.mock("../utils/axiosInstance", () => ({
  __esModule: true,
  default: { get: jest.fn().mockResolvedValue({ data: [] }) },
}));
jest.mock("../components/access/PageAccessGuard", () => ({
  PageAccessGuard: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
}));
jest.mock("../components/affiliates/AffiliateChartSection", () => ({
  __esModule: true,
  default: () => <div>Sales trend</div>,
}));
const mockDispatch = jest.fn();
const active = {
  id: 1,
  fullName: "Ada Active",
  firstName: "Ada",
  lastName: "Active",
  status: true,
  userTypeId: 4,
  userTypeSlug: "affiliate",
  userTypeName: "Affiliate",
  affiliateCommissionPerPerson: 20,
  financeVendorId: null,
  hasStaffProfile: false,
};
const inactive = {
  ...active,
  id: 2,
  fullName: "Bob Former",
  status: false,
  userTypeSlug: "guide",
  userTypeName: "Guide",
  hasStaffProfile: true,
};
const rules = [
  {
    id: "active-rule",
    userId: 1,
    utmSource: "Ada",
    utmMedium: null,
    utmCampaign: null,
    notes: null,
  },
  {
    id: "inactive-rule",
    userId: 2,
    utmSource: "Bob",
    utmMedium: null,
    utmCampaign: null,
    notes: null,
  },
];
const fixture = {
  startDate: "2026-12-01",
  endDate: "2026-12-14",
  selectedAffiliateUserId: null,
  currentUser: { id: 99, roleSlug: "owner", canManageAssignments: true },
  affiliateUsers: [active],
  assignmentUsers: [active, inactive],
  assignments: { rules, revision: 'fixture-revision' },
  summary: {
    bookingCount: 0,
    revenueTotal: 0,
    commissionTotal: 0,
    commissionPaidTotal: 0,
    commissionOutstandingTotal: 0,
  },
  bookings: [],
  dailySeries: [],
  payoutLogs: [],
  commissionRules: [],
  sourceBreakdown: [],
  mediumBreakdown: [],
  campaignBreakdown: [],
  utmCatalog: { utmSource: [], utmMedium: [], utmCampaign: [] },
  discoveredTags: { utmSource: [], utmMedium: [], utmCampaign: [] },
} as unknown as AffiliateOverviewResponse;
beforeAll(() => {
  window.matchMedia = (query) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
  });
  global.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
});
beforeEach(() => {
  jest.clearAllMocks();
  (fetchAffiliateOverview as jest.Mock).mockResolvedValue(fixture);
  (saveAffiliateAssignments as jest.Mock).mockResolvedValue({ rules, revision: 'saved-revision' });
});
it("defaults to active staff/affiliates and shows a saved inactive identity when requested", async () => {
  render(
    <MantineProvider>
      <AffiliatesPage title="Affiliates" />
    </MantineProvider>,
  );
  const table = await screen.findByRole("table");
  expect(within(table).getByText("Ada Active")).toBeInTheDocument();
  expect(within(table).queryByText("Bob Former")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("textbox", { name: "Account status" }));
  fireEvent.click(screen.getByRole("option", { name: "Inactive accounts" }));
  expect(within(table).getByText("Bob Former")).toBeInTheDocument();
  expect(within(table).queryByText("Ada Active")).not.toBeInTheDocument();
});
it("saves all assignments even while inactive rows are hidden", async () => {
  render(
    <MantineProvider>
      <AffiliatesPage title="Affiliates" />
    </MantineProvider>,
  );
  await screen.findByRole("table");
  fireEvent.click(screen.getByRole("tab", { name: /Assignments/ }));
  expect(
    within(screen.getByRole("table")).getByText("Ada Active"),
  ).toBeInTheDocument();
  expect(
    within(screen.getByRole("table")).queryByText("Bob Former (inactive)"),
  ).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("button", { name: "Save assignments" }));
  await waitFor(() =>
    expect(saveAffiliateAssignments).toHaveBeenCalledWith(rules, 'fixture-revision'),
  );
});
