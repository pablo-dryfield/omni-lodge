import type {
  AudienceCriteria,
  AudienceRecipient,
  MessageChannel,
} from "./types.js";
import { rows } from "./store.js";
import { normalizeAddress, contactKey } from "./policy.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";
import HttpError from "../../errors/HttpError.js";

export function audienceQuery(criteria: AudienceCriteria) {
  const where = ["NOT EXISTS (SELECT 1 FROM booking_merges m WHERE m.source_booking_id=b.id)"];
  const params: Record<string, unknown> = {};
  if (criteria.startDate) {
    where.push("b.experience_date>=:startDate");
    params.startDate = criteria.startDate;
  }
  if (criteria.endDate) {
    where.push("b.experience_date<=:endDate");
    params.endDate = criteria.endDate;
  }
  for (const [key, column] of [
    ["productIds", "b.product_id"],
    ["productTypeIds", 'p."productTypeId"'],
    ["bookingIds", "b.id"],
    ["platforms", "b.platform"],
    ["statuses", "b.status"],
    ["paymentStatuses", "b.payment_status"],
  ] as const) {
    if (criteria[key]?.length) {
      where.push(`${column} IN (:${key})`);
      params[key] = criteria[key];
    }
  }
  if (!criteria.statuses?.length)
    where.push("b.status NOT IN ('cancelled','no_show')");
  if (criteria.startTimes?.length) {
    where.push(
      "to_char(b.experience_start_at AT TIME ZONE COALESCE(NULLIF(p.storefront_config->>'timeZone',''),'Europe/Warsaw'),'HH24:MI') IN (:startTimes)",
    );
    params.startTimes = criteria.startTimes;
  }
  if (criteria.addonIds?.length) {
    params.addonIds = criteria.addonIds;
    where.push(
      criteria.addonMatch === "all"
        ? "(SELECT count(DISTINCT a.addon_id) FROM booking_addons a WHERE a.booking_id=b.id AND a.quantity>0 AND a.addon_id IN (:addonIds))=:addonCount"
        : "EXISTS(SELECT 1 FROM booking_addons a WHERE a.booking_id=b.id AND a.quantity>0 AND a.addon_id IN (:addonIds))",
    );
    params.addonCount = criteria.addonIds.length;
  }
  if (criteria.search) {
    params.search = "%" + criteria.search.replace(/[\\%_]/g, "\\$&") + "%";
    where.push(
      "(concat_ws(' ',b.id,b.platform_booking_id,b.guest_first_name,b.guest_last_name,b.guest_email,b.guest_phone) ILIKE :search)",
    );
  }
  return { where: where.join(" AND "), params };
}
export async function audience(
  criteria: AudienceCriteria,
  channel: MessageChannel,
) {
  await refreshConfigCacheKeys(["MESSAGE_CENTER_MAX_RECIPIENTS"]);
  const max = Number(getConfigValue("MESSAGE_CENTER_MAX_RECIPIENTS") ?? 1000);
  const query = audienceQuery(criteria);
  const found = await rows<{
    id: string;
    email: string;
    phone: string;
    name: string;
    product: string;
    guests: number;
  }>(
    `SELECT b.id,COALESCE(NULLIF(b.guest_email,''),g.email) email,COALESCE(NULLIF(b.guest_phone,''),g."phoneNumber") phone,COALESCE(NULLIF(trim(concat_ws(' ',b.guest_first_name,b.guest_last_name)),''),g.name,'Guest') name,COALESCE(p.name,b.product_name,'Experience') product,b.party_size_total guests FROM bookings b LEFT JOIN products p ON p.id=b.product_id LEFT JOIN guests g ON g.id=b.guest_id WHERE ${query.where} ORDER BY b.id LIMIT 20001`,
    query.params,
  );
  if (found.length > 20000)
    throw new HttpError(400, "Narrow the audience using dates or products.");
  const contacts = new Map<string, AudienceRecipient>();
  let missingContact = 0;
  for (const b of found) {
    const address = normalizeAddress(
      channel,
      channel === "email" ? b.email : b.phone,
    );
    if (!address) {
      missingContact++;
      continue;
    }
    const key = contactKey(channel, address);
    const r = contacts.get(key) ?? {
      key,
      address,
      name: b.name,
      bookingIds: [],
      productNames: [],
      guestCount: 0,
    };
    r.bookingIds.push(Number(b.id));
    if (!r.productNames.includes(b.product)) r.productNames.push(b.product);
    r.guestCount += Number(b.guests) || 0;
    contacts.set(key, r);
  }
  const recipients = [...contacts.values()];
  if (recipients.length > max)
    throw new HttpError(
      400,
      `This audience has ${recipients.length} contacts; the configured limit is ${max}. Narrow the filters.`,
    );
  return {
    bookingCount: found.length,
    contactCount: recipients.length,
    missingContact,
    recipients,
  };
}
export async function options() {
  const [products, types, addons, platforms] = await Promise.all([
    rows(
      'SELECT id,name,"productTypeId" FROM products WHERE status=true ORDER BY name',
    ),
    rows('SELECT id,name FROM "productTypes" ORDER BY name'),
    rows("SELECT id,name FROM addons WHERE is_active=true ORDER BY name"),
    rows("SELECT DISTINCT platform FROM bookings ORDER BY platform"),
  ]);
  return {
    products,
    productTypes: types,
    addons,
    platforms: platforms.map((x) => x.platform),
  };
}
