import { createHash } from 'node:crypto';
import { Op, QueryTypes } from 'sequelize';
import database from '../config/database.js';
import Product from '../models/Product.js';
import HttpError from '../errors/HttpError.js';
import { type GygApiMode } from '../config/getYourGuideApiConfig.js';
import { getGygMappings } from './getYourGuideIntegrationService.js';
import { getGygAddonCatalog } from './getYourGuideAddonService.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';

const fail = (errorCode: string, message: string): never => { throw new HttpError(400, message, { errorCode }); };
const keys = ['GYG_API_SUPPLIER_ID', 'GYG_API_SUPPLIER_NAME', 'GYG_API_DESTINATION_CITY', 'GYG_API_DESTINATION_COUNTRY'];
async function supplier() {
  await refreshConfigCacheKeys(keys);
  return { id: String(getConfigValue(keys[0]) || '').trim(), name: String(getConfigValue(keys[1]) || '').trim(),
    city: String(getConfigValue(keys[2]) || '').trim(), country: String(getConfigValue(keys[3]) || '').trim() };
}
async function mappedProduct(id: string, mode: GygApiMode) {
  const mapping = (await getGygMappings(mode)).find(m => m.externalProductId === id);
  const product = mapping ? await Product.findByPk(mapping.productId) : null;
  if (!mapping || !product?.status) return fail('INVALID_PRODUCT', 'This GetYourGuide option is not configured or available');
  return { mapping, product };
}
export async function getGygProductList(id: string, mode: GygApiMode) {
  const owner = await supplier();
  if (!owner.id || id !== owner.id) return fail('INVALID_SUPPLIER', 'Supplier ID not found');
  const mappings = await getGygMappings(mode);
  const products = await Product.findAll({ where: { id: { [Op.in]: mappings.map(m => m.productId) }, status: true } });
  const byId = new Map(products.map(p => [p.id, p]));
  return { supplierId: owner.id, supplierName: owner.name.slice(0, 512), products: mappings.filter(m => byId.has(m.productId))
    .map(m => ({ productId: m.externalProductId, productTitle: (m.title || byId.get(m.productId)!.name).slice(0, 512) })) };
}
export async function getGygProductDetails(id: string, mode: GygApiMode) {
  const { mapping, product } = await mappedProduct(id, mode), owner = await supplier();
  if (!owner.id || !owner.city || !/^[A-Z]{3}$/.test(owner.country)) throw new HttpError(503, 'GetYourGuide supplier destination is not configured');
  const content = product.storefrontConfig?.content;
  return { supplierId: owner.id, productTitle: (mapping.title || product.name).slice(0, 512),
    productDescription: String(content?.summary || content?.description || '').replace(/<[^>]*>/g, '').slice(0, 512),
    destinationLocation: { city: owner.city, country: owner.country },
    configuration: { participantsConfiguration: { min: mapping.minParticipants ?? 1, max: mapping.maxParticipants } } };
}
export async function getGygPricingCategories(id: string, mode: GygApiMode) {
  const { mapping } = await mappedProduct(id, mode);
  return { pricingCategories: mapping.categories.map(category => {
    const definition = mapping.categoryDefinitions?.find(d => d.category === category);
    const flat = mapping.priceMode === 'flat' ? mapping.prices?.find(p => p.category === category) : null;
    return { category, minTicketAmount: definition?.minTicketAmount ?? 1, maxTicketAmount: definition?.maxTicketAmount ?? mapping.maxParticipants,
      ageFrom: definition?.ageFrom ?? null, ageTo: definition?.ageTo ?? null, bookingCategory: 'STANDARD',
      ...(flat ? { price: [{ priceType: 'RETAIL_PRICE', price: flat.price, currency: mapping.currency }] } : {}) };
  }) };
}
export async function getGygAddons(id: string, mode: GygApiMode) {
  const { mapping } = await mappedProduct(id, mode);
  return { addons: (await getGygAddonCatalog(mapping)).map(({ addonType, addonDescription, retailPrice, currency }) => ({ addonType, addonDescription, retailPrice, currency })) };
}
/** Read-only certification fixture: never called by booking or live catalog handlers. */
export async function getGygCertificationAddons(id: string) {
  await refreshConfigCacheKeys(['GYG_API_ADDON_CERTIFICATION_UNTIL']);
  const until = String(getConfigValue('GYG_API_ADDON_CERTIFICATION_UNTIL') || '');
  if (!until || !Number.isFinite(Date.parse(until)) || Date.parse(until) <= Date.now()) {
    throw new HttpError(503, 'The isolated GetYourGuide add-on test is disabled or expired');
  }
  const { mapping } = await mappedProduct(id, 'test');
  return { addons: (await getGygAddonCatalog(mapping, undefined, true)).map(({ addonType, addonDescription, retailPrice, currency }) => ({ addonType, addonDescription, retailPrice, currency })) };
}
const record = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, maximum: number) => typeof value === 'string' ? value.trim().slice(0, maximum) : '';
export async function recordGygNotification(input: unknown, mode: GygApiMode) {
  const data = record(record(input).data), product = record(data.productDetails), details = record(data.notificationDetails);
  const productId = text(product.productId, 192), dateTime = text(data.dateTime, 64);
  if (data.notificationType !== 'PRODUCT_DEACTIVATION' || !productId || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/i.test(dateTime) || !Number.isFinite(Date.parse(dateTime))) {
    return fail('VALIDATION_FAILURE', 'A product deactivation notification with productId and ISO dateTime is required');
  }
  const payload = { notificationType: 'PRODUCT_DEACTIVATION', description: text(data.description, 4000), dateTime,
    supplierName: text(data.supplierName, 512), integrationName: text(data.integrationName, 512),
    productDetails: { productId, gygTourOptionId: text(product.gygTourOptionId, 192), tourOptionTitle: text(product.tourOptionTitle ?? product.tourTitle, 512) },
    notificationDetails: Object.fromEntries(['failedRequestType', 'deactivationTimestamp', 'gygBookingReference', 'travellers', 'errorType', 'errorMessageReceived',
      'vacanciesReceivedAfterGetAvailability', 'activityStartTime', 'activityTimeZone'].map(key => [key, text(details[key], 2000)])) };
  const fingerprint = createHash('sha256').update(JSON.stringify([mode, productId, product.gygTourOptionId, data.notificationType, new Date(dateTime).toISOString(), details.gygBookingReference ?? null])).digest('hex');
  await database.query(`INSERT INTO getyourguide_notifications(mode,external_product_id,notification_type,occurred_at,payload,fingerprint)
    VALUES(:mode,:productId,'PRODUCT_DEACTIVATION',:dateTime,CAST(:payload AS jsonb),:fingerprint) ON CONFLICT(fingerprint) DO NOTHING`,
  { replacements: { mode, productId, dateTime, payload: JSON.stringify(payload), fingerprint } });
  // GetYourGuide deactivating an option must not deactivate the shared OmniLodge product.
  return {};
}
export async function getGygNotifications() {
  return database.query(`SELECT id,external_product_id,notification_type,occurred_at,received_at,payload FROM getyourguide_notifications
    WHERE mode='prod' ORDER BY occurred_at DESC,id DESC LIMIT 100`, { type: QueryTypes.SELECT });
}
