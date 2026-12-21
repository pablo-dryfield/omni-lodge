import { MantineProvider } from "@mantine/core";
import { render, screen } from "@testing-library/react";
import {
  StorefrontActivityTimeline,
  type StorefrontJourneyEvent,
  storefrontJourneyEventDescription,
  storefrontJourneyEventSummary,
} from "./StorefrontActivityTimeline";

const event = (
  type: string,
  details: Record<string, unknown>,
): StorefrontJourneyEvent => ({
  id: "event-1",
  type,
  source: "client",
  severity: "info",
  sequence: 1,
  occurredAt: "2026-08-29T15:07:35.000Z",
  receivedAt: "2026-08-29T15:07:36.000Z",
  details,
});

describe("storefront journey navigation", () => {
  const originalMatchMedia = window.matchMedia;
  beforeAll(() => {
    window.matchMedia = query => ({
      matches: false, media: query, onchange: null,
      addListener: () => {}, removeListener: () => {},
      addEventListener: () => {}, removeEventListener: () => {}, dispatchEvent: () => false,
    });
  });
  afterAll(() => { window.matchMedia = originalMatchMedia; });

  const link = {
    action: "link", environment: "production", placement: "Header",
    buttonLabel: "Book now", pagePath: "/about-us/how-to-join/", destination: "/store2/pub-crawl-28/#book",
  };

  it.each(["Header", "Mobile menu", "Footer", "Page content", "Floating booking button", "Storefront", "Breadcrumbs"])(
    "shows the source and intended target for a click in %s", placement => {
      const clicked = event("navigation_clicked", { ...link, placement });
      expect(storefrontJourneyEventDescription(clicked)).toBe("Clicked Book now");
      expect(storefrontJourneyEventSummary(clicked)).toBe(
        `${placement} | From /about-us/how-to-join/ | Link target /store2/pub-crawl-28/#book`,
      );
    },
  );

  it.each([
    ["open_menu", "Open menu", "Clicked Open menu"],
    ["close_menu", "Close menu", "Clicked Close menu"],
    ["toggle_submenu", "About Us", "Clicked submenu toggle for About Us"],
  ])("labels %s without inventing a destination", (action, buttonLabel, description) => {
    const clicked = event("navigation_clicked", {
      ...link, action, buttonLabel, environment: "staging", pagePath: "/staging/store/", placement: "Mobile menu",
    });
    expect(storefrontJourneyEventDescription(clicked)).toBe(description);
    expect(storefrontJourneyEventSummary(clicked)).toBe("Mobile menu · Staging | From /staging/store/");
  });

  it("strips tracking, contact details and arbitrary fragments from site paths", () => {
    const clicked = event("navigation_clicked", {
      ...link,
      pagePath: "/store/?email=private@example.org#untrusted",
      destination: "/store2/pub-crawl-28/?utm_source=private#book",
    });
    expect(storefrontJourneyEventSummary(clicked)).toBe("Header | From /store/ | Link target /store2/pub-crawl-28/#book");
    const old = event("homepage_button_clicked", {
      environment: "staging", destination: "https://krawlthroughkrakow.com/staging/store/#untrusted",
    });
    expect(storefrontJourneyEventSummary(old)).toBe("Staging | From /staging/ | Link target /staging/store/");
    expect(storefrontJourneyEventSummary(event("homepage_button_clicked", { destination: "contact:email" })))
      .toBe("From / | Link target Email contact");
    expect(storefrontJourneyEventSummary(event("navigation_clicked", {
      ...link, destination: "/store2/private-pub-crawl-31/",
    }))).toContain("Link target /store2/private-pub-crawl-31/");
  });

  it.each(["//unsafe.example.com/path", "https://user:password@other.example.com/", "javascript:alert(1)",
    "/cart/private/", "/checkout/", "/wp-login/", "/reset-password/abc/", "/private-token/", "/%2fprofile/",
    "/a/../secret/", "/store2/123456789/", "/store/01234567-abcd-efab-1234/"])(
    "omits unsafe navigation values %s", value => {
      const clicked = event("navigation_clicked", { ...link, buttonLabel: "private@example.org",
        placement: "https://unsafe.example.com/", pagePath: value, destination: value });
      expect(storefrontJourneyEventDescription(clicked)).toBe("Clicked a link");
      expect(storefrontJourneyEventSummary(clicked)).toBe("");
    },
  );

  it("renders non-clickable source and destination fields separately from a subsequent verified view", () => {
    const clicked = event("navigation_clicked", link);
    const viewed = { ...event("product_viewed", { productName: "Pub Crawl" }), id: "event-2", sequence: 2 };
    render(<MantineProvider><StorefrontActivityTimeline visits={[{
      id: "visit", browserInstanceId: null, startedAt: clicked.occurredAt, lastActivityAt: viewed.occurredAt,
      qualifiedAt: viewed.occurredAt, claritySampled: false, claritySessionId: null, events: [clicked, viewed],
    }]} /></MantineProvider>);
    expect(screen.getByText("Clicked Book now")).toBeInTheDocument();
    expect(screen.getByText("Viewed Pub Crawl")).toBeInTheDocument();
    expect(screen.getByText("From")).toBeInTheDocument();
    expect(screen.getByText(link.pagePath)).toBeInTheDocument();
    expect(screen.getByText("Link target")).toBeInTheDocument();
    expect(screen.getByText(link.destination)).toBeInTheDocument();
    expect(screen.queryByRole("link")).toBeNull();
  });
});

