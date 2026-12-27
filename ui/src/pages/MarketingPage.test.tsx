import { MantineProvider } from "@mantine/core";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, useLocation, useNavigate } from "react-router-dom";
import dayjs from "dayjs";
import { fetchMarketingOverview, fetchMarketingCatalog, type MarketingCatalog, type MarketingOverviewResponse, type MarketingTabData } from "../api/marketing";
import { useAppDispatch } from "../store/hooks";
import MarketingPage, { BookingSection } from "./MarketingPage";
import SuccessSalesPanel from "../components/marketing/SuccessSalesPanel";

jest.mock("../components/access/PageAccessGuard", () => ({
  PageAccessGuard: ({ children }: { children: ReactNode }) => children,
}));
jest.mock("../store/hooks", () => ({ useAppDispatch: jest.fn() }));
jest.mock("axios", () => ({ isAxiosError: jest.fn(() => false) }));
jest.mock("../api/marketing", () => ({ fetchMarketingOverview: jest.fn(), fetchMarketingCatalog: jest.fn() }));
jest.mock("../components/marketing/AttributionReconciliationPanel", () => ({ __esModule: true, default: () => null }));
jest.mock("../components/marketing/MarketingChartSection", () => ({ __esModule: true, default: () => null }));

jest.setTimeout(15000);

const LocationProbe = () => {
  const location = useLocation();
  const navigate = useNavigate();
  return <>
    <output data-testid="filters-url">{location.search}{location.hash}</output>
    <button onClick={() => navigate(-1)}>Browser back</button>
    <button onClick={() => navigate(1)}>Browser forward</button>
  </>;
};

const renderPage = (url = "/marketing") => render(
  <MemoryRouter initialEntries={[url]}>
    <MantineProvider><MarketingPage title="Marketing" /><LocationProbe /></MantineProvider>
  </MemoryRouter>,
);
const currentParams = () => new URLSearchParams(screen.getByTestId("filters-url").textContent?.split("#")[0]);

const makeOverview = (costError: string | null): MarketingOverviewResponse => {
  const tab: MarketingTabData = {
    bookingCount: 1,
    revenueTotal: 100,
    revenueCurrency: "PLN",
    clickTotal: costError ? null : 0,
    sourceBreakdown: [], mediumBreakdown: [], campaignBreakdown: [], dailySeries: [], bookings: [],
  };
  return {
    startDate: "2026-10-21", endDate: "2026-10-21",
    overall: { ...tab, googleAdsCost: costError ? null : 0, googleCostCurrency: "PLN", costError },
    googleAds: { ...tab, googleAdsCost: costError ? null : 0, costCurrency: "PLN", costError, googleCostRows: [] },
    metaAds: { ...tab, clickTotal: null },
  };
};

beforeEach(() => {
  jest.clearAllMocks();
  (fetchMarketingCatalog as jest.Mock).mockResolvedValue({
    products: [{ id: 28, name: "Pub Crawl", productTypeId: 17 }, { id: 42, name: "City Tour", productTypeId: 23 }],
    productTypes: [{ id: 23, name: "Activities" }, { id: 17, name: "Main Product" }],
  });
  (useAppDispatch as jest.Mock).mockReturnValue(jest.fn());
  Object.defineProperty(global, "ResizeObserver", { configurable: true, writable: true, value: class {
    observe = jest.fn(); unobserve = jest.fn(); disconnect = jest.fn();
  } });
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: jest.fn().mockImplementation((query) => ({
    matches: false, media: query, onchange: null, addListener: jest.fn(), removeListener: jest.fn(),
    addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
  })) });
});

