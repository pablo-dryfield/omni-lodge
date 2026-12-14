import HttpError from "../../errors/HttpError.js";
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
dayjs.extend(utc); dayjs.extend(timezone);

export type FieldKind =
  | "text"
  | "number"
  | "datetime"
  | "date"
  | "boolean"
  | "list";
type Field = { key: string; label: string; kind: FieldKind; column?: string };
// Business fields only. Provider payloads, network identifiers and internal storage paths
// are deliberately not exposed to customer-facing rules or template interpolation.
export const bookingRuleFields: Field[] = [
  ["id", "Booking ID", "number", "id"],
  ["platform", "Platform", "text", "platform"],
  ["platformBookingId", "Booking reference", "text", "platform_booking_id"],
  ["platformOrderId", "Order reference", "text", "platform_order_id"],
  ["channelId", "Channel ID", "number", "channel_id"],
  ["guestId", "Customer ID", "number", "guest_id"],
  ["status", "Booking status", "text", "status"],
  ["paymentStatus", "Payment status", "text", "payment_status"],
  ["paymentMethod", "Payment method", "text", "payment_method"],
  ["paymentMethodCountry", "Payment country", "text", "payment_method_country"],
  ["experienceDate", "Experience date", "date", "experience_date"],
  ["experienceStartAt", "Experience start", "datetime", "experience_start_at"],
  ["experienceEndAt", "Experience end", "datetime", "experience_end_at"],
  ["productId", "Product ID", "number", "product_id"],
  ["productName", "Product name", "text", "product_name"],
  ["productVariant", "Product variant", "text", "product_variant"],
  ["guestFirstName", "Customer first name", "text", "guest_first_name"],
  ["guestLastName", "Customer last name", "text", "guest_last_name"],
  ["guestEmail", "Customer email", "text", "guest_email"],
  ["guestPhone", "Customer phone", "text", "guest_phone"],
  ["pickupLocation", "Pickup location", "text", "pickup_location"],
  ["hotelName", "Hotel", "text", "hotel_name"],
  ["partySizeTotal", "Guests", "number", "party_size_total"],
  ["partySizeAdults", "Adults", "number", "party_size_adults"],
  ["partySizeChildren", "Children", "number", "party_size_children"],
  ["attendedTotal", "Checked-in guests", "number", "attended_total"],
  ["attendanceStatus", "Attendance status", "text", "attendance_status"],
  ["checkedInAt", "Checked in at", "datetime", "checked_in_at"],
  ["currency", "Currency", "text", "currency"],
  ["baseAmount", "Base amount", "number", "base_amount"],
  ["addonsAmount", "Add-ons amount", "number", "addons_amount"],
  ["discountAmount", "Discount amount", "number", "discount_amount"],
  ["discountCode", "Discount code", "text", "discount_code"],
  ["tipAmount", "Tip", "number", "tip_amount"],
  ["processingFee", "Processing fee", "number", "processing_fee"],
  [
    "processingFeeCurrency",
    "Processing fee currency",
    "text",
    "processing_fee_currency",
  ],
  ["refundedAmount", "Refunded amount", "number", "refunded_amount"],
  ["refundedCurrency", "Refund currency", "text", "refunded_currency"],
  ["priceGross", "Gross price", "number", "price_gross"],
  ["priceNet", "Net price", "number", "price_net"],
  ["commissionAmount", "Commission", "number", "commission_amount"],
  ["commissionRate", "Commission %", "number", "commission_rate"],
  ["utmSource", "UTM source", "text", "utm_source"],
  ["utmMedium", "UTM medium", "text", "utm_medium"],
  ["utmCampaign", "UTM campaign", "text", "utm_campaign"],
  ["utmTerm", "UTM term", "text", "utm_term"],
  ["utmContent", "UTM content", "text", "utm_content"],
  ["googleAdsAdId", "Google ad ID", "text", "google_ads_ad_id"],
  ["notes", "Booking notes", "text", "notes"],
  ["sourceReceivedAt", "Source received at", "datetime", "source_received_at"],
  ["createdAt", "Created in OmniLodge at", "datetime", "created_at"],
  ["updatedAt", "Updated at", "datetime", "updated_at"],
  ["processedAt", "Processed at", "datetime", "processed_at"],
  ["statusChangedAt", "Status changed at", "datetime", "status_changed_at"],
  ["cancelledAt", "Cancelled at", "datetime", "cancelled_at"],
  ["hasEmail", "Has email", "boolean", undefined],
  ["hasPhone", "Has phone", "boolean", undefined],
  ["guestFullName", "Customer full name", "text", undefined],
  ["productTypeId", "Product type ID", "number", undefined],
  ["addonIds", "Add-on IDs", "list", undefined],
  ["addonNames", "Add-on names", "list", undefined],
  ["addonQuantity", "Total add-on quantity", "number", undefined],
  ["hasAddons", "Has add-ons", "boolean", undefined],
].map(([key, label, kind, column]) => ({
  key: key!,
  label: label!,
  kind: kind as FieldKind,
  ...(column ? { column } : {}),
}));

