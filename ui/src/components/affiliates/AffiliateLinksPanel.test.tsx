import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { checkAffiliateLink, fetchAffiliateLinkChoices, fetchAffiliateLinks, saveAffiliateLink } from "../../api/affiliates";
import { partnerApi } from "../../api/partners";
import { listPhotos } from "../../api/affiliatePhotos";
import AffiliateLinksPanel from "./AffiliateLinksPanel";

jest.mock("../../api/affiliates", () => ({
  fetchAffiliateLinks: jest.fn(), fetchAffiliateLinkChoices: jest.fn(),
  checkAffiliateLink: jest.fn(), saveAffiliateLink: jest.fn(),
}));
jest.mock("../../api/partners", () => ({ partnerApi: { get: jest.fn(), post: jest.fn() }, partnerError: String }));
jest.mock("../../api/affiliatePhotos", () => ({ listPhotos: jest.fn() }));

const ktk = "https://krawlthroughkrakow.com/";
const food = "https://foodtourkrakow.com/";
const nye = ktk + "new-years-eve/";
const account = {
  currentUserId: 7, canManageAll: false, links: [], hints: {},
  users: [{ id: 7, fullName: "Example Tours", active: true }],
  destinations: [{ label: "Krawl Through Krakow", url: ktk }, { label: "Food Tour Krakow", url: food }],
};
const choices = {
  products: [
    { id: 28, label: "Pub Crawl", url: ktk },
    { id: 32, label: "NYE Pub Crawl", url: nye },
    { id: 48, label: "Food Tour Krakow", url: food },
    { id: 49, label: "Krakow: Late Night Bites", url: food },
    { id: 37, label: "Life Drawing Session", url: ktk + "store2/life-drawing-session-37/" },
  ],
  pages: [
    { label: "How to Join", url: ktk + "about-us/how-to-join/" },
    { label: "New Year’s Eve", url: nye },
  ],
};

beforeAll(() => {
  window.matchMedia = (media) => ({
    matches: false, media, onchange: null, addListener() {}, removeListener() {},
    addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true,
  });
  global.ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
  HTMLElement.prototype.scrollIntoView = jest.fn();
});
beforeEach(() => {
  jest.resetAllMocks();
  (fetchAffiliateLinks as jest.Mock).mockResolvedValue(account);
  (fetchAffiliateLinkChoices as jest.Mock).mockResolvedValue(choices);
  (checkAffiliateLink as jest.Mock).mockResolvedValue({ available: true, tags: {} });
  (saveAffiliateLink as jest.Mock).mockResolvedValue(account);
});

const picker = () => screen.getByLabelText(/^Product or Page\s*\*?$/, { selector: "input" });
const destination = () => screen.getByLabelText(/Destination page/);
const preview = () => screen.getByRole("link", { name: /Open preview/ });
const waitForAvailable = () => screen.findByText("This tracking combination is available.", {}, { timeout: 5000 });
const choose = async (label: string, group = "Products") => {
  fireEvent.click(picker());
  fireEvent.click(await screen.findByText(group));
  fireEvent.click(await screen.findByText(label, { selector: '[role="option"] p' }));
};
const open = async (props = {}, action = "Create link") => {
  render(<MantineProvider><AffiliateLinksPanel {...props} /></MantineProvider>);
  fireEvent.click(await screen.findByRole("button", { name: action }));
  await screen.findByPlaceholderText("Search products or pages");
};

it("keeps the editor and draft open when Escape closes a photo preview", async () => {
  (listPhotos as jest.Mock).mockResolvedValue([{ id: "photo", alt: "Crawl", url: ktk + "cover.jpg" }]);
  await open();
  fireEvent.change(screen.getByLabelText(/Link name/), { target: { value: "Winter" } });
  fireEvent.click(screen.getByText("View photos"));
  fireEvent.click(await screen.findByLabelText("Preview photo 1 of 1"));
  const previewDialog = await screen.findByRole("dialog", { name: "Homepage" });
  fireEvent.keyDown(previewDialog, { key: "Escape" });
  await waitFor(() => expect(previewDialog).not.toBeInTheDocument());
  expect(await screen.findByRole("dialog", { name: "Create tracking link" })).toBeVisible();
  expect(screen.getByLabelText(/Link name/)).toHaveValue("Winter");
});