it("reports linked follow-up orders separately from original revenue and preserves the acquisition drilldown", async () => {
  const sales = {
    originalOrders: 2, directRevenue: 120, views: 2, clicks: 1, crossSellOrders: 1, crossSellRevenue: 270,
    combinedRevenue: 390, conversionRate: 0.5,
  };
  (fetchMarketingOverview as jest.Mock).mockResolvedValue({
    ...makeOverview(null),
    successSales: [{
      ...sales, source: "Google Ads", currency: "PLN", adCost: 30, directRoas: 4, combinedRoas: 13,
      details: [{ ...sales, campaign: "Pub Crawl", keyword: "krakow pub crawl", adId: "12345678901234567890" }],
    }],
  });
  renderPage();
  fireEvent.click(await screen.findByRole("tab", { name: "Cross-sales" }));
  expect(screen.getByText("13×")).toBeVisible();
  expect(screen.getByText("50%")).toBeVisible();
  expect(screen.getByText(/30 PLN spent · Original ROAS 4×/)).toBeVisible();
  fireEvent.click(screen.getByRole("button", { name: /Original campaign/ }));
  const table = await screen.findByRole("table");
  for (const value of ["Pub Crawl", "krakow pub crawl", "12345678901234567890", "120 PLN", "270 PLN", "390 PLN"]) {
    expect(within(table).getByText(value)).toBeInTheDocument();
  }
});

it.each([true, false])("distinguishes paid Meta ad sets and IDs from Google keywords on mobile=%s", isMobile => {
  const booking = {
    id: 21, platformBookingId: "NYE-TEST", platform: "omnilodge", productName: "NYE", guestName: "Sample",
    experienceDate: null, experienceStartAt: null, sourceReceivedAt: null, baseAmount: 250, currency: "PLN",
    utmSource: "ig", utmMedium: "paid_social", utmCampaign: "ktk_nye_2026", utmTerm: "52551622854851",
    utmContent: "9876543210123456789", marketingSource: "Meta Ads" as const,
  };
  render(<MantineProvider><BookingSection bookings={[booking]} isMobile={isMobile} /></MantineProvider>);
  for (const label of ["Ad set / term", "Content / Meta ad ID"]) {
    expect(screen.getByText(label, { selector: isMobile ? "p" : "th" })).toBeVisible();
  }
  for (const value of [booking.utmTerm, booking.utmContent, booking.utmCampaign]) {
    expect(screen.getByText(value)).toBeInTheDocument();
  }
  expect(screen.queryByText("Google Ads ad ID")).not.toBeInTheDocument();
});

it("keeps the Google return separate from mixed revenue", async () => {
  const data = makeOverview(null);
  data.overall.googleAdsCost = 25;
  data.overall.sourceBreakdown = [{ label: "Meta Ads", bookingCount: 1, revenue: 50, cost: null, clicks: null }];
  data.googleAds.googleAdsCost = 25;
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(data);
  renderPage();
  fireEvent.click(await screen.findByRole("tab", { name: "Overall" }));
  expect(within(screen.getByRole("tabpanel")).getByText(/Overall ROAS requires Meta spend/)).toBeVisible();
  expect(within(screen.getByRole("tabpanel")).queryByText("4.00x")).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole("tab", { name: "Google Ads" }));
  expect(within(screen.getByRole("tabpanel")).getByText("4.00x")).toBeVisible();
});

it("shows Meta ad set and ad IDs in the original acquisition drilldown", async () => {
  const sales = { originalOrders: 1, directRevenue: 50, views: 1, clicks: 0, crossSellOrders: 0,
    crossSellRevenue: 0, combinedRevenue: 50, conversionRate: 0 };
  render(<MantineProvider><SuccessSalesPanel rows={[{
    ...sales, source: "Meta Ads", currency: "PLN", adCost: null, directRoas: null, combinedRoas: null,
    details: [{ ...sales, campaign: "ktk_nye_2026", keyword: "52551622854851", adId: "9876543210123456789" }],
  }]} /></MantineProvider>);
  const toggle = screen.getByRole("button", { name: /Original campaign, ad set and ad/ });
  fireEvent.click(toggle);
  expect(toggle).toHaveAttribute("aria-expanded", "true");
  const table = within(await screen.findByRole("table"));
  expect(table.getByText("Ad set / term")).toBeInTheDocument();
  expect(table.getByText("52551622854851")).toBeInTheDocument();
  expect(table.getByText("9876543210123456789")).toBeInTheDocument();
});

