import {
  normalizeAddress,
  normalizeCriteria,
  requireUuid,
  seal,
  unseal,
  withinReplyWindow,
  contactKey,
} from "./policy.js";
describe("Message Center input and privacy policy", () => {
  beforeEach(() => {
    process.env.CONFIG_ENCRYPTION_KEY = "test-only-message-center-key";
  });
  it("normalizes email and international phones without guessing a country", () => {
    expect(normalizeAddress("email", " Person@Example.com ")).toBe(
      "person@example.com",
    );
    expect(normalizeAddress("whatsapp", "+48 (123) 456-789")).toBe(
      "+48123456789",
    );
    for (const value of ["123456789", "0033123456789", "+01", "+48<script>"])
      expect(normalizeAddress("whatsapp", value)).toBeNull();
    expect(
      normalizeAddress("email", "a@example.com\nBcc: other@example.com"),
    ).toBeNull();
  });
  it("validates dates, booking IDs, start times and add-on matches", () => {
    expect(
      normalizeCriteria({
        bookingIds: [2, 1, 1],
        startTimes: ["20:30"],
        addonMatch: "all",
      }),
    ).toEqual(
      expect.objectContaining({
        bookingIds: [1, 2],
        startTimes: ["20:30"],
        addonMatch: "all",
      }),
    );
    for (const criteria of [
      { startDate: "2026-99-99" },
      { startDate: "2026-02-30" },
      { startDate: "2026-12-11", endDate: "2026-12-01" },
      { bookingIds: [1, -1] },
      { startTimes: ["25:00"] },
      { addonMatch: "sql" },
    ])
      expect(() => normalizeCriteria(criteria)).toThrow();
    expect(() => requireUuid("../../users")).toThrow();
  });
  it("encrypts bodies and separates email and WhatsApp contact identities", () => {
    const body = { text: "Private message", phone: "+48123456789" };
    const encrypted = seal(body);
    expect(encrypted).not.toContain(body.text);
    expect(unseal(encrypted)).toEqual(body);
    expect(contactKey("email", "person@example.test")).not.toBe(
      contactKey("whatsapp", "person@example.test"),
    );
    expect(seal(body)).not.toBe(encrypted);
  });
  it("accepts free-text only before the exact 24-hour boundary and rejects future events", () => {
    const now = Date.parse("2026-12-11T12:00:00Z");
    expect(withinReplyWindow(new Date(now - 86399999), now)).toBe(true);
    expect(withinReplyWindow(new Date(now - 86400000), now)).toBe(false);
    expect(withinReplyWindow(new Date(now + 1), now)).toBe(false);
    expect(withinReplyWindow(null, now)).toBe(false);
  });
});
