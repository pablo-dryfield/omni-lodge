import {
  canAccessBookingSanityCheck,
  canShowVolunteerProgressNavigation,
  selectCanAccessBookingSanityCheck,
  selectAllowedNavigationPages,
} from "./accessControlSelectors";
import type { RootState } from "../store/store";

describe('external portal navigation', () => {
  const state = (roleSlug: string, linked = false) => ({
    session: { roleSlug, staffType: null, affiliatePartner: linked ? { partnerId: 9, name: 'Partner' } : null },
    accessControl: { loaded: true, pages: ['affiliates', 'partners', 'bookings', 'counters', 'marketing', 'message-center'], modules: {} },
  } as unknown as RootState);
  it('shows only Affiliates for an unlinked affiliate, even with an internal page grant', () => {
    expect(selectAllowedNavigationPages(state('affiliate')).map(page => page.slug)).toEqual(['affiliates']);
  });
  it('replaces Affiliates with Partners after upgrade', () => {
    expect(selectAllowedNavigationPages(state('affiliate', true)).map(page => page.slug)).toEqual(['partners']);
  });
  it('shows only Partners for a partner login, even with an accidental affiliate page grant', () => {
    expect(selectAllowedNavigationPages(state('partner')).map(page => page.slug)).toEqual(['partners']);
  });
  it('preserves internal navigation for normal staff', () => {
    expect(selectAllowedNavigationPages(state('admin')).map(page => page.slug)).toEqual(expect.arrayContaining(['bookings', 'counters', 'marketing']));
  });
});

describe("booking sanity check eligibility", () => {
  it.each(["admin", "administrator", "owner", " Administrator ", "OWNER"])(
    "allows global role %s",
    roleSlug => expect(canAccessBookingSanityCheck(roleSlug)).toBe(true),
  );

  it.each(["manager", "assistant-manager", "assistant_manager", "guide", "food-tour-owner", "food-tour-admin", "", null, undefined])(
    "denies other or missing role %s",
    roleSlug => expect(canAccessBookingSanityCheck(roleSlug)).toBe(false),
  );

  it("keeps product-scoped accounts out of company-wide diagnostics", () => {
    const state = { session: { roleSlug: "owner" }, accessControl: { productTypeIds: [3] } } as RootState;
    expect(selectCanAccessBookingSanityCheck(state)).toBe(false);
  });
});

describe("volunteer progress navigation eligibility", () => {
  it.each(["owner", "admin", "administrator", "manager", "assistant_manager"])(
    "shows the page to management role %s",
    (roleSlug) => {
      expect(canShowVolunteerProgressNavigation(roleSlug, null)).toBe(true);
    },
  );

  it("shows the page to volunteers using a regular guide role", () => {
    expect(canShowVolunteerProgressNavigation("guide", "volunteer")).toBe(true);
  });

  it.each(["long_term", "guide", null])(
    "hides the page from non-volunteer staff type %s",
    (staffType) => {
      expect(canShowVolunteerProgressNavigation("guide", staffType)).toBe(false);
    },
  );
});