it("keeps unavailable referral reporting distinct from an empty result", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage();
  fireEvent.click(await screen.findByRole("tab", { name: "Cross-sales" }));
  expect(screen.getByText(/Cross-sale data is unavailable/)).toBeVisible();
  expect(screen.queryByText(/No paid storefront orders/)).not.toBeInTheDocument();
});

it("waits for the catalogue and selects Main Product by its returned ID before loading the first report", async () => {
  let resolveCatalog!: (value: MarketingCatalog) => void;
  (fetchMarketingCatalog as jest.Mock).mockReturnValue(new Promise<MarketingCatalog>(resolve => { resolveCatalog = resolve; }));
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage();

  expect(screen.getByRole("textbox", { name: "Product types" })).toBeDisabled();
  expect(screen.getByRole("textbox", { name: "Products" })).toBeDisabled();
  expect(fetchMarketingOverview).not.toHaveBeenCalled();
  await act(async () => resolveCatalog({
    products: [{ id: 28, name: "Pub Crawl", productTypeId: 71 }],
    productTypes: [{ id: 23, name: "Activities" }, { id: 71, name: " main PRODUCT " }],
  }));

  await screen.findByRole("tab", { name: "Overall" });
  expect(screen.getByText("main PRODUCT", { selector: ".mantine-Pill-label" })).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Product types" })).toBeEnabled();
  expect(fetchMarketingOverview).toHaveBeenCalledTimes(1);
  expect(fetchMarketingOverview).toHaveBeenCalledWith(expect.any(String), expect.any(String), { productIds: [], productTypeIds: ["71"] });
});

it("lets the user clear or change the default and preserves that choice when the date range changes", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage();
  await screen.findByRole("tab", { name: "Overall" });
  expect(screen.getByText("Main Product", { selector: ".mantine-Pill-label" })).toBeVisible();

  const productTypes = screen.getByRole("textbox", { name: "Product types" });
  fireEvent.keyDown(productTypes, { key: "Backspace" });
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), { productIds: [], productTypeIds: [] }));
  expect(screen.queryByText("Main Product", { selector: ".mantine-Pill-label" })).not.toBeInTheDocument();

  fireEvent.change(productTypes, { target: { value: "Activities" } });
  fireEvent.click(await screen.findByRole("option", { name: "Activities" }));
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), { productIds: [], productTypeIds: ["23"] }));
  fireEvent.keyDown(productTypes, { key: "Escape" });
  const callsBeforeDateChange = (fetchMarketingOverview as jest.Mock).mock.calls.length;
  fireEvent.click(screen.getByRole("button", { name: /^Today/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Yesterday" }));
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenCalledTimes(callsBeforeDateChange + 1));
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), { productIds: [], productTypeIds: ["23"] }));
});

it.each(["absent", "unavailable"])("keeps the all-types report usable when Main Product is %s", async state => {
  if (state === "absent") {
    (fetchMarketingCatalog as jest.Mock).mockResolvedValue({ products: [], productTypes: [{ id: 23, name: "Activities" }] });
  } else {
    (fetchMarketingCatalog as jest.Mock).mockRejectedValue(new Error("Catalogue unavailable"));
  }
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage();
  await screen.findByRole("tab", { name: "Overall" });
  expect(fetchMarketingOverview).toHaveBeenCalledTimes(1);
  expect(fetchMarketingOverview).toHaveBeenCalledWith(expect.any(String), expect.any(String), { productIds: [], productTypeIds: [] });
  expect(screen.queryAllByText("Unable to load product filters. Refresh the page to retry.")).toHaveLength(state === "unavailable" ? 1 : 0);
});