export const operators: Record<FieldKind, string[]> = {
  text: [
    "eq",
    "neq",
    "contains",
    "not_contains",
    "starts_with",
    "ends_with",
    "in",
    "not_in",
    "is_empty",
    "is_not_empty",
  ],
  number: [
    "eq",
    "neq",
    "gt",
    "gte",
    "lt",
    "lte",
    "between",
    "in",
    "not_in",
    "is_empty",
    "is_not_empty",
  ],
  datetime: [
    "eq",
    "neq",
    "gt",
    "gte",
    "lt",
    "lte",
    "between",
    "within_next",
    "within_last",
    "is_empty",
    "is_not_empty",
  ],
  date: [
    "eq",
    "neq",
    "gt",
    "gte",
    "lt",
    "lte",
    "between",
    "weekday_in",
    "is_empty",
    "is_not_empty",
  ],
  boolean: ["eq", "neq", "is_empty", "is_not_empty"],
  list: ["has_any", "has_all", "has_none", "is_empty", "is_not_empty"],
};
export type Condition =
  | { all: Condition[] }
  | { any: Condition[] }
  | {
      field: string;
      operator: string;
      value?: unknown;
      valueField?: string;
    };
export type Timing = {
  field: string;
  offsetMinutes: number;
  late: "skip" | "send_if_upcoming" | "send";
  maxLateMinutes: number | null;
  calendar?: { daysAfter: number; time: string; timeZone: string };
};
export type BookingData = Record<string, unknown>;
// Old releases cannot resolve this anchor, so a rollback pauses calendar rules
// instead of treating their minute offset as the requested local sending time.
export const timingAnchorField = (t: Timing) => t.calendar && t.field.startsWith('calendar:') ? t.field.slice(9) : t.field;
// Conservative scan optimization: an AND branch can enforce a lower bound;
// an OR branch cannot. Live evaluation still checks the complete condition tree.
export function automationExperienceLowerBound(condition: Condition): string | null {
  if ('all' in condition) {
    const bounds = condition.all.map(automationExperienceLowerBound).filter((v): v is string => v !== null);
    return bounds.length ? bounds.sort()[bounds.length - 1] : null;
  }
  if ('any' in condition) return null;
  return condition.field === 'experienceDate' && condition.operator === 'gte' && !condition.valueField && typeof condition.value === 'string'
    ? condition.value : null;
}
const fail = (message: string): never => {
  throw new HttpError(400, message);
};
const fieldByKey = (key: string) =>
  bookingRuleFields.find((f) => f.key === key) ??
  fail("Unknown booking field.");
const empty = (v: unknown) =>
  v === null ||
  v === undefined ||
  v === "" ||
  (Array.isArray(v) && v.length === 0);