describe("storefront journey cart item formatting", () => {
  it("distinguishes watching from seeking and identifies the launch location", () => {
    const row = event("video_exit", { videoId: "ktk-highlights-v1", placement: "nye_booking",
      quality: "720p", durationMs: 57408, watchedMs: 20240, positionMs: 48001, reason: "close" });
    expect(storefrontJourneyEventDescription(row)).toBe("Closed pub crawl highlights early");
    expect(storefrontJourneyEventSummary(row)).toBe("NYE Pub Crawl · Booking panel | 720p | 20.2s watched (35%) | Position 48.0s");
    const other = event("video_progress", { productId: 99, placement: "product_gallery", milestone: 25 });
    expect(storefrontJourneyEventDescription(other)).toBe("Watched 25% of product video");
    expect(storefrontJourneyEventSummary(other)).toContain("Product #99 | Photo gallery");
  });
  it("identifies homepage buttons by label, placement and destination", () => {
    const clicked = event("homepage_button_clicked", {
      buttonId: "hero-halloween", buttonLabel: "Book Halloween",
      placement: "Hero: Halloweekend", destination: "/store2/halloween-pub-crawl-51/#book",
    });
    expect(storefrontJourneyEventDescription(clicked)).toBe("Clicked Book Halloween");
    expect(storefrontJourneyEventSummary(clicked)).toBe("Hero: Halloweekend | From / | Link target /store2/halloween-pub-crawl-51/#book");
    expect(storefrontJourneyEventDescription(event("homepage_button_clicked", {}))).toBe("Clicked a homepage button");
  });

  it("describes homepage views without mislabelling missing campaign data", () => {
    expect(storefrontJourneyEventDescription(event("homepage_viewed", {}))).toBe("Viewed homepage");
    expect(storefrontJourneyEventSummary(event("homepage_viewed", { campaign: "nye" }))).toBe("New Year's Eve homepage");
    expect(storefrontJourneyEventSummary(event("homepage_viewed", { campaign: "halloween" }))).toBe("Halloweekend homepage");
    expect(storefrontJourneyEventSummary(event("homepage_viewed", {}))).toBe("Homepage");
  });

  it("identifies the removed duplicate item and describes its complete selection", () => {
    const removed = event("cart_item_removed", {
      cartItemId: "28-1788016027000",
      cartItemNumber: 2,
      cartPosition: 2,
      productName: "Pub Crawl",
      quantity: 4,
      experienceDate: "2026-08-29",
      experienceTime: "21:00",
      participants: { men: 4, women: 0 },
      addons: [{ addonId: 3, name: "Photos", quantity: 1, value: "10", variants: [] }],
      itemTotal: 546,
      currency: "PLN",
    });

    expect(storefrontJourneyEventDescription(removed)).toBe("Removed item 02: Pub Crawl");
    expect(storefrontJourneyEventSummary(removed)).toEqual(expect.stringContaining("29 Aug 2026"));
    expect(storefrontJourneyEventSummary(removed)).toEqual(expect.stringContaining("4 men"));
    expect(storefrontJourneyEventSummary(removed)).toEqual(expect.stringContaining("Photos: 10"));
    expect(storefrontJourneyEventSummary(removed)).toEqual(expect.stringContaining("546.00"));
  });

  it("shows before and after selections including add-on size variants", () => {
    const updated = event("cart_item_updated", {
      cartItemNumber: 1,
      productName: "Pub Crawl",
      previousItem: {
        quantity: 2,
        experienceDate: "2026-08-29",
        experienceTime: "21:00",
        participants: { men: 2, women: 0 },
        addons: [],
        itemTotal: 240,
        currency: "PLN",
      },
      newItem: {
        quantity: 3,
        experienceDate: "2026-08-29",
        experienceTime: "21:00",
        participants: { men: 2, women: 1 },
        addons: [{
          addonId: 2,
          name: "T-Shirts",
          quantity: 3,
          variants: [
            { value: "S", quantity: 1 },
            { value: "M", quantity: 2 },
          ],
        }],
        itemTotal: 492,
        currency: "PLN",
      },
    });

    expect(storefrontJourneyEventDescription(updated)).toBe("Updated item 01: Pub Crawl");
    expect(storefrontJourneyEventSummary(updated)).toEqual(expect.stringContaining("Before:"));
    expect(storefrontJourneyEventSummary(updated)).toEqual(expect.stringContaining("After:"));
    expect(storefrontJourneyEventSummary(updated)).toEqual(expect.stringContaining("T-Shirts: S x 1, M x 2"));
  });
});