it("shows unavailable cost, clicks and ROAS on Overall and Google Ads without hiding booking revenue or affecting Meta", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview("Version v22 is deprecated"));
  renderPage();
  await screen.findByRole("tab", { name: "Overall" });
  expect(screen.getByRole("tab", { name: "Google Ads" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("tab", { name: "Overall" }));

  const expectUnavailable = () => {
    const panel = within(screen.getByRole("tabpanel"));
    expect(panel.getByText("Google Ads cost unavailable")).toBeInTheDocument();
    expect(panel.getByText("Version v22 is deprecated")).toBeInTheDocument();
    expect(panel.getAllByText("Unavailable")).toHaveLength(3);
    expect(panel.getByText("100.00 zł")).toBeInTheDocument();
    expect(panel.queryByText("Spent")).not.toBeInTheDocument();
    expect(panel.queryByText("Tracked")).not.toBeInTheDocument();
  };
  expectUnavailable();
  fireEvent.click(screen.getByRole("tab", { name: "Google Ads" }));
  expectUnavailable();
  fireEvent.click(screen.getByRole("tab", { name: "Meta Ads" }));
  expect(within(screen.getByRole("tabpanel")).queryByText("Google Ads cost unavailable")).not.toBeInTheDocument();
});

it("displays genuine zero spend when Google Ads successfully returns no costs", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage();
  await screen.findByRole("tab", { name: "Overall" });
  expect(screen.getByRole("tab", { name: "Google Ads" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("tab", { name: "Overall" }));
  const panel = within(screen.getByRole("tabpanel"));
  expect(panel.getByText("0.00 zł")).toBeInTheDocument();
  expect(panel.getByText("Spent")).toBeInTheDocument();
  expect(panel.getByText("Tracked")).toBeInTheDocument();
  expect(panel.queryByText("Google Ads cost unavailable")).not.toBeInTheDocument();
});

it("protects the Overall display during a rolling release with the old backend response", async () => {
  const overview = makeOverview("Google Ads connection failed");
  delete overview.overall.costError;
  overview.overall.googleAdsCost = 0;
  overview.overall.clickTotal = 0;
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(overview);
  renderPage();
  await screen.findByRole("tab", { name: "Overall" });
  expect(screen.getByRole("tab", { name: "Google Ads" })).toHaveAttribute("aria-selected", "true");
  fireEvent.click(screen.getByRole("tab", { name: "Overall" }));
  const panel = within(screen.getByRole("tabpanel"));
  expect(panel.getAllByText("Unavailable")).toHaveLength(3);
  expect(panel.queryByText("0.00 zł")).not.toBeInTheDocument();
});


it("loads shared dates and product filters without replacing them with Main Product", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage("/marketing?startDate=2026-10-01&endDate=2026-10-31&productTypeIds=23&productIds=42&view=shared#report");
  await screen.findByRole("tab", { name: "Google Ads" });
  expect(fetchMarketingOverview).toHaveBeenCalledTimes(1);
  expect(fetchMarketingOverview).toHaveBeenCalledWith("2026-10-01", "2026-10-31", { productTypeIds: ["23"], productIds: ["42"] });
  expect(screen.getByText("Activities", { selector: ".mantine-Pill-label" })).toBeVisible();
  expect(screen.getByText("City Tour", { selector: ".mantine-Pill-label" })).toBeVisible();
  expect(screen.queryByText("Main Product", { selector: ".mantine-Pill-label" })).not.toBeInTheDocument();
  expect(screen.queryByText("Product types", { selector: "label" })).not.toBeInTheDocument();
  expect(screen.queryByText("Products", { selector: "label" })).not.toBeInTheDocument();
  expect(currentParams().get("preset")).toBe("custom");
  expect(currentParams().get("view")).toBe("shared");
  expect(screen.getByTestId("filters-url")).toHaveTextContent("#report");
});

it("keeps explicit product-only links independent of the Main Product default", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage("/marketing?productIds=42");
  await screen.findByRole("tab", { name: "Google Ads" });
  expect(fetchMarketingOverview).toHaveBeenCalledTimes(1);
  expect(fetchMarketingOverview).toHaveBeenCalledWith(expect.any(String), expect.any(String), { productTypeIds: [], productIds: ["42"] });
});