it("shows photos for the current homepage and changes to the chosen product without losing the draft", async () => {
  (listPhotos as jest.Mock).mockResolvedValue([]);
  await open();
  fireEvent.change(screen.getByLabelText(/Link name/), { target: { value: "Winter" } });
  fireEvent.click(screen.getByText("View photos"));
  await screen.findByText("No photos available for Homepage.");
  expect(listPhotos).toHaveBeenLastCalledWith(expect.objectContaining({ destination: "page:" + ktk }), expect.anything());
  await choose("NYE Pub Crawl");
  await screen.findByText("No photos available for NYE Pub Crawl.");
  expect(listPhotos).toHaveBeenLastCalledWith(expect.objectContaining({ destination: "product:32" }), expect.anything());
  expect(screen.getByLabelText(/Link name/)).toHaveValue("Winter");
  expect(saveAffiliateLink).not.toHaveBeenCalled();
});

it("defaults to the website, groups choices, then previews and saves the NYE information URL with all tags", async () => {
  await open();
  expect(picker()).toBeRequired();
  expect(picker()).toHaveValue("Homepage");
  expect(destination()).toHaveValue(ktk);
  fireEvent.change(screen.getByLabelText(/Link name/), { target: { value: "Winter" } });
  fireEvent.change(screen.getByLabelText(/^Campaign/, { selector: "input" }), { target: { value: "winter" } });
  fireEvent.click(picker());
  expect(await screen.findByRole("option", { name: "Homepage" })).toHaveAttribute("aria-selected", "true");
  expect(await screen.findByText("Products")).toBeInTheDocument();
  expect(screen.getByText("Other Pages")).toBeInTheDocument();
  expect(screen.queryByText("NYE Pub Crawl")).not.toBeInTheDocument();
  expect(screen.queryByText("How to Join")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Products"));
  fireEvent.click(screen.getByText("NYE Pub Crawl"));
  expect(destination()).toHaveValue(nye);
  expect(preview()).toHaveAttribute("href", nye + "?utm_source=example-tours&utm_medium=affiliate&utm_campaign=winter");
  const save = screen.getByRole("button", { name: "Save link" });
  await waitForAvailable();
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(await screen.findByText(/Link saved/)).toBeInTheDocument();
  expect(saveAffiliateLink).toHaveBeenCalledWith(expect.objectContaining({
    userId: 7, destinationUrl: nye, utmSource: "example-tours", utmMedium: "affiliate", utmCampaign: "winter",
  }));
});

it("uses partner-scoped choices and keeps shared homepage products distinct", async () => {
  (partnerApi.get as jest.Mock).mockResolvedValueOnce(account).mockResolvedValueOnce(choices);
  await open({ partnerId: 9, scopeAffiliateId: 7 });
  expect(partnerApi.get).toHaveBeenCalledWith(9, "tracking-links/destinations", { userId: 7 });
  expect(fetchAffiliateLinkChoices).not.toHaveBeenCalled();
  await choose("Food Tour Krakow");
  expect(screen.getByLabelText("Website", { selector: "input" })).toHaveValue("Food Tour Krakow");
  expect(destination()).toHaveValue(food);
  fireEvent.change(picker(), { target: { value: "late bites" } });
  fireEvent.click(await screen.findByText("Krakow: Late Night Bites"));
  expect(picker()).toHaveValue("Krakow: Late Night Bites");
  expect(destination()).toHaveValue(food);
  await choose("Life Drawing Session");
  expect(destination()).toHaveValue(ktk + "store2/life-drawing-session-37/");
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole("option", { name: "Homepage" }));
  expect(picker()).toHaveValue("Homepage");
  expect(destination()).toHaveValue(ktk);
});

