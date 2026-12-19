import { MantineProvider } from "@mantine/core";
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from "@testing-library/react";
import ProductsList from "./ProductsList";
import { useAppDispatch, useAppSelector } from "../../store/hooks";
import { createProduct, updateProduct, removeProductImageFile } from "../../actions/productActions";
import { getProductVideos, uploadProductVideo } from "../../actions/productVideoActions";
import type { ReactNode } from "react";
import type { StorefrontProductConfig } from "../../types/products/Product";

jest.mock("../../store/hooks", () => ({ useAppDispatch: jest.fn(), useAppSelector: jest.fn() }));
jest.mock("../../hooks/useModuleAccess", () => ({ useModuleAccess: () => ({ ready: true, canView: true, canCreate: true, canUpdate: true, canDelete: false }) }));
jest.mock("../../actions/productActions", () => ({
  fetchProducts: jest.fn(() => ({ type: "fetchProducts" })),
  createProduct: jest.fn((payload) => ({ type: "createProduct", payload })),
  updateProduct: jest.fn((payload) => ({ type: "updateProduct", payload })),
  deleteProduct: jest.fn(), removeProductImageFile: jest.fn(),
}));
jest.mock("../../actions/productTypeActions", () => ({ fetchProductTypes: () => ({ type: "fetchTypes" }) }));
jest.mock("../../actions/productVideoActions", () => ({ getProductVideos: jest.fn(), uploadProductVideo: jest.fn() }));
jest.mock("./ProductMediaEditor", () => () => <div>Product media</div>);
jest.mock("./MeetingPointPhotoEditor", () => ({ onChange, onUploaded }: {
  onChange: (patch: { photoUrl: string }) => void; onUploaded: (url: string) => void;
}) => <button onClick={() => {
  const url = 'https://media.example.com/new-meeting.jpg';
  onUploaded(url); onChange({ photoUrl: url });
}}>Upload test meeting photo</button>);
jest.mock("../storefront/StorefrontRulesEditors", () => ({
  cleanProductStorefrontConfig: (config: StorefrontProductConfig) => config,
  ProductStorefrontRulesEditor: ({ value, onChange, meetingPointPhoto }: { value: StorefrontProductConfig; onChange: (config: StorefrontProductConfig) => void; meetingPointPhoto?: ReactNode }) => (
    <>
      {meetingPointPhoto}
      <button onClick={() => onChange({ ...value, defaultStartTime: "20:00" })}>Set normal start time</button>
      <button onClick={() => onChange({ ...value, content: { ...value.content, description: "Updated long description" } })}>Update normal description</button>
    </>
  ),
}));

const dispatchMock = jest.fn();
const testTheme = { components: {
  Modal: { defaultProps: { transitionProps: { duration: 0 } } },
  Menu: { defaultProps: { transitionProps: { duration: 0 } } },
  Accordion: { defaultProps: { transitionDuration: 0 } },
  Select: { defaultProps: { comboboxProps: { withinPortal: false, transitionProps: { duration: 0 } } } },
} };
const originalConfig = {
  defaultStartTime: "21:00", phoneRequired: true,
  content: { summary: "Original summary" },
  duration: "3 hours", faqs: [{ question: "Vegetarian?", answer: "Yes" }],
};
let storedConfig: StorefrontProductConfig = originalConfig;
let roleSlug: string;
let productScope: number[];
let includeCover: boolean;
const defaultVideo = {
  assetId: "ktk-highlights-v1", visible: true,
  gallery: { enabled: true, label: "Watch the highlights" },
  booking: { enabled: true, label: "WATCH OUR PUB CRAWL!" },
};
const cover = { url: "https://media.example.com/product.jpg", alt: "The tour", order: 1 };
const uploaded = { assetId: "new-video", url: "https://media.example.com/new-video.mp4" };

jest.setTimeout(20_000);
beforeAll(() => configure({ asyncUtilTimeout: 5000 }));
afterAll(() => configure({ asyncUtilTimeout: 1000 }));