it("restores cleared filters on refresh and handles browser back and forward", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  const { unmount } = renderPage("/marketing?startDate=2026-10-01&endDate=2026-10-31&productTypeIds=23&productIds=42");
  await screen.findByRole("tab", { name: "Google Ads" });
  fireEvent.click(screen.getByRole("button", { name: "Clear product types" }));
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenLastCalledWith("2026-10-01", "2026-10-31", { productTypeIds: [], productIds: ["42"] }));
  const clearedUrl = `/marketing${screen.getByTestId("filters-url").textContent}`;
  expect(currentParams().has("productTypeIds")).toBe(true);
  expect(currentParams().get("productTypeIds")).toBe("");
  fireEvent.click(screen.getByRole("button", { name: "Browser back" }));
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenLastCalledWith("2026-10-01", "2026-10-31", { productTypeIds: ["23"], productIds: ["42"] }));
  fireEvent.click(screen.getByRole("button", { name: "Browser forward" }));
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenLastCalledWith("2026-10-01", "2026-10-31", { productTypeIds: [], productIds: ["42"] }));
  unmount();
  renderPage(clearedUrl);
  await screen.findByRole("tab", { name: "Google Ads" });
  expect(screen.queryByText("Main Product", { selector: ".mantine-Pill-label" })).not.toBeInTheDocument();
  expect(fetchMarketingOverview).toHaveBeenLastCalledWith("2026-10-01", "2026-10-31", { productTypeIds: [], productIds: ["42"] });
});

it("writes product choices to the URL and removes products outside the new type", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage("/marketing?productTypeIds=&productIds=42");
  await screen.findByRole("tab", { name: "Google Ads" });
  const types = screen.getByRole("textbox", { name: "Product types" });
  fireEvent.change(types, { target: { value: "Main" } });
  fireEvent.click(await screen.findByRole("option", { name: "Main Product" }));
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), { productTypeIds: ["17"], productIds: [] }));
  expect(currentParams().get("productTypeIds")).toBe("17");
  expect(currentParams().get("productIds")).toBe("");
  fireEvent.keyDown(types, { key: "Escape" });
  fireEvent.change(screen.getByRole("textbox", { name: "Products" }), { target: { value: "Pub" } });
  fireEvent.click(await screen.findByRole("option", { name: "Pub Crawl" }));
  await waitFor(() => expect(fetchMarketingOverview).toHaveBeenLastCalledWith(expect.any(String), expect.any(String), { productTypeIds: ["17"], productIds: ["28"] }));
  expect(currentParams().get("productIds")).toBe("28");
});

it.each([
  "startDate=2026-02-30&endDate=2026-03-05",
  "startDate=2026-10-31&endDate=2026-10-01",
  "startDate=2026-10-01",
])("falls back safely from invalid or incomplete date parameters: %s", async dates => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage(`/marketing?preset=custom&${dates}&productTypeIds=17,17,-2,nope&productIds=42,42,0,1.5`);
  await screen.findByRole("tab", { name: "Google Ads" });
  const today = dayjs().format("YYYY-MM-DD");
  expect(fetchMarketingOverview).toHaveBeenCalledTimes(1);
  expect(fetchMarketingOverview).toHaveBeenCalledWith(today, today, { productTypeIds: ["17"], productIds: ["42"] });
  expect(currentParams().get("startDate")).toBe(today);
  expect(currentParams().get("endDate")).toBe(today);
  expect(currentParams().get("productTypeIds")).toBe("17");
  expect(currentParams().get("productIds")).toBe("42");
});

it("resolves a preset-only link into exact shareable dates", async () => {
  (fetchMarketingOverview as jest.Mock).mockResolvedValue(makeOverview(null));
  renderPage("/marketing?preset=last_month");
  await screen.findByRole("tab", { name: "Google Ads" });
  const lastMonth = dayjs().subtract(1, "month");
  expect(fetchMarketingOverview).toHaveBeenCalledWith(lastMonth.startOf("month").format("YYYY-MM-DD"), lastMonth.endOf("month").format("YYYY-MM-DD"), { productTypeIds: ["17"], productIds: [] });
  expect(currentParams().get("preset")).toBe("last_month");
});
