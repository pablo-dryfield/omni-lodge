import { randomUUID, createHash } from 'node:crypto';
import { AFFILIATE_LINK_SHORTCUTS } from '../config/affiliateLinkShortcuts.js';
import { buildAffiliateLinkChoices } from './affiliateLinkChoices.js';
import { Op, col, fn, where } from 'sequelize';
import User from '../models/User.js';
import Booking from '../models/Booking.js';
import HttpError from '../errors/HttpError.js';
import { getConfigValue, refreshConfigCacheKeys, withSystemManagementConfigLock } from './configService.js';
import { loadAffiliateAssignments, updateAffiliateAssignments, type AffiliateAssignmentRule } from './affiliateService.js';
import { fetchBookingUtmCatalog } from './bookings/bookingUtmCatalogService.js';
import { affiliateTagFields, affiliateTagValues, affiliateRulesOverlap, type AffiliateTagField } from './affiliateTagPolicy.js';

export type AffiliateLinkActor = { id: number; roleSlug: string | null };
export type AffiliateLinkInput = { id?: string; version?: string; userId?: number; label?: string; destinationUrl?: string } & Record<AffiliateTagField, string | null>;
const version = (rule: AffiliateAssignmentRule) => createHash('sha256').update(JSON.stringify(rule)).digest('hex');
const configKey = 'AFFILIATE_TAG_ASSIGNMENTS';
const destinationKey = 'AFFILIATE_LINK_DESTINATIONS';
const managers = new Set(['admin', 'administrator', 'owner', 'manager']);
const manager = (actor: AffiliateLinkActor) => managers.has(actor.roleSlug?.trim().toLowerCase() ?? '');
const ownerId = (actor: AffiliateLinkActor, requested?: number): number => {
  if (!manager(actor) && actor.roleSlug?.trim().toLowerCase() !== 'affiliate') throw new HttpError(403, 'Affiliate link access is not available for this role.');
  const id = Number(requested ?? actor.id);
  if (!Number.isSafeInteger(id) || id <= 0) throw new HttpError(400, 'Select an affiliate.');
  if (!manager(actor) && id !== actor.id) throw new HttpError(403, 'You can only manage your own links.');
  return id;
};
const destinations = () => {
  const raw = getConfigValue(destinationKey) as { destinations?: Array<{ label: string; url: string }> } | null;
  const entries = raw?.destinations ?? [
    { label: 'Krawl Through Krakow', url: 'https://krawlthroughkrakow.com/' },
    { label: 'Food Tour Krakow', url: 'https://foodtourkrakow.com/' },
  ];
  return entries.filter(entry => {
    try { const url = new URL(entry.url); return url.protocol === 'https:' && !url.username && !url.password; } catch { return false; }
  });
};
const destination = (value: string | undefined) => {
  let url: URL;
  try { url = new URL(value ?? destinations()[0]?.url ?? ''); } catch { throw new HttpError(400, 'Enter a valid website URL.'); }
  if (url.protocol !== 'https:' || url.username || url.password || !destinations().some(entry => new URL(entry.url).origin === url.origin)) {
    throw new HttpError(400, 'Choose a page on one of the approved affiliate websites.');
  }
  if (url.href.length > 2048) throw new HttpError(400, 'The destination URL is too long.');
  return url.href;
};
const cleanTags = (input: AffiliateLinkInput) => Object.fromEntries(affiliateTagFields.map(field => {
  const value = typeof input[field] === 'string' ? input[field]!.trim() : '';
  if (!value || value.includes(',') || /[\u0000-\u001f\u007f]/u.test(value) || value.length > (field === 'utmCampaign' ? 512 : 255)) {
    throw new HttpError(400, 'Enter one source, medium and campaign tag, within the field length limits and without commas.');
  }
  return [field, value];
})) as Record<AffiliateTagField, string>;

const linkUrl = (rule: AffiliateAssignmentRule): string | null => {
  if (affiliateTagFields.some(field => affiliateTagValues(rule[field]).length > 1)) return null;
  try {
    const url = new URL(destination(rule.destinationUrl ?? undefined));
    for (const key of [...url.searchParams.keys()]) if (['utm_source', 'utm_medium', 'utm_campaign'].includes(key.toLowerCase())) url.searchParams.delete(key);
    for (const field of affiliateTagFields) if (rule[field]) url.searchParams.set(field.replace('utm', 'utm_').toLowerCase(), rule[field]!);
    return url.href;
  } catch { return null; }
};
const name = (user: User | undefined) => user ? [user.firstName, user.lastName].filter(Boolean).join(' ').trim() || `Affiliate ${user.id}` : 'Unavailable affiliate';
const hints = (rules: AffiliateAssignmentRule[], catalog: Awaited<ReturnType<typeof fetchBookingUtmCatalog>>, userId: number) =>
  Object.fromEntries(affiliateTagFields.map(field => {
    const values = new Map<string, string>();
    for (const value of [...catalog[field], ...rules.flatMap(rule => (rule[field] ?? '').split(',').map(x => x.trim()).filter(Boolean))]) {
      if (!values.has(value.toLowerCase())) values.set(value.toLowerCase(), value);
    }
    return [field, [...values.values()].sort((a,b) => a.localeCompare(b)).map(value => ({
      value, seenInBookings: catalog[field].some(x => x.toLowerCase() === value.toLowerCase()),
      assignedToSelf: rules.some(rule => rule.userId === userId && affiliateTagValues(rule[field]).includes(value.toLowerCase())),
      assignedToOther: rules.some(rule => rule.userId !== userId && affiliateTagValues(rule[field]).includes(value.toLowerCase())),
    }))];
  }));

