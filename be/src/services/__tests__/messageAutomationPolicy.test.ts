import {
  automationTiming,
  automationExperienceLowerBound,
  evaluateConditions,
  normalizeConditions,
  normalizeTiming,
} from "../messageCenter/automationPolicy.js";
const now = new Date("2026-12-11T12:00:00Z");
const b = {
  partySizeTotal: 9,
  partySizeAdults: 8,
  guestFirstName: "Alex",
  platform: "viator",
  experienceDate: "2026-12-11",
  experienceStartAt: "2026-12-11T20:00:00Z",
  createdAt: "2026-12-11T11:00:00Z",
  priceGross: "120.00",
  guestPhone: null,
  addonIds: [1, 3],
  addonNames: ["Cocktails", "Photos"],
  addonQuantity: 2,
};
const testRule = (c: unknown) =>
  evaluateConditions(normalizeConditions(c), b, now).matches;
describe("dynamic booking automation policy", () => {
  it.each([['2027-03-27T20:00:00Z','2027-03-28T10:00:00.000Z'],['2027-10-30T19:00:00Z','2027-10-31T11:00:00.000Z']])('sends next-day noon using calendar days across DST %s', (start, dueAt) => {
    const timing = normalizeTiming({ field: 'experienceStartAt', offsetMinutes: 0, late: 'send', calendar: { daysAfter: 1, time: '12:00', timeZone: 'Europe/Warsaw' } });
    expect(automationTiming(timing,{experienceStartAt:start},new Date(dueAt))).toMatchObject({dueAt,ready:true});
  });
  it('rejects invalid calendar controls', () => {
    expect(() => normalizeTiming({ field: 'experienceStartAt', offsetMinutes: 0, calendar: { daysAfter: 1, time: '25:00', timeZone: 'Europe/Warsaw' } })).toThrow();
  });
  it('fails closed on an older release that cannot interpret calendar anchors', () => {
    const timing=normalizeTiming({field:'experienceStartAt',offsetMinutes:0,calendar:{daysAfter:1,time:'12:00',timeZone:'Europe/Warsaw'}});
    expect(timing.field).toBe('calendar:experienceStartAt');
    expect(b[timing.field as keyof typeof b]).toBeUndefined();
    expect(normalizeTiming(timing)).toEqual(timing);
  });
  it('only narrows a scan to experience-date limits enforced by AND, without dropping OR matches', () => {
    const bound={field:'experienceDate',operator:'gte',value:'2026-12-13'};
    expect(automationExperienceLowerBound(normalizeConditions({all:[bound,{field:'productId',operator:'eq',value:28}]}))).toBe('2026-12-13');
    expect(automationExperienceLowerBound(normalizeConditions({any:[bound,{field:'productId',operator:'eq',value:28}]}))).toBeNull();
    expect(automationExperienceLowerBound(normalizeConditions({all:[bound,{...bound,value:'2026-12-14'}]}))).toBe('2026-12-14');
    expect(automationExperienceLowerBound(normalizeConditions({field:'experienceDate',operator:'gte',valueField:'experienceDate'}))).toBeNull();
  });
  it("implements the owner’s group condition with nested AND/OR and field comparisons", () => {
    expect(
      testRule({
        all: [
          { field: "partySizeTotal", operator: "gt", value: 8 },
          {
            any: [
              { field: "platform", operator: "eq", value: "Viator" },
              { field: "platform", operator: "eq", value: "airbnb" },
            ],
          },
          {
            field: "partySizeTotal",
            operator: "gt",
            valueField: "partySizeAdults",
          },
        ],
      }),
    ).toBe(true);
    expect(
      testRule({ field: "partySizeTotal", operator: "gt", value: 9 }),
    ).toBe(false);
  });
  it.each([
    ["priceGross", "gte", 120, true],
    ["guestFirstName", "starts_with", "al", true],
    ["guestFirstName", "ends_with", "EX", true],
    ["guestFirstName", "contains", "lex", true],
    ["platform", "not_in", ["airbnb"], true],
    ["experienceDate", "weekday_in", [5], true],
    ["experienceDate", "between", ["2026-12-01", "2026-12-31"], true],
    ["experienceStartAt", "within_next", 480, true],
    ["createdAt", "within_last", 60, true],
    ["hasPhone", "eq", false, true],
    ["guestPhone", "neq", "anything", false],
    ["guestPhone", "is_empty", null, true],
    ["guestPhone", "is_not_empty", null, false],
    ["addonIds", "has_all", [1, 3], true],
    ["addonIds", "has_all", [1, 2], false],
    ["addonNames", "has_any", ["photos"], true],
    ["addonIds", "has_none", [2], true],
  ])("compares %s using %s", (field, operator, value, matches) => {
    expect(testRule({ field, operator, value })).toBe(matches);
  });
  it("does not coerce missing numeric values to zero or missing text into negative matches", () => {
    expect(
      evaluateConditions(
        normalizeConditions({
          field: "partySizeTotal",
          operator: "lte",
          value: 1,
        }),
        {},
      ).matches,
    ).toBe(false);
    expect(
      testRule({ field: "guestPhone", operator: "not_contains", value: "9" }),
    ).toBe(false);
  });
  it.each([
    { field: "rawPayloadLocation", operator: "contains", value: "x" },
    { field: "guestEmail; DROP TABLE users", operator: "eq", value: "x" },
    { field: "partySizeTotal", operator: "gt", value: Infinity },
    { field: "partySizeTotal", operator: "gt", value: "" },
    { field: "partySizeTotal", operator: "gt", valueField: "guestFirstName" },
    { field: "experienceDate", operator: "eq", value: "2026-02-31" },
    {
      field: "experienceStartAt",
      operator: "lt",
      value: "2026-12-11T21:00:00",
    },
    { field: "experienceDate", operator: "weekday_in", value: [7] },
    { all: [] },
    { all: [{ field: "id", operator: "eq", value: 1 }], any: [] },
  ])("rejects invalid or unsafe rules", (value) =>
    expect(() => normalizeConditions(value)).toThrow(),
  );
  it("bounds rule complexity", () => {
    let c: unknown = { field: "id", operator: "eq", value: 1 };
    for (let i = 0; i < 7; i++) c = { all: [c] };
    expect(() => normalizeConditions(c)).toThrow();
  });
  it("schedules one hour after the stored creation time", () => {
    const t = normalizeTiming({ field: "createdAt", offsetMinutes: 60 });
    expect(automationTiming(t, b, now)).toMatchObject({
      dueAt: now.toISOString(),
      ready: true,
    });
  });
  it("uses the selected offset and respects each late policy", () => {
    const t = normalizeTiming({
      field: "experienceStartAt",
      offsetMinutes: -60,
      late: "skip",
    });
    const late = new Date("2026-12-11T19:10:00Z");
    expect(automationTiming(t, b, late, now).ready).toBe(true);
    expect(automationTiming(t, b, late, late).ready).toBe(false);
    expect(
      automationTiming({ ...t, late: "send_if_upcoming" }, b, late).ready,
    ).toBe(true);
    expect(
      automationTiming(
        { ...t, late: "send_if_upcoming" },
        b,
        new Date("2026-12-11T20:10:00Z"),
        now,
      ).ready,
    ).toBe(false);
    expect(
      automationTiming(
        { ...t, late: "send" },
        b,
        new Date("2026-12-11T20:10:00Z"),
      ).ready,
    ).toBe(true);
    expect(
      automationTiming({ ...t, late: "send", maxLateMinutes: 5 }, b, late)
        .ready,
    ).toBe(false);
  });
  it("blocks missing anchors and invalid timing settings", () => {
    expect(
      automationTiming(
        normalizeTiming({ field: "checkedInAt", offsetMinutes: 0 }),
        b,
        now,
      ).ready,
    ).toBe(false);
    expect(() =>
      normalizeTiming({ field: "guestFirstName", offsetMinutes: 0 }),
    ).toThrow();
    expect(() =>
      normalizeTiming({ field: "createdAt", offsetMinutes: 0.5 }),
    ).toThrow();
  });
  it('distinguishes expired bookings from future scheduled reminders at the 80-minute cutoff', () => {
    const timing = normalizeTiming({field:'experienceStartAt',offsetMinutes:-15,late:'send',maxLateMinutes:95});
    const booking = {experienceStartAt:'2026-12-13T20:00:00Z'};
    expect(automationTiming(timing,booking,new Date('2026-12-12T20:00:00Z')).expired).toBeUndefined();
    expect(automationTiming(timing,booking,new Date('2026-12-13T21:20:00Z')).ready).toBe(true);
    expect(automationTiming(timing,booking,new Date('2026-12-13T21:20:00.001Z'))).toMatchObject({ready:false,expired:true});
  });
});