it("preserves an existing custom URL on edit and identifies manual destinations", async () => {
  const url = food + "tours?lang=en#details";
  (fetchAffiliateLinks as jest.Mock).mockResolvedValue({ ...account, canManageAll: true, links: [{
    managedLink: true, id: "1", userId: 7, ownerName: "Example Tours", version: "v1",
    destinationUrl: url, url, label: "Tours", utmSource: "test", utmMedium: "affiliate", utmCampaign: "winter",
  }] });
  await open({}, "Edit link");
  expect(destination()).toHaveValue(url);
  expect(picker()).toHaveValue("Custom URL");
  await choose("How to Join", "Other Pages");
  expect(destination()).toHaveValue(ktk + "about-us/how-to-join/");
  fireEvent.change(destination(), { target: { value: url } });
  expect(picker()).toHaveValue("Custom URL");
  expect(screen.getByLabelText("Website", { selector: "input" })).toHaveValue("Food Tour Krakow");
  expect(preview()).toHaveAttribute("href", food + "tours?lang=en&utm_source=test&utm_medium=affiliate&utm_campaign=winter#details");
});

it("leaves manual destinations usable if the suggestions cannot load", async () => {
  (fetchAffiliateLinkChoices as jest.Mock).mockRejectedValue(new Error("Offline"));
  await open();
  expect(await screen.findByText(/Suggestions unavailable/)).toBeInTheDocument();
  expect(picker()).toHaveValue("Homepage");
  fireEvent.change(destination(), { target: { value: food + "blog" } });
  expect(preview()).toHaveAttribute("href", food + "blog?utm_source=example-tours&utm_medium=affiliate");
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole("option", { name: "Homepage" }));
  expect(destination()).toHaveValue(food);
  expect(preview()).toHaveAttribute("href", food + "?utm_source=example-tours&utm_medium=affiliate");
});

it("saves the chosen website's homepage by default and blocks an empty destination", async () => {
  (fetchAffiliateLinks as jest.Mock).mockResolvedValue({
    ...account, destinations: [{ label: "KTK", url: ktk + "gallery/" }, ...account.destinations.slice(1)],
  });
  await open();
  expect(destination()).toHaveValue(ktk);
  fireEvent.click(screen.getByLabelText("Website", { selector: "input" }));
  fireEvent.click(await screen.findByText("Food Tour Krakow", { selector: '[role="option"] span' }));
  expect(destination()).toHaveValue(food);
  expect(picker()).toHaveValue("Homepage");
  fireEvent.change(screen.getByLabelText(/Link name/), { target: { value: "Home" } });
  fireEvent.change(screen.getByLabelText(/^Campaign/, { selector: "input" }), { target: { value: "blog" } });
  const save = screen.getByRole("button", { name: "Save link" });
  await waitForAvailable();
  expect(save).toBeEnabled();
  fireEvent.change(destination(), { target: { value: "" } });
  expect(save).toBeDisabled();
  fireEvent.click(picker());
  fireEvent.click(await screen.findByRole("option", { name: "Homepage" }));
  await waitForAvailable();
  expect(save).toBeEnabled();
  fireEvent.click(save);
  expect(await screen.findByText(/Link saved/)).toBeInTheDocument();
  expect(saveAffiliateLink).toHaveBeenCalledWith(expect.objectContaining({ destinationUrl: food, utmCampaign: "blog" }));
});

it("folds the groups independently, searches across closed groups and resets on reopen", async () => {
  await open();
  fireEvent.click(picker());
  fireEvent.click(await screen.findByText("Products"));
  const rows = screen.getAllByText(/^(Pub Crawl|NYE Pub Crawl|Food Tour Krakow|Krakow: Late Night Bites|Life Drawing Session)$/, {
    selector: '[role="option"] p',
  });
  expect(rows.map(row => row.textContent)).toEqual(choices.products.map(product => product.label));
  expect(screen.queryByText("How to Join")).not.toBeInTheDocument();
  fireEvent.click(screen.getByText("Other Pages"));
  fireEvent.click(screen.getByText("Products"));
  expect(screen.queryByText("NYE Pub Crawl")).not.toBeInTheDocument();
  expect(screen.getByText("How to Join")).toBeInTheDocument();
  expect(destination()).toHaveValue(ktk);
  fireEvent.blur(picker());
  fireEvent.click(picker());
  expect(screen.queryByText("How to Join")).not.toBeInTheDocument();
  expect(screen.queryByText("NYE Pub Crawl")).not.toBeInTheDocument();
  fireEvent.change(picker(), { target: { value: "nye" } });
  fireEvent.click(await screen.findByText("NYE Pub Crawl"));
  expect(destination()).toHaveValue(nye);
});