// Only load shortcuts on demand. A slow website must never block listing or saving links.
export async function getAffiliateLinkChoices(actor: AffiliateLinkActor, productIds?: number[]) {
  ownerId(actor);
  await refreshConfigCacheKeys([destinationKey, AFFILIATE_LINK_SHORTCUTS]);
  const sites = destinations().map(({ url, label }) => ({ url, label }));
  return { sites, ...await buildAffiliateLinkChoices(sites, productIds) };
}

export const getAffiliateLinks = async (actor: AffiliateLinkActor, requestedUserId?: number) => {
  ownerId(actor, requestedUserId);
  await refreshConfigCacheKeys([configKey, destinationKey]);
  const config = await loadAffiliateAssignments(), catalog = await fetchBookingUtmCatalog();
  const users = manager(actor)
    ? await User.findAll({ attributes: ['id','firstName','lastName','status','approved'] })
    : [await User.findByPk(actor.id, { attributes: ['id','firstName','lastName','status','approved'] })].filter((x): x is User => Boolean(x));
  const visible = config.rules.filter(rule => manager(actor) ? !requestedUserId || rule.userId === requestedUserId : rule.userId === actor.id);
  return {
    canManageAll: manager(actor), currentUserId: actor.id, destinations: destinations(),
    users: users.map(user => ({ id: user.id, fullName: name(user), active: user.status && user.approved })),
    links: visible.map(rule => ({ ...rule, version: version(rule), ownerName: name(users.find(user => user.id === rule.userId)), url: linkUrl(rule), managedLink: Boolean(rule.destinationUrl) })),
    hints: hints(config.rules, catalog, requestedUserId ?? actor.id),
  };
};

export const checkAffiliateLink = async (actor: AffiliateLinkActor, input: AffiliateLinkInput) => {
  const userId = ownerId(actor, input.userId);
  await refreshConfigCacheKeys([configKey]);
  const config = await loadAffiliateAssignments(), catalog = await fetchBookingUtmCatalog();
  const existing = input.id ? config.rules.find(rule => rule.id === input.id) : undefined;
  if (existing && existing.userId !== userId && !manager(actor)) throw new HttpError(403, 'You can only manage your own links.');
  const rule = { ...input, ...cleanTags(input), id: input.id ?? '', userId };
  const conflicts = config.rules.filter(other => other.id !== rule.id && other.userId !== userId && affiliateRulesOverlap(rule, other));
  const catalogHints = hints(config.rules, catalog, userId) as Record<AffiliateTagField, Array<{ value: string; seenInBookings: boolean; assignedToSelf: boolean; assignedToOther: boolean }>>;
  return { available: conflicts.length === 0, conflictCount: conflicts.length,
    conflicts: manager(actor) ? conflicts.map(x => ({ id: x.id, userId: x.userId })) : [],
    tags: Object.fromEntries(affiliateTagFields.map(field => [field, catalogHints[field].find(x => x.value.toLowerCase() === rule[field].toLowerCase()) ?? { value: rule[field], seenInBookings: false, assignedToSelf: false, assignedToOther: false }])) };
};

export const saveAffiliateLink = async (actor: AffiliateLinkActor, input: AffiliateLinkInput) => {
  await refreshConfigCacheKeys([destinationKey]);
  const userId = ownerId(actor, input.userId), tags = cleanTags(input), url = destination(input.destinationUrl);
  const label = typeof input.label === 'string' ? input.label.trim() : '';
  if (!label || label.length > 120) throw new HttpError(400, 'Enter a link name of up to 120 characters.');
  const user = await User.findByPk(userId, { attributes: ['id','status','approved'] });
  if (!user || !user.status || !user.approved) throw new HttpError(400, 'Choose an active, approved affiliate or staff account.');
  await withSystemManagementConfigLock(async () => {
    await refreshConfigCacheKeys([configKey]);
    const config = await loadAffiliateAssignments();
    const existing = input.id ? config.rules.find(rule => rule.id === input.id) : undefined;
    if (input.id && !existing) throw new HttpError(404, 'This link no longer exists. Refresh and try again.');
    if (existing && existing.userId !== userId) throw new HttpError(403, 'A saved link cannot be transferred to another affiliate.');
    if (existing && input.version !== version(existing)) throw new HttpError(409, 'This link changed in another session. Refresh before editing.');
    const changed = existing && affiliateTagFields.some(field => (existing[field] ?? '').toLowerCase() !== tags[field].toLowerCase());
    if (changed) {
      const filters = affiliateTagFields.filter(field => affiliateTagValues(existing[field]).length).map(field =>
        where(fn('lower', col(field.replace('utm','utm_').toLowerCase())), { [Op.in]: affiliateTagValues(existing[field]) }));
      if (await Booking.count({ where: { [Op.and]: filters, ...(existing.validFrom ? { sourceReceivedAt: { [Op.gte]: new Date(existing.validFrom) } } : {}) } })) {
        throw new HttpError(409, 'This link has bookings. Create another link to use different tracking tags.');
      }
    }
    const rule: AffiliateAssignmentRule = { ...existing, id: existing?.id ?? randomUUID(), userId, ...tags,
      notes: existing?.notes ?? null, label, destinationUrl: url, validFrom: existing?.validFrom ?? (!existing ? new Date().toISOString() : undefined) };
    await updateAffiliateAssignments({ actorId: actor.id, rules: existing ? config.rules.map(x => x.id === rule.id ? rule : x) : [...config.rules, rule] });
  });
  return getAffiliateLinks(actor);
};
