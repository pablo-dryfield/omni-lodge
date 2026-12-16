import { MantineProvider } from "@mantine/core";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { fetchAffiliateLinkChoices } from "../../api/affiliates";
import { listPhotos } from "../../api/affiliatePhotos";
import { partnerApi } from "../../api/partners";
import AffiliatePhotos, { PhotoGallery } from "./AffiliatePhotos";
import { downloadGallery } from "./photoFiles";

jest.mock("../../api/affiliates", () => ({ fetchAffiliateLinkChoices: jest.fn() }));
jest.mock("../../api/partners", () => ({ partnerApi: { get: jest.fn() } }));
jest.mock("../../api/affiliatePhotos", () => ({ listPhotos: jest.fn() }));
jest.mock("./photoFiles", () => ({ downloadGallery: jest.fn() }));

const root = "https://krawlthroughkrakow.com/";
const options = {
  sites: [{ url: root, label: "KTK" }],
  products: [{ id: 28, label: "Pub Crawl", url: root }, { id: 32, label: "NYE Pub Crawl", url: root + "new-years-eve/" }],
  pages: [{ label: "How to Join", url: root + "about-us/how-to-join/" }],
};
const photos = [
  { id: "cover", alt: "Pub Crawl cover", url: root + "cover.jpg" },
  { id: "group", alt: "Pub Crawl group", url: root + "group.jpg" },
];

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
  (fetchAffiliateLinkChoices as jest.Mock).mockResolvedValue(options);
  (listPhotos as jest.Mock).mockResolvedValue(photos);
});

it("previews the next photo, downloads that JPG and supports a whole gallery ZIP", async () => {
  render(<MantineProvider><AffiliatePhotos/></MantineProvider>);
  fireEvent.click(await screen.findByRole("button", { name: "Preview photo 1 of 2" }));
  const modal = within(await screen.findByRole("dialog"));
  fireEvent.click(modal.getByLabelText("Next photo"));
  await waitFor(() => expect(modal.getByAltText("Pub Crawl group")).toBeVisible());
  fireEvent.click(modal.getByLabelText("Download photo 2 as JPG"));
  expect(downloadGallery).toHaveBeenCalledWith(expect.objectContaining({ destination: "product:28" }), "Pub Crawl", photos, expect.anything(), expect.anything(), 1);
  fireEvent.keyDown(modal.getByLabelText("Next photo"), { key: "Escape" });
  await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  fireEvent.click(screen.getByText("Download all (.zip)"));
  await waitFor(() => expect(downloadGallery).toHaveBeenLastCalledWith(expect.objectContaining({ destination: "product:28" }), "Pub Crawl", photos, expect.anything(), expect.anything(), undefined));
});

it("uses the partner account for the picker and page galleries, including Homepage", async () => {
  (partnerApi.get as jest.Mock).mockResolvedValue(options);
  render(<MantineProvider><AffiliatePhotos partnerId={2} userId={6}/></MantineProvider>);
  await screen.findByAltText("Pub Crawl cover");
  expect(fetchAffiliateLinkChoices).not.toHaveBeenCalled();
  expect(partnerApi.get).toHaveBeenCalledWith(2, "tracking-links/destinations", { userId: 6 });
  fireEvent.click(screen.getByLabelText("Product or Page", { selector: "input" }));
  (listPhotos as jest.Mock).mockResolvedValue([]);
  fireEvent.click(await screen.findByRole("option", { name: /KTK · Homepage/ }));
  await screen.findByText(/No photos available/);
  expect(listPhotos).toHaveBeenLastCalledWith({ partnerId: 2, userId: 6, destination: "page:" + root }, expect.anything());
  expect(screen.queryByAltText("Pub Crawl cover")).toBeNull();
});

it("cancels the previous request when the destination changes and can recover from an error", async () => {
  (listPhotos as jest.Mock).mockImplementationOnce(() => new Promise(() => {})).mockRejectedValueOnce(new Error("offline"));
  const gallery = (id: number) => <MantineProvider><PhotoGallery destination={"product:" + id} label="Crawl" /></MantineProvider>;
  const view = render(gallery(28));
  const signal = (listPhotos as jest.Mock).mock.calls[0][1] as AbortSignal;
  view.rerender(gallery(32));
  expect(signal.aborted).toBe(true);
  fireEvent.click(await screen.findByText("Try again"));
  await screen.findByAltText("Pub Crawl group");
  expect(listPhotos).toHaveBeenLastCalledWith(expect.objectContaining({ destination: "product:32" }), expect.anything());
});