const record = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);
function scalar(kind: FieldKind, value: unknown): string | number | boolean {
  if (kind === "number") {
    if (
      empty(value) ||
      typeof value === "boolean" ||
      !Number.isFinite(Number(value))
    )
      return fail("Enter a finite number.");
    return Number(value);
  }
  if (kind === "boolean")
    return typeof value === "boolean" ? value : fail("Choose true or false.");
  if (kind === "date" || kind === "datetime") {
    const text =
      value instanceof Date ? value.toISOString() : String(value ?? "");
    if (kind === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(text))
      return fail("Use a calendar date (YYYY-MM-DD).");
    if (
      kind === "datetime" &&
      !/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(text)
    )
      return fail("Use a date and time with a timezone.");
    const ms = Date.parse(text);
    if (
      !Number.isFinite(ms) ||
      (kind === "date" && new Date(ms).toISOString().slice(0, 10) !== text)
    )
      return fail("Invalid date.");
    return ms;
  }
  return typeof value === "string" && value.length <= 2000
    ? value
    : fail("Enter text (up to 2000 characters).");
}
export function normalizeConditions(raw: unknown): Condition {
  let count = 0;
  function visit(v: unknown, depth: number): Condition {
    if (++count > 100 || depth > 5 || !record(v))
      return fail("Use at most 100 conditions and five nested groups.");
    if ("all" in v || "any" in v) {
      const key = "all" in v ? "all" : "any";
      if (
        Object.keys(v).length !== 1 ||
        !Array.isArray(v[key]) ||
        !(v[key] as unknown[]).length
      )
        return fail("Each AND/OR group needs a condition.");
      return {
        [key]: (v[key] as unknown[]).map((x) => visit(x, depth + 1)),
      } as Condition;
    }
    const field = String(v.field ?? ""),
      operator = String(v.operator ?? ""),
      kind = fieldByKey(field).kind;
    if (!operators[kind].includes(operator))
      return fail("This comparison is not supported for that field.");
    if (operator === "is_empty" || operator === "is_not_empty")
      return { field, operator };
    if (v.valueField !== undefined) {
      const valueField = String(v.valueField);
      if (
        v.value !== undefined ||
        fieldByKey(valueField).kind !== kind ||
        !["eq", "neq", "gt", "gte", "lt", "lte"].includes(operator)
      )
        return fail("Choose another field of the same type.");
      return { field, operator, valueField };
    }
    const value = v.value;
    if (kind === "list") {
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > 100 ||
        value.some(
          (x) =>
            !["string", "number"].includes(typeof x) || String(x).length > 255,
        )
      )
        return fail("Enter a nonempty list of add-on IDs or names.");
    } else if (["within_next", "within_last"].includes(operator)) {
      if (
        typeof value !== "number" ||
        !Number.isInteger(value) ||
        value < 1 ||
        value > 525600
      )
        return fail("Choose 1–525600 minutes.");
    } else if (operator === "weekday_in") {
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > 7 ||
        value.some((n) => !Number.isInteger(n) || n < 0 || n > 6)
      )
        return fail("Choose weekdays (0 Sunday to 6 Saturday).");
    } else if (["between", "in", "not_in"].includes(operator)) {
      if (
        !Array.isArray(value) ||
        !value.length ||
        value.length > 100 ||
        (operator === "between" && value.length !== 2)
      )
        return fail("Enter a comparison list.");
      value.forEach((x) => scalar(kind, x));
      if (
        operator === "between" &&
        scalar(kind, value[0]) > scalar(kind, value[1])
      )
        return fail("The range end must follow its start.");
    } else scalar(kind, value);
    return { field, operator, value };
  }
  return visit(raw, 0);
}
export function enrichBooking(raw: BookingData): BookingData {
  return {
    ...raw,
    hasEmail: !empty(raw.guestEmail),
    hasPhone: !empty(raw.guestPhone),
    hasAddons: Number(raw.addonQuantity) > 0,
    guestFullName: [raw.guestFirstName, raw.guestLastName]
      .filter(Boolean)
      .join(" "),
  };
}
export function evaluateConditions(
  condition: Condition,
  raw: BookingData,
  now = new Date(),
): { matches: boolean; trace: unknown } {
  const b = enrichBooking(raw);
  function visit(c: Condition): { matches: boolean; trace: unknown } {
    if ("all" in c || "any" in c) {
      const results = ("all" in c ? c.all : c.any).map(visit);
      const matches =
        "all" in c
          ? results.every((x) => x.matches)
          : results.some((x) => x.matches);
      return {
        matches,
        trace: {
          logic: "all" in c ? "AND" : "OR",
          matches,
          children: results.map((x) => x.trace),
        },
      };
    }
    const f = fieldByKey(c.field),
      actual = b[c.field],
      expected = c.valueField ? b[c.valueField] : c.value;
    let matches = false;
    if (c.operator === "is_empty") matches = empty(actual);
    else if (c.operator === "is_not_empty") matches = !empty(actual);
    else if (!empty(actual) && !empty(expected)) {
      try {
        const fold = (v: unknown) =>
          String(v).normalize("NFKC").toLocaleLowerCase("en");
        if (f.kind === "list") {
          const values = Array.isArray(actual) ? actual.map(fold) : [];
          const wanted = (expected as unknown[]).map(fold);
          matches =
            c.operator === "has_all"
              ? wanted.every((v) => values.includes(v))
              : c.operator === "has_none"
                ? wanted.every((v) => !values.includes(v))
                : wanted.some((v) => values.includes(v));
          return {
            matches,
            trace: { field: c.field, operator: c.operator, matches },
          };
        }
        const a = scalar(f.kind, actual);
        const compare = (v: unknown) =>
          f.kind === "text" ? fold(v) : scalar(f.kind, v);
        const av = f.kind === "text" ? fold(a) : a;
        if (c.operator === "weekday_in")
          matches = (expected as number[]).includes(
            new Date(String(actual)).getUTCDay(),
          );
        else if (c.operator === "within_next")
          matches =
            Number(a) >= now.getTime() &&
            Number(a) <= now.getTime() + Number(expected) * 60000;
        else if (c.operator === "within_last")
          matches =
            Number(a) <= now.getTime() &&
            Number(a) >= now.getTime() - Number(expected) * 60000;
        else if (c.operator === "between")
          matches =
            av >= compare((expected as unknown[])[0]) &&
            av <= compare((expected as unknown[])[1]);
        else if (c.operator === "in" || c.operator === "not_in") {
          const found = (expected as unknown[]).some((v) => av === compare(v));
          matches = c.operator === "in" ? found : !found;
        } else {
          const ev = compare(expected);
          switch (c.operator) {
            case "eq":
              matches = av === ev;
              break;
            case "neq":
              matches = av !== ev;
              break;
            case "gt":
              matches = av > ev;
              break;
            case "gte":
              matches = av >= ev;
              break;
            case "lt":
              matches = av < ev;
              break;
            case "lte":
              matches = av <= ev;
              break;
            case "contains":
              matches = fold(a).includes(fold(ev));
              break;
            case "not_contains":
              matches = !fold(a).includes(fold(ev));
              break;
            case "starts_with":
              matches = fold(a).startsWith(fold(ev));
              break;
            case "ends_with":
              matches = fold(a).endsWith(fold(ev));
              break;
          }
        }
      } catch {
        matches = false;
      }
    }
    // Trace identifies the comparison without copying customer PII into audit/history.
    return {
      matches,
      trace: { field: c.field, operator: c.operator, matches },
    };
  }
  return visit(condition);
}
export function normalizeTiming(raw: unknown): Timing {
  if (!record(raw)) return fail("Choose a timing field.");
  const rawField = String(raw.field ?? "");
  const field = raw.calendar && rawField.startsWith('calendar:') ? rawField.slice(9) : rawField;
  if (fieldByKey(field).kind !== "datetime")
    return fail("Choose a booking date/time field as the timing anchor.");
  const offsetMinutes = raw.offsetMinutes,
    late = raw.late ?? "send_if_upcoming",
    maxLateMinutes = raw.maxLateMinutes ?? null;
  if (
    typeof offsetMinutes !== "number" ||
    !Number.isInteger(offsetMinutes) ||
    Math.abs(offsetMinutes) > 525600
  )
    return fail("Offset must be whole minutes within one year.");
  if (!["skip", "send_if_upcoming", "send"].includes(String(late)))
    return fail("Choose a late-booking behavior.");
  if (
    maxLateMinutes !== null &&
    (typeof maxLateMinutes !== "number" ||
      !Number.isInteger(maxLateMinutes) ||
      maxLateMinutes < 0 ||
      maxLateMinutes > 525600)
  )
    return fail("Invalid late-message window.");
  let calendar: Timing['calendar'];
  if (raw.calendar !== undefined) {
    const c = raw.calendar;
    if (!record(c) || !Number.isInteger(c.daysAfter) || Number(c.daysAfter) < 0 || Number(c.daysAfter) > 90
      || typeof c.time !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.time) || typeof c.timeZone !== 'string')
      return fail('Choose a valid calendar day offset, time and timezone.');
    try { new Intl.DateTimeFormat('en', { timeZone: c.timeZone }).format(); } catch { return fail('Choose a valid calendar timezone.'); }
    calendar = { daysAfter: Number(c.daysAfter), time: c.time, timeZone: c.timeZone };
  }
  return { field: calendar ? 'calendar:' + field : field, offsetMinutes, late: late as Timing["late"], maxLateMinutes, ...(calendar ? { calendar } : {}) };
}
export function automationTiming(
  t: Timing,
  b: BookingData,
  now = new Date(),
  discoveredAt = now,
) {
  const value = b[timingAnchorField(t)],
    anchor = empty(value) ? NaN : new Date(String(value)).getTime();
  if (!Number.isFinite(anchor))
    return { dueAt: null, ready: false, reason: "Timing field is missing." };
  const c = t.calendar;
  const localDate = c ? dayjs(anchor).tz(c.timeZone).format('YYYY-MM-DD') : '';
  const due = c ? dayjs.tz(dayjs.utc(localDate).add(c.daysAfter,'day').format('YYYY-MM-DD') + ' ' + c.time,c.timeZone).valueOf() : anchor + t.offsetMinutes * 60000,
    lateness = now.getTime() - due;
  if (t.maxLateMinutes !== null && lateness > t.maxLateMinutes * 60000)
    return {
      dueAt: new Date(due).toISOString(),
      ready: false,
      reason: "Late-message window has expired.",
      expired: true,
    };
  if (discoveredAt.getTime() > due && t.late === "skip")
    return {
      dueAt: new Date(due).toISOString(),
      ready: false,
      reason: "Scheduled time passed before this booking matched.",
      expired: true,
    };
  if (lateness > 0 && t.late === "send_if_upcoming") {
    const start = b.experienceStartAt
      ? new Date(String(b.experienceStartAt)).getTime()
      : NaN;
    if (!Number.isFinite(start) || start <= now.getTime())
      return {
        dueAt: new Date(due).toISOString(),
        ready: false,
        reason: "The experience has started or its start time is missing.",
        expired: true,
      };
  }
  return {
    dueAt: new Date(due).toISOString(),
    ready: lateness >= 0,
    reason: lateness >= 0 ? null : "Scheduled for later.",
  };
}
export const bookingSelectSql =
  bookingRuleFields
    .filter((f) => f.column)
    .map((f) => `b."${f.column}" AS "${f.key}"`)
    .join(",") +
  `,
  EXISTS(SELECT 1 FROM booking_merges m WHERE m.source_booking_id=b.id) AS "mergedSource",
  (SELECT p."productTypeId" FROM products p WHERE p.id=b.product_id) AS "productTypeId",
  COALESCE((SELECT jsonb_agg(DISTINCT a.addon_id) FILTER(WHERE a.addon_id IS NOT NULL AND a.quantity>0) FROM booking_addons a WHERE a.booking_id=b.id),'[]'::jsonb) AS "addonIds",
  COALESCE((SELECT jsonb_agg(DISTINCT COALESCE(a.platform_addon_name,x.name)) FILTER(WHERE a.quantity>0) FROM booking_addons a LEFT JOIN addons x ON x.id=a.addon_id WHERE a.booking_id=b.id),'[]'::jsonb) AS "addonNames",
  COALESCE((SELECT sum(a.quantity) FROM booking_addons a WHERE a.booking_id=b.id),0) AS "addonQuantity"`;
