import type { ReactNode } from "react";
import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen } from "@testing-library/react";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import { useAppSelector } from "../../store/hooks";
import axiosInstance from "../../utils/axiosInstance";
import type { GroupConfig, GroupPromotion } from "../../components/products/productGroupConfig";
import SettingsProducts from "./SettingsProducts";

jest.mock("../../hooks/useModuleAccess", () => ({ useModuleAccess: jest.fn() }));
jest.mock("../../store/hooks", () => ({ useAppDispatch: () => jest.fn(), useAppSelector: jest.fn() }));
jest.mock("../../utils/axiosInstance", () => ({ get: jest.fn(), put: jest.fn() }));
jest.mock("../../actions/productActions", () => ({ fetchProducts: jest.fn() }));
jest.mock("../../components/products/ProductsList", () => () => <div>Product catalogue</div>);
jest.mock("../../components/access/PageAccessGuard", () => ({
  PageAccessGuard: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

const initial: GroupConfig = {
  version: 1, defaultGroupKey: "recommended", successRules: [],
  emailDefaultGroupKey: null, emailRules: [],
  successPromotionId: null, emailPromotionId: null,
  groups: [{ key: "recommended", name: "Recommended", enabled: true, productIds: [48, 34] }],
};
const products = [
  { id: 48, name: "Food tour", status: true },
  { id: 34, name: "Shooting range", status: true },
  { id: 30, name: "Go-karting", status: true },
  { id: 31, name: "Retired product", status: false },
];
const percent: GroupPromotion = {
  id: 101, code: "HELLO10", type: "percentage", value: 10, currency: null, discountScope: "tour",
  productIds: [48, 30], minSubtotal: 75, maxRedemptions: null, redemptionCount: 0,
  validFrom: null, validTo: null, isActive: true,
};
const promotions: GroupPromotion[] = [
  percent,
  { ...percent, id: 102, code: "FOOD20", type: "fixed", value: 20, currency: "PLN", applicationBasis: "person" },
  { ...percent, id: 103, code: "BOOK15", type: "fixed", value: 15, currency: "PLN", productIds: [], isPersonalRecovery: false },
  { ...percent, id: 104, code: "PAUSED", isActive: false },
  { ...percent, id: 105, code: "PRIVATE10", isPersonalRecovery: true },
];
const codeField = () => screen.getByLabelText("Discount code", { selector: "input" });
const chooseCode = async (label: string, search = "") => {
  const field = codeField();
  fireEvent.click(field);
  if (search) fireEvent.change(field, { target: { value: search } });
  fireEvent.click(await screen.findByRole("option", { name: label }));
};
const change = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const click = (name: string) => fireEvent.click(screen.getByRole("button", { name }));
const tab = (name: string) => fireEvent.click(screen.getByRole("tab", { name }));
const setup = (scope: number[] = []) => {
  (useAppSelector as jest.Mock).mockImplementation(select => select({
    accessControl: { productTypeIds: scope },
    products: [{ data: [{ data: products }], loading: false, error: null }],
  }));
  render(<MantineProvider><SettingsProducts /></MantineProvider>);
};
const openGroups = async () => {
  setup();
  expect(axiosInstance.get).not.toHaveBeenCalled();
  tab("Product groups");
  await screen.findByLabelText("Group name");
};

beforeEach(() => {
  jest.resetAllMocks();
  Object.defineProperty(global, "ResizeObserver", { configurable: true, writable: true, value: class {
    observe = jest.fn(); unobserve = jest.fn(); disconnect = jest.fn();
  } });
  Element.prototype.scrollIntoView = jest.fn();
  Object.defineProperty(window, "matchMedia", {
    writable: true, value: jest.fn(() => ({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() })),
  });
  (useModuleAccess as jest.Mock).mockReturnValue({ canView: true, canUpdate: true });
  (axiosInstance.get as jest.Mock).mockImplementation(async (url: string) => ({
    data: url === "/product-groups" ? initial : { data: promotions },
  }));
  (axiosInstance.put as jest.Mock).mockImplementation(async (_url, data: GroupConfig) =>
    ({ data: { ...data, version: data.version + 1 } }));
});

it("preserves order, reuses products and saves guest rules with stable keys and versions", async () => {
  await openGroups();
  expect(axiosInstance.get).toHaveBeenCalledWith("/product-groups", expect.objectContaining({ signal: expect.anything() }));
  expect(screen.queryByRole("option", { name: "Retired product" })).not.toBeInTheDocument();
  click("Move Food tour down");
  click("New group");
  change("New group name", "recommended");
  expect(screen.getByRole("button", { name: "Create group" })).toBeDisabled();
  change("New group name", "Stag Do");
  click("Create group");
  change("Add product", "34");
  click("Add");
  change("Add product", "30");
  click("Add");
  change("Group name", "Larger groups");
  expect(screen.getByText("stag-do")).toBeInTheDocument();
  click("Add range");
  change("Range 1 minimum guests", "8");
  change("Range 1 group", "stag-do");
  change("Guest count", "8");
  expect(screen.getByText("Larger groups", { selector: "p" })).toBeInTheDocument();
  tab("Catalogue");
  tab("Product groups");
  click("Save changes");
  await screen.findByText("Product groups and booking rules saved.");
  expect(axiosInstance.put).toHaveBeenCalledWith("/product-groups", {
    ...initial,
    groups: [
      { ...initial.groups[0], productIds: [34, 48] },
      { key: "stag-do", name: "Larger groups", enabled: true, productIds: [34, 30] },
    ],
    successRules: [{ minGuests: 8, maxGuests: null, groupKey: "stag-do" }],
  });
  click("Remove Go-karting from group");
  click("Save changes");
  await screen.findByText("Product groups and booking rules saved.");
  expect(axiosInstance.put).toHaveBeenLastCalledWith("/product-groups", expect.objectContaining({ version: 2 }));
});

it("blocks overlapping and inverted ranges and keeps a draft after a version conflict", async () => {
  await openGroups();
  click("Add range");
  expect(screen.getByRole("button", { name: "Add range" })).toBeDisabled();
  change("Range 1 maximum guests", "4");
  click("Add range");
  change("Range 2 minimum guests", "4");
  expect(screen.getByText(/Guest ranges overlap/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  change("Range 2 maximum guests", "3");
  expect(screen.getByText(/The maximum must be/)).toBeInTheDocument();
  change("Range 2 maximum guests", "");
  change("Range 2 minimum guests", "5");
  (axiosInstance.put as jest.Mock).mockRejectedValueOnce({ isAxiosError: true, response: { status: 409 } });
  click("Save changes");
  await screen.findByText(/Someone else saved a newer version/);
  expect(screen.getByLabelText("Range 2 minimum guests")).toHaveValue(5);
  click("Discard edits");
  expect(screen.queryByLabelText("Range 1 minimum guests")).not.toBeInTheDocument();
});

it("allows removing an assignment before deleting the group, without deleting products", async () => {
  await openGroups();
  expect(screen.getByLabelText("Enabled")).toBeDisabled();
  change("Default group", "");
  click("Delete group");
  click("Confirm deletion");
  click("Save changes");
  await screen.findByText("Product groups and booking rules saved.");
  expect(axiosInstance.put).toHaveBeenCalledWith("/product-groups", { ...initial, groups: [], defaultGroupKey: null });
});

it("keeps email defaults off for older configurations and saves only the chosen email rules", async () => {
  const { groups, defaultGroupKey, version } = initial;
  const successRules = [{ minGuests: 8, maxGuests: null, groupKey: "recommended" }];
  const emailGroup = { key: "after-purchase", name: "After Purchase", enabled: true, productIds: [30] };
  const legacy = { groups: [...groups, emailGroup], version, defaultGroupKey, successRules };
  (axiosInstance.get as jest.Mock).mockResolvedValueOnce({ data: legacy });
  await openGroups();
  tab("Confirmation email");
  expect(screen.getByText(/one-booking email request or active email opt-in/)).toBeInTheDocument();
  expect(screen.getByText(/Cards in emails already sent stay unchanged/)).toBeInTheDocument();
  expect(screen.getByLabelText("Default group")).toHaveValue("");
  expect(screen.queryByLabelText("Range 1 group")).not.toBeInTheDocument();
  change("Default group", "after-purchase");
  click("Add range");
  change("Range 1 minimum guests", "8");
  change("Range 1 group", "recommended");
  expect(screen.getByText("After Purchase", { selector: "p" })).toBeInTheDocument();
  change("Guest count", "8");
  expect(screen.getByText("Recommended", { selector: "p" })).toBeInTheDocument();
  tab("Success page");
  expect(screen.getByLabelText("Default group")).toHaveValue("recommended");
  change("Range 1 minimum guests", "6");
  tab("Confirmation email");
  expect(screen.getByLabelText("Range 1 minimum guests")).toHaveValue(8);
  expect(screen.getByLabelText("Default group")).toHaveValue("after-purchase");
  click("Save changes");
  await screen.findByText("Product groups and booking rules saved.");
  expect(axiosInstance.put).toHaveBeenCalledWith("/product-groups", {
    ...legacy,
    successPromotionId: null, emailPromotionId: null,
    successRules: [{ minGuests: 6, maxGuests: null, groupKey: "recommended" }],
    emailDefaultGroupKey: "after-purchase",
    emailRules: [{ minGuests: 8, maxGuests: null, groupKey: "recommended" }],
  });
});

it("protects email placements and checks overlapping ranges even while the other tab is active", async () => {
  const stored = {
    ...initial,
    defaultGroupKey: null,
    emailDefaultGroupKey: "recommended",
    emailRules: [{ minGuests: 1, maxGuests: 4, groupKey: "recommended" }],
  };
  (axiosInstance.get as jest.Mock).mockResolvedValueOnce({ data: stored });
  await openGroups();
  expect(screen.getByLabelText("Enabled")).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Delete group" })).not.toBeInTheDocument();
  tab("Confirmation email");
  change("Default group", "");
  expect(screen.getByLabelText("Enabled")).toBeDisabled();
  click("Add range");
  change("Range 2 minimum guests", "4");
  tab("Success page");
  expect(screen.getByText(/Check the Confirmation email tab. Guest ranges overlap/)).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  tab("Confirmation email");
  click("Remove range 2");
  click("Remove range 1");
  expect(screen.getByLabelText("Enabled")).toBeEnabled();
  click("Save changes");
  await screen.findByText("Product groups and booking rules saved.");
  expect(axiosInstance.put).toHaveBeenCalledWith("/product-groups", { ...initial, defaultGroupKey: null });
});

it("saves independent code IDs and previews the eligible products for each guest range", async () => {
  const stored = {
    ...initial,
    groups: [...initial.groups, { key: "team", name: "Team", enabled: true, productIds: [34, 30, 31] }],
    successRules: [{ minGuests: 8, maxGuests: null, groupKey: "team" }],
    emailDefaultGroupKey: "team",
  };
  (axiosInstance.get as jest.Mock).mockResolvedValueOnce({ data: stored });
  await openGroups();
  expect(axiosInstance.get).toHaveBeenCalledWith("/storefront-promotions", expect.objectContaining({ signal: expect.anything() }));
  expect(codeField()).toHaveValue("No discount code");
  await chooseCode("HELLO10 · 10% off", "10%");
  expect(screen.getByText("Selected activities only")).toBeInTheDocument();
  expect(screen.getByText(/selected in its settings, even outside this group/)).toBeInTheDocument();
  expect(screen.getByText(/Tour price only · Minimum subtotal 75 PLN/)).toBeInTheDocument();
  expect(screen.getByText("For 2 guests, this group offers the discount on Food tour.")).toBeInTheDocument();
  change("Guest count", "8");
  expect(screen.getByText("For 8 guests, this group offers the discount on Go-karting.")).toBeInTheDocument();
  tab("Confirmation email");
  expect(codeField()).toHaveValue("No discount code");
  await chooseCode("BOOK15 · 15 PLN per booking", "BOOK");
  expect(screen.getByText("All store activities")).toBeInTheDocument();
  expect(screen.getByText(/no product restrictions and covers activities outside this group/)).toBeInTheDocument();
  expect(screen.getByText("For 8 guests, this group offers the discount on Shooting range, Go-karting.")).toBeInTheDocument();
  await chooseCode("FOOD20 · 20 PLN per person", "20 PLN");
  expect(screen.queryByText("All store activities")).not.toBeInTheDocument();
  expect(screen.getByText("Selected activities only")).toBeInTheDocument();
  tab("Success page");
  expect(codeField()).toHaveValue("HELLO10 · 10% off");
  click("Save changes");
  await screen.findByText("Product groups and booking rules saved.");
  expect(axiosInstance.put).toHaveBeenCalledTimes(1);
  expect(axiosInstance.put).toHaveBeenCalledWith("/product-groups", {
    ...stored, successPromotionId: 101, emailPromotionId: 102,
  });
});

it("keeps the store scope clear when no recommended activity matches or no group is assigned", async () => {
  (axiosInstance.get as jest.Mock).mockResolvedValueOnce({ data: {
    ...initial,
    groups: [{ ...initial.groups[0], productIds: [34] }],
    successPromotionId: percent.id, emailPromotionId: 103,
  } });
  await openGroups();
  expect(screen.getByText("Selected activities only")).toBeInTheDocument();
  expect(screen.getByText("No activities in this group qualify for the discount.")).toBeInTheDocument();
  tab("Confirmation email");
  expect(screen.getByText("All store activities")).toBeInTheDocument();
  expect(screen.getByText("No group is assigned for this guest count.")).toBeInTheDocument();
  expect(axiosInstance.put).not.toHaveBeenCalled();
});

it("keeps personal recovery codes out of both placement selectors and hides stale assignments", async () => {
  (axiosInstance.get as jest.Mock).mockResolvedValueOnce({ data: { ...initial, emailPromotionId: 105 } });
  await openGroups();
  fireEvent.click(codeField());
  expect(await screen.findByRole("option", { name: /HELLO10/ })).toBeInTheDocument();
  expect(screen.getByRole("option", { name: /BOOK15/ })).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /PRIVATE10/ })).not.toBeInTheDocument();
  tab("Confirmation email");
  expect(codeField()).toHaveValue("Missing discount code");
  fireEvent.click(codeField());
  fireEvent.change(codeField(), { target: { value: "PRIVATE10" } });
  expect(await screen.findByText("No matching discount code")).toBeInTheDocument();
  expect(screen.queryByRole("option", { name: /PRIVATE10/ })).not.toBeInTheDocument();
  expect(axiosInstance.put).not.toHaveBeenCalled();
});

it("flags a missing or inactive code and allows clearing it without touching the other placement", async () => {
  const stored = { ...initial, successPromotionId: 555, emailPromotionId: 104 };
  (axiosInstance.get as jest.Mock).mockResolvedValueOnce({ data: stored });
  await openGroups();
  expect(screen.getByText(/saved code is missing/)).toBeInTheDocument();
  await chooseCode("No discount code");
  tab("Confirmation email");
  expect(screen.getByText(/Inactive. Customers/)).toBeInTheDocument();
  click("Save changes");
  await screen.findByText("Product groups and booking rules saved.");
  expect(axiosInstance.put).toHaveBeenCalledWith("/product-groups", { ...stored, successPromotionId: null });
});

it.each(["denied", "unavailable"])("preserves existing IDs during group edits when promotions are %s", async state => {
  const stored = { ...initial, successPromotionId: 101, emailPromotionId: 102 };
  (useModuleAccess as jest.Mock).mockImplementation((slug: string) => ({
    canView: slug !== "storefront-promotion-management" || state !== "denied", canUpdate: true,
  }));
  (axiosInstance.get as jest.Mock).mockImplementation(async (url: string) => {
    if (url === "/product-groups") return { data: stored };
    throw new Error("Offline");
  });
  await openGroups();
  expect(axiosInstance.get).toHaveBeenCalledTimes(state === "denied" ? 1 : 2);
  expect(Boolean(screen.queryByText("Could not load discount codes"))).toBe(state === "unavailable");
  expect(codeField()).toBeDisabled();
  click("Move Food tour down");
  click("Save changes");
  await screen.findByText("Product groups and booking rules saved.");
  expect(axiosInstance.put).toHaveBeenCalledWith("/product-groups", {
    ...stored, groups: [{ ...stored.groups[0], productIds: [34, 48] }],
  });
});

it("retries a malformed code list without losing a group edit or its saved code", async () => {
  (axiosInstance.get as jest.Mock)
    .mockResolvedValueOnce({ data: { ...initial, successPromotionId: percent.id } })
    .mockResolvedValueOnce({ data: { data: [percent, percent] } });
  await openGroups();
  expect(codeField()).toBeDisabled();
  change("Group name", "New picks");
  click("Retry discount codes");
  await screen.findByDisplayValue("HELLO10 · 10% off");
  expect(screen.getByLabelText("Group name")).toHaveValue("New picks");
  expect(axiosInstance.put).not.toHaveBeenCalled();
});

it("does not fetch or expose groups to a product-scoped user", () => {
  setup([4]);
  expect(screen.queryByRole("tab", { name: "Product groups" })).not.toBeInTheDocument();
  expect(axiosInstance.get).not.toHaveBeenCalled();
});

it("shows a read-only editor when only catalogue view is granted", async () => {
  (useModuleAccess as jest.Mock).mockReturnValue({ canView: true, canUpdate: false });
  await openGroups();
  expect(screen.getByLabelText("Group name")).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add range" })).toBeDisabled();
  tab("Confirmation email");
  expect(screen.getByLabelText("Default group")).toBeDisabled();
  expect(codeField()).toBeDisabled();
  expect(screen.getByRole("button", { name: "Add range" })).toBeDisabled();
  expect(screen.queryByRole("button", { name: "Save changes" })).not.toBeInTheDocument();
});