it('keeps a saved meeting photo if refreshing the product list fails', async () => {
  await openEdit();
  fireEvent.click(screen.getByRole('button', { name: 'Upload test meeting photo' }));
  dispatchMock.mockReturnValueOnce({ unwrap: () => Promise.resolve({}) })
    .mockReturnValueOnce({ unwrap: () => Promise.reject(new Error('List refresh failed')) });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await finishMockedRequests();
  await screen.findByText('List refresh failed');
  expect(updateProduct).toHaveBeenCalledWith(expect.objectContaining({ productData: expect.objectContaining({
    storefrontConfig: expect.objectContaining({ content: expect.objectContaining({ meetingPoint: {
      photoUrl: 'https://media.example.com/new-meeting.jpg',
    } }) }),
  }) }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(removeProductImageFile).not.toHaveBeenCalled();
});

it('cleans up an unsaved meeting photo when the editor is cancelled', async () => {
  await openEdit();
  fireEvent.click(screen.getByRole('button', { name: 'Upload test meeting photo' }));
  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(removeProductImageFile).toHaveBeenCalledWith(48, 'https://media.example.com/new-meeting.jpg');
  expect(updateProduct).not.toHaveBeenCalled();
});

// The action creators are mocked, so explicitly flush their resolved promises.
const finishMockedRequests = async () => { await act(async () => { await Promise.resolve(); }); };

beforeEach(() => {
  jest.clearAllMocks();
  storedConfig = originalConfig;
  roleSlug = "manager";
  productScope = [];
  includeCover = false;
  (getProductVideos as jest.Mock).mockResolvedValue({
    assets: [{ assetId: defaultVideo.assetId, url: "https://media.example.com/highlights.mp4" }, uploaded],
    defaultVideo,
  });
  dispatchMock.mockReturnValue({ unwrap: () => Promise.resolve({}) });
  (useAppDispatch as jest.Mock).mockReturnValue(dispatchMock);
  (useAppSelector as jest.Mock).mockImplementation((select) => select({
    products: [{ loading: false, error: null, data: [{ data: [{
      id: 48, name: "Food Tour", productTypeId: 3, price: 200, storefrontConfig: storedConfig,
      images: includeCover ? [cover] : [], imageUrl: includeCover ? cover.url : null,
    }] }] }],
    productTypes: [{ data: [{ data: [{ id: 3, name: "Food Tour" }] }] }],
    session: { loggedUserId: 1, roleSlug },
    accessControl: { productTypeIds: productScope },
  }));
  Object.defineProperty(window, "matchMedia", { writable: true, value: jest.fn().mockImplementation((query) => ({
    matches: false, media: query, onchange: null, addListener: jest.fn(), removeListener: jest.fn(),
    addEventListener: jest.fn(), removeEventListener: jest.fn(), dispatchEvent: jest.fn(),
  })) });
  Object.defineProperty(global, "ResizeObserver", { configurable: true, writable: true, value: class {
    observe = jest.fn(); unobserve = jest.fn(); disconnect = jest.fn();
  } });
  Element.prototype.scrollIntoView = jest.fn();
});

const openEdit = async () => {
  render(<MantineProvider theme={testTheme}><ProductsList /></MantineProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Product actions" }));
  fireEvent.click(await screen.findByRole("menuitem", { name: "Edit product" }));
  fireEvent.click(await screen.findByRole("button", { name: /Advanced storefront JSON/ }));
  return screen.getByLabelText("Additional storefront fields (JSON)");
};

describe("product video", () => {
  beforeEach(() => { includeCover = true; });
  const save = async () => {
    fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
    await finishMockedRequests();
    const update = (updateProduct as unknown as jest.Mock).mock.calls[0][0];
    expect(update.productData.images).toEqual([cover]);
    expect(update.productData.imageUrl).toEqual(cover.url);
    expect(removeProductImageFile).not.toHaveBeenCalled();
    return update.productData.storefrontConfig as StorefrontProductConfig;
  };

  it.each(["manager", "scoped administrator"])("preserves managed settings without fetching the library for %s", async role => {
    if (role === "scoped administrator") {
      roleSlug = "administrator";
      productScope = [3];
    }
    storedConfig = { ...originalConfig, content: { ...originalConfig.content, highlightVideo: defaultVideo },
      highlightVideoReadyId: defaultVideo.assetId };
    const input = await openEdit();
    expect((input as HTMLTextAreaElement).value).not.toContain("highlightVideo");
    expect(getProductVideos).not.toHaveBeenCalled();
    expect(screen.queryByText("Product video")).not.toBeInTheDocument();
    expect(await save()).toEqual(storedConfig);
  });

  it("inherits defaults, keeps MP4s unloaded until preview, and edits both positions independently", async () => {
    roleSlug = "owner";
    const json = await openEdit();
    expect(await screen.findByLabelText("Video library")).toHaveValue(defaultVideo.assetId);
    expect(screen.queryByLabelText("Product video playback")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Watch the highlights" }));
    const player = screen.getByLabelText("Product video playback");
    expect(player).toHaveAttribute("src", "https://media.example.com/highlights.mp4");
    fireEvent.keyDown(player, { key: "Escape" });
    await waitFor(() => expect(screen.queryByLabelText("Product video playback")).toBeNull());
    fireEvent.change(screen.getByLabelText("Booking button text"), { target: { value: "<bold>" } });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Booking button text"), { target: { value: "Play the tour" } });
    fireEvent.change(screen.getByLabelText("Gallery button text"), { target: { value: "See the tour" } });
    fireEvent.click(screen.getByLabelText("On the photo gallery"));
    expect(screen.queryByRole("button", { name: "See the tour" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Play the tour" })).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Under the experience name"));
    expect(screen.getByText("Select a position to show a video button.")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Under the experience name"));
    fireEvent.change(json, { target: { value: '{"content":{"card":{"subtitle":"New info"}}}' } });
    expect(await save()).toEqual({
      defaultStartTime: "21:00", phoneRequired: true, content: {
        ...originalConfig.content, card: { subtitle: "New info" },
        highlightVideo: { ...defaultVideo, gallery: { enabled: false, label: "See the tour" },
          booking: { enabled: true, label: "Play the tour" } },
      },
    });
  });

  it("detaches a default video explicitly, preserving the library and cover photo", async () => {
    roleSlug = "administrator";
    await openEdit();
    fireEvent.click(await screen.findByRole("button", { name: "Detach from product" }));
    expect(screen.getByLabelText("Video library")).toHaveValue("");
    expect(screen.queryByLabelText("Booking button text")).not.toBeInTheDocument();
    expect((await save()).content?.highlightVideo).toBeNull();
  });

  it("restores inheritance from a saved detachment, without pinning a specific asset", async () => {
    roleSlug = "administrator";
    storedConfig = { ...originalConfig, content: { ...originalConfig.content, highlightVideo: null } };
    await openEdit();
    fireEvent.click(await screen.findByRole("button", { name: "Restore product default" }));
    expect(screen.getByLabelText("Video library")).toHaveValue(defaultVideo.assetId);
    expect(await save()).toEqual(originalConfig);
  });

  it("undoes local changes and saves a shared video as hidden with both placements retained", async () => {
    roleSlug = "admin";
    await openEdit();
    const library = await screen.findByLabelText("Video library");
    fireEvent.change(library, { target: { value: uploaded.assetId } });
    fireEvent.click(screen.getByRole("button", { name: "Undo video changes" }));
    expect(library).toHaveValue(defaultVideo.assetId);
    fireEvent.change(library, { target: { value: uploaded.assetId } });
    fireEvent.click(screen.getByLabelText("Show video on storefront"));
    expect(screen.getByLabelText("Under the experience name")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Watch the highlights" })).not.toBeInTheDocument();
    expect((await save()).content?.highlightVideo).toEqual({ ...defaultVideo, visible: false, assetId: uploaded.assetId });
  });

  it("blocks saving until processing completes, then attaches the ready video only on save", async () => {
    roleSlug = "owner";
    (getProductVideos as jest.Mock).mockResolvedValueOnce({ assets: [] });
    let finish!: () => void;
    (uploadProductVideo as jest.Mock).mockImplementationOnce((_id, _file, _signal, progress) => {
      progress({ stage: "processing", percent: 100 });
      return new Promise(resolve => { finish = () => resolve(uploaded); });
    });
    await openEdit();
    fireEvent.change(await screen.findByLabelText("Product video file"), {
      target: { files: [new File(["test"], "tour.mp4", { type: "video/mp4" })] },
    });
    expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
    await act(async () => { finish(); });
    expect(screen.getByLabelText("Video library")).toHaveValue(uploaded.assetId);
    expect(updateProduct).not.toHaveBeenCalled();
    expect((await save()).content?.highlightVideo).toEqual({
      assetId: uploaded.assetId, visible: true, gallery: defaultVideo.gallery,
      booking: { enabled: true, label: "Watch video" },
    });
  });

  it("keeps the previous settings and unlocks the editor after a failed upload", async () => {
    roleSlug = "admin";
    (uploadProductVideo as jest.Mock).mockRejectedValueOnce(new Error("Unsupported codec"));
    await openEdit();
    fireEvent.change(await screen.findByLabelText("Product video file"), {
      target: { files: [new File(["test"], "tour.mp4", { type: "video/mp4" })] },
    });
    expect(await screen.findByText("Unsupported codec")).toBeInTheDocument();
    expect(screen.getByLabelText("Video library")).toHaveValue(defaultVideo.assetId);
    expect(await save()).toEqual(originalConfig);
  });

  it("can hide an existing video even when the shared library is unavailable", async () => {
    roleSlug = "admin";
    storedConfig = { ...originalConfig, content: { ...originalConfig.content, highlightVideo: defaultVideo } };
    (getProductVideos as jest.Mock).mockRejectedValueOnce(new Error("Offline"));
    await openEdit();
    expect(await screen.findByText(/Unable to load the video library/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Show video on storefront"));
    expect((await save()).content?.highlightVideo).toEqual({ ...defaultVideo, visible: false });
  });
});

it("loads custom fields, formats them and saves alongside the latest normal settings", async () => {
  const input = await openEdit();
  expect(JSON.parse((input as HTMLTextAreaElement).value)).toEqual({
    duration: originalConfig.duration, faqs: originalConfig.faqs,
  });
  expect(screen.getByText(/Never enter passwords/)).toBeInTheDocument();
  fireEvent.change(input, { target: { value: '{"duration":"4 hours","inclusions":["Guide"]}' } });
  fireEvent.click(screen.getByRole("button", { name: "Format JSON" }));
  expect(input).toHaveValue(JSON.stringify({ duration: "4 hours", inclusions: ["Guide"] }, null, 2));
  fireEvent.click(screen.getByRole("button", { name: "Set normal start time" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await finishMockedRequests();
  await waitFor(() => expect(updateProduct).toHaveBeenCalledWith({
    productId: 48, productData: expect.objectContaining({ storefrontConfig: {
      defaultStartTime: "20:00", phoneRequired: true, content: originalConfig.content,
      duration: "4 hours", inclusions: ["Guide"],
    } }),
  }));
  await waitFor(() => expect(screen.queryByLabelText(/^Product name/)).not.toBeInTheDocument());
});

it.each(['{"duration":}', '[]', '{"phoneRequired":false}', '{"content":{"description":"Blocked"}}', '{"content":null}', '{"content":{"highlightVideo":null}}', '{"highlightVideoReadyId":"anything"}'])("blocks saving invalid or protected JSON %s and allows correction", async (text) => {
  const input = await openEdit();
  fireEvent.change(input, { target: { value: text } });
  expect(input).toHaveAttribute("aria-invalid", "true");
  expect(screen.getByRole("button", { name: "Save changes" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Format JSON" })).toBeDisabled();
  expect(updateProduct).not.toHaveBeenCalled();
  fireEvent.change(input, { target: { value: "{}" } });
  expect(screen.getByRole("button", { name: "Save changes" })).not.toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await finishMockedRequests();
  await waitFor(() => expect(updateProduct).toHaveBeenCalledWith(expect.objectContaining({
    productData: expect.objectContaining({ storefrontConfig: {
      defaultStartTime: "21:00", phoneRequired: true, content: originalConfig.content,
    } }),
  })));
  await waitFor(() => expect(screen.queryByLabelText(/^Product name/)).not.toBeInTheDocument());
});

it("starts new products with an empty custom object and discards unsaved drafts on close", async () => {
  const input = await openEdit();
  fireEvent.change(input, { target: { value: '{"duration":"unsaved"}' } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  fireEvent.click(screen.getByRole("button", { name: "Add product" }));
  fireEvent.click(await screen.findByRole("button", { name: /Advanced storefront JSON/ }));
  expect(screen.getByLabelText("Additional storefront fields (JSON)")).toHaveValue("{}");
  expect(updateProduct).not.toHaveBeenCalled();
  expect(createProduct).not.toHaveBeenCalled();
});

it("creates a new product with direct custom fields", async () => {
  render(<MantineProvider theme={testTheme}><ProductsList /></MantineProvider>);
  fireEvent.click(screen.getByRole("button", { name: "Add product" }));
  fireEvent.change(await screen.findByLabelText(/^Product name/), { target: { value: "New tour" } });
  fireEvent.click(screen.getByLabelText(/^Product type/, { selector: "input" }));
  fireEvent.click(await screen.findByRole("option", { name: "Food Tour" }));
  fireEvent.click(screen.getByRole("button", { name: /Advanced storefront JSON/ }));
  fireEvent.change(screen.getByLabelText("Additional storefront fields (JSON)"), {
    target: { value: '{"durationMinutes":120,"content":{"card":{"subtitle":"Local flavours","description":"Short card copy","stats":[{"icon":"plate","count":5,"label":"Tastings"}]}}}' },
  });
  fireEvent.click(screen.getByRole("button", { name: "Create product" }));
  await finishMockedRequests();
  await waitFor(() => expect(createProduct).toHaveBeenCalledWith(expect.objectContaining({
    name: "New tour", productTypeId: 3,
    storefrontConfig: { durationMinutes: 120, content: { card: {
      subtitle: "Local flavours", description: "Short card copy",
      stats: [{ icon: "plate", count: 5, label: "Tastings" }],
    } } },
  })));
  await waitFor(() => expect(screen.queryByLabelText(/^Product name/)).not.toBeInTheDocument());
});

it("edits and reloads card content while preserving normal long descriptions and booking rules", async () => {
  const card = { subtitle: "Food tour", description: "Short description", stats: [{ icon: "plate", count: 10, label: "Tastings" }] };
  storedConfig = { ...originalConfig, durationMinutes: 180, content: { ...originalConfig.content, description: "Long description", card } };
  const input = await openEdit();
  const initialAdvanced = JSON.parse((input as HTMLTextAreaElement).value);
  expect(initialAdvanced.content).toEqual({ card });
  expect(initialAdvanced.durationMinutes).toBe(180);
  const updatedCard = { ...card, subtitle: "New subtitle", description: "New short description" };
  const advanced = { ...initialAdvanced, durationMinutes: 150, content: { card: updatedCard } };
  fireEvent.change(input, { target: { value: JSON.stringify(advanced) } });
  fireEvent.click(screen.getByRole("button", { name: "Format JSON" }));
  expect(input).toHaveValue(JSON.stringify(advanced, null, 2));
  fireEvent.click(screen.getByRole("button", { name: "Update normal description" }));
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await finishMockedRequests();
  await waitFor(() => expect(screen.queryByLabelText(/^Product name/)).not.toBeInTheDocument());
  storedConfig = (updateProduct as unknown as jest.Mock).mock.calls[0][0].productData.storefrontConfig;
  expect(storedConfig).toEqual({
    ...originalConfig, durationMinutes: 150,
    content: { summary: "Original summary", description: "Updated long description", card: updatedCard },
  });
  cleanup();
  const reloadedInput = await openEdit();
  expect(JSON.parse((reloadedInput as HTMLTextAreaElement).value)).toEqual(advanced);
  fireEvent.click(screen.getByRole("button", { name: "Save changes" }));
  await finishMockedRequests();
  expect(updateProduct).toHaveBeenLastCalledWith(expect.objectContaining({ productData: expect.objectContaining({ storefrontConfig: storedConfig }) }));
  await waitFor(() => expect(screen.queryByLabelText(/^Product name/)).not.toBeInTheDocument());
});
