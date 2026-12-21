import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { getCountryCallingCode, type CountryCode } from 'libphonenumber-js/min';
import { Op, type Transaction } from 'sequelize';
import sequelize from '../config/database.js';
import Booking from '../models/Booking.js';
import Product from '../models/Product.js';
import StorefrontOrder from '../models/StorefrontOrder.js';
import StorefrontOrderItem from '../models/StorefrontOrderItem.js';
import { sendMessage } from './bookings/gmailClient.js';
import { createBookingBarcodes, type BookingBarcodeImageMode } from './bookingBarcodeService.js';
import { customerConfirmationActivities, type EmailActivity } from './storefrontConfirmationActivities.js';
import { getConfigValue } from './configService.js';
import { findLockedStorefrontOrderWithItems } from './storefrontOrderPersistenceService.js';
import { getStorefrontCancellationPolicy } from './storefrontPublicConfigService.js';
import type { StorefrontBankTransferAccount } from './storefrontBankTransferConfigService.js';
import logger from '../utils/logger.js';
import type {
  StorefrontCancellationPolicy,
  StorefrontMeetingPoint,
  StorefrontProductContent,
} from '../types/storefront.js';

dayjs.extend(utc);
dayjs.extend(timezone);

const SUPPORT_PHONE = '+48791847981';
const SUPPORT_EMAIL = 'pubthroughkrakow@gmail.com';

const escapeHtml = (value: unknown): string =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const header = (value: unknown): string => String(value ?? '').replace(/[\r\n]+/g, ' ').trim();

const fromAddress = (): string | null => {
  const address = header(getConfigValue('STOREFRONT_EMAIL_FROM_ADDRESS'));
  if (!address) return null;
  const name = header(getConfigValue('STOREFRONT_EMAIL_FROM_NAME'));
  return name ? `"${name.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}" <${address}>` : address;
};

const money = (value: number | string, currency: string): string =>
  new Intl.NumberFormat('en-GB', { style: 'currency', currency }).format(Number(value));

const dateLabel = (value: string | null): string => {
  if (!value) return 'To be confirmed';
  const parsed = dayjs(value);
  return parsed.isValid() ? parsed.format('dddd, D MMMM YYYY') : value;
};

const timeLabel = (value: string | null): string => value || 'To be confirmed';

type BookingIdByItemId = ReadonlyMap<number, number>;

export type StorefrontEmailProductDetails = {
  summary: string;
  description: string;
  highlights: string[];
  importantInformation: string[];
  meetingPoint: StorefrontMeetingPoint | null;
};

type ProductDetailsByProductId = ReadonlyMap<number, StorefrontEmailProductDetails>;

export type StorefrontConfirmationNotificationPreferences = {
  customerConfirmation: boolean;
  internalConfirmation: boolean;
};

const DEFAULT_CONFIRMATION_NOTIFICATION_PREFERENCES: StorefrontConfirmationNotificationPreferences = {
  customerConfirmation: true,
  internalConfirmation: true,
};

const recordValue = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;

const booleanPreference = (
  source: Record<string, unknown> | null,
  keys: string[],
  fallback: boolean,
): boolean => {
  if (!source) return fallback;
  for (const key of keys) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
    const value = source[key];
    if (typeof value === 'boolean') return value;
    if (typeof value === 'string') {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true') return true;
      if (normalized === 'false') return false;
    }
    return Boolean(value);
  }
  return fallback;
};

export const getStorefrontOrderConfirmationNotificationPreferences = (
  order: Pick<StorefrontOrder, 'metadata'>,
): StorefrontConfirmationNotificationPreferences => {
  const metadata = recordValue(order.metadata);
  const source =
    recordValue(metadata?.confirmationNotifications)
    ?? recordValue(metadata?.notificationPreferences)
    ?? null;
  return {
    customerConfirmation: booleanPreference(
      source,
      ['customerConfirmation', 'customerConfirmationEnabled', 'sendCustomerConfirmation', 'customer'],
      DEFAULT_CONFIRMATION_NOTIFICATION_PREFERENCES.customerConfirmation,
    ),
    internalConfirmation: booleanPreference(
      source,
      ['internalConfirmation', 'internalConfirmationEnabled', 'sendInternalConfirmation', 'internal'],
      DEFAULT_CONFIRMATION_NOTIFICATION_PREFERENCES.internalConfirmation,
    ),
  };
};

const normalizeTextList = (value: unknown): string[] => (
  Array.isArray(value)
    ? value.map((item) => String(item ?? '').trim()).filter(Boolean)
    : []
);

export const normalizeProductDetails = (content: StorefrontProductContent | undefined): StorefrontEmailProductDetails => {
  const meetingPoint = content?.meetingPoint;
  const normalizedMeetingPoint = meetingPoint && typeof meetingPoint === 'object'
    ? {
        name: String(meetingPoint.name ?? '').trim(),
        address: String(meetingPoint.address ?? '').trim(),
        instructions: String(meetingPoint.instructions ?? '').trim(),
        mapUrl: String(meetingPoint.mapUrl ?? '').trim(),
        photoUrl: String(meetingPoint.photoUrl ?? '').trim(),
        photoAlt: String(meetingPoint.photoAlt ?? '').trim(),
      }
    : null;
  const hasMeetingPoint = normalizedMeetingPoint && Object.values(normalizedMeetingPoint).some(Boolean);

  return {
    summary: String(content?.summary ?? '').trim(),
    description: String(content?.description ?? '').trim(),
    highlights: normalizeTextList(content?.highlights),
    importantInformation: normalizeTextList(content?.importantInformation),
    meetingPoint: hasMeetingPoint ? normalizedMeetingPoint : null,
  };
};

/** Read the same current product content for the paid receipt and confirmation email. */
export const loadOrderProductDetails = async (
  items: ReadonlyArray<Pick<StorefrontOrderItem, 'productId'>>,
  transaction?: Transaction,
): Promise<ProductDetailsByProductId> => {
  const productIds = Array.from(new Set(items.map(item => Number(item.productId))));
  if (!productIds.length) return new Map();
  const products = await Product.findAll({
    where: { id: { [Op.in]: productIds } },
    attributes: ['id', 'storefrontConfig'],
    transaction,
  });
  return new Map(products.map(product => [
    Number(product.id), normalizeProductDetails(product.storefrontConfig?.content),
  ]));
};

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });

const countryLabel = (countryCode: string | null): string => {
  if (!countryCode) return 'Not provided';
  try {
    return `${countryNames.of(countryCode) || countryCode} (+${getCountryCallingCode(countryCode as CountryCode)})`;
  } catch {
    return countryCode;
  }
};

const guestLabel = (item: StorefrontOrderItem): string => {
  const options = item.options && typeof item.options === 'object' ? item.options : {};
  const rawParticipants = options.participants;
  if (!rawParticipants || typeof rawParticipants !== 'object' || Array.isArray(rawParticipants)) {
    return `${item.quantity} guest${item.quantity === 1 ? '' : 's'}`;
  }
  const participants = rawParticipants as Record<string, unknown>;
  const men = Number(participants.men) || 0;
  const women = Number(participants.women) || 0;
  return `${men} ${men === 1 ? 'man' : 'men'} · ${women} ${women === 1 ? 'woman' : 'women'}`;
};

const orderGuestSubjectLabel = (items: StorefrontOrderItem[]): string => {
  const count = (value: unknown): number => {
    const parsed = Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : 0;
  };
  const totals = items.reduce((result, item) => {
    const quantity = count(item.quantity);
    const participants = recordValue(item.options?.participants);
    const men = count(participants?.men);
    const women = count(participants?.women);
    if (men + women > quantity) {
      result.unspecified += quantity;
    } else {
      result.men += men;
      result.women += women;
      result.unspecified += quantity - men - women;
    }
    return result;
  }, { men: 0, women: 0, unspecified: 0 });
  if (!totals.men && !totals.women) {
    return `${totals.unspecified} ${totals.unspecified === 1 ? 'Guest' : 'Guests'}`;
  }
  return [
    ...(totals.men ? [`${totals.men} ${totals.men === 1 ? 'Man' : 'Men'}`] : []),
    ...(totals.women ? [`${totals.women} ${totals.women === 1 ? 'Woman' : 'Women'}`] : []),
    ...(totals.unspecified ? [`${totals.unspecified} Unspecified`] : []),
  ].join(' · ');
};

const detailRow = (label: string, value: unknown): string => `
  <tr>
    <td style="padding:11px 0;color:#a89ca2;font-family:Arial,sans-serif;font-size:14px;line-height:1.4;vertical-align:top">${escapeHtml(label)}</td>
    <td style="padding:11px 0 11px 16px;color:#fff8f2;font-family:Arial,sans-serif;font-size:14px;font-weight:700;line-height:1.4;text-align:right;vertical-align:top">${escapeHtml(value)}</td>
  </tr>`;

const safeHttpUrl = (value: string | undefined): string | null => {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : null;
  } catch {
    return null;
  }
};

export const confirmationMeetingPoint = (point: StorefrontMeetingPoint | null | undefined) => {
  if (!point) return null;
  const mapUrl = safeHttpUrl(point.mapUrl) ?? '';
  const photoUrl = safeHttpUrl(point.photoUrl) ?? '';
  if (!point.name && !point.address && !point.instructions && !mapUrl && !photoUrl) return null;
  return {
    name: point.name ?? '', address: point.address ?? '', instructions: point.instructions ?? '',
    mapUrl, photoUrl, photoAlt: point.photoAlt ?? '',
  };
};

const bulletListHtml = (title: string, items: string[], color: string): string => {
  if (items.length === 0) return '';
  return `
    <div style="margin-top:18px;padding-top:17px;border-top:1px solid #3d3036">
      <div style="margin-bottom:10px;text-align:center;color:${color};font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase">${escapeHtml(title)}</div>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        ${items.map((item) => `
          <tr>
            <td style="width:18px;padding:5px 0;color:${color};font-family:Arial,sans-serif;font-size:15px;font-weight:900;vertical-align:top">&#8226;</td>
            <td style="padding:5px 0;color:#ded4d8;font-family:Arial,sans-serif;font-size:14px;line-height:1.55">${escapeHtml(item)}</td>
          </tr>`).join('')}
      </table>
    </div>`;
};

const meetingPointHtml = (meetingPoint: StorefrontMeetingPoint | null): string => {
  if (!meetingPoint) return '';
  const mapUrl = safeHttpUrl(meetingPoint.mapUrl);
  const photoUrl = safeHttpUrl(meetingPoint.photoUrl);
  return `
    <div style="margin-top:18px;padding:18px;background:#0c0a0b;border-left:4px solid #ff168f;text-align:center">
      <div style="color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase">Meeting point</div>
      ${meetingPoint.name ? `<div style="margin-top:8px;color:#fff8f2;font-family:Arial,sans-serif;font-size:18px;font-weight:800;line-height:1.35">${escapeHtml(meetingPoint.name)}</div>` : ''}
      ${meetingPoint.address ? `<div style="margin-top:5px;color:#c9bdc2;font-family:Arial,sans-serif;font-size:14px;line-height:1.55">${escapeHtml(meetingPoint.address)}</div>` : ''}
      ${meetingPoint.instructions ? `<div style="margin-top:11px;color:#ffd438;font-family:Arial,sans-serif;font-size:14px;font-weight:700;line-height:1.55">${escapeHtml(meetingPoint.instructions)}</div>` : ''}
      ${photoUrl ? `<img src="${escapeHtml(photoUrl)}" alt="${escapeHtml(meetingPoint.photoAlt || meetingPoint.name || 'Meeting point')}" width="480" style="display:block;width:100%;max-width:480px;height:auto;margin:16px auto 0;border-radius:8px" />` : ''}
      ${mapUrl ? `<table role="presentation" cellpadding="0" cellspacing="0" align="center" style="margin:15px auto 0"><tr><td bgcolor="#ffd438"><a href="${escapeHtml(mapUrl)}" style="display:inline-block;padding:11px 17px;color:#080708;font-family:Arial,sans-serif;font-size:12px;font-weight:900;text-decoration:none">OPEN IN GOOGLE MAPS</a></td></tr></table>` : ''}
    </div>`;
};

const addonSelection = (addon: Record<string, unknown>): string => {
  const variants = Array.isArray(addon.variants)
    ? addon.variants
        .map((rawVariant) => {
          if (!rawVariant || typeof rawVariant !== 'object' || Array.isArray(rawVariant)) return null;
          const variant = rawVariant as Record<string, unknown>;
          const value = String(variant.value ?? '').trim();
          const quantity = Number(variant.quantity);
          return value && Number.isInteger(quantity) && quantity > 0 ? `${value} × ${quantity}` : null;
        })
        .filter((value): value is string => value !== null)
    : [];
  if (variants.length > 0) return variants.join(' · ');
  const value = String(addon.value ?? '').trim();
  if (value) return value;
  return String(addon.quantity ?? 1);
};

const addonLabel = (addon: Record<string, unknown>): string =>
  `${addon.name ?? 'Add-on'}: ${addonSelection(addon)}`;

const bookingIdForItem = (
  item: StorefrontOrderItem,
  bookingIdsByItemId: BookingIdByItemId,
): number | null => bookingIdsByItemId.get(Number(item.id)) ?? null;

const itemCard = (
  item: StorefrontOrderItem,
  currency: string,
  bookingIdsByItemId: BookingIdByItemId,
  showBookingId: boolean,
  productDetails: StorefrontEmailProductDetails | null,
): string => {
  const addons = Array.isArray(item.addons) ? item.addons : [];
  const bookingId = bookingIdForItem(item, bookingIdsByItemId);
  const experienceLabel = item.quantity > 1
    ? `Experience (${item.quantity} × ${money(item.unitPrice, currency)})`
    : 'Experience';
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px;background:#171315;border:1px solid #49353f">
      <tr><td style="padding:24px 22px">
        <div style="text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:1.7px;text-transform:uppercase">Your experience</div>
        <div style="margin-top:8px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:29px;font-weight:900;line-height:1.15;text-transform:uppercase">${escapeHtml(item.productName)}</div>
        ${showBookingId && bookingId ? `<div style="margin-top:9px;text-align:center;color:#a89ca2;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:1px;text-transform:uppercase">OmniLodge booking ID <span style="color:#ffd438;font-size:17px;letter-spacing:0">${bookingId}</span></div>` : ''}
        ${productDetails?.summary ? `<div style="margin:13px auto 0;max-width:480px;text-align:center;color:#ffd438;font-family:Arial,sans-serif;font-size:16px;font-weight:800;line-height:1.5">${escapeHtml(productDetails.summary)}</div>` : ''}
        ${productDetails?.description ? `<div style="margin:8px auto 0;max-width:500px;text-align:center;color:#c9bdc2;font-family:Arial,sans-serif;font-size:14px;line-height:1.65">${escapeHtml(productDetails.description)}</div>` : ''}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:9px">
          ${detailRow('Date', dateLabel(item.experienceDate))}
          ${detailRow('Start time', timeLabel(item.experienceTime))}
          ${detailRow('Guests', guestLabel(item))}
          ${detailRow(experienceLabel, money(item.baseTotal, currency))}
          ${addons.length > 0 ? '<tr><td colspan="2" style="padding:16px 0 4px;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:1.5px;text-align:center;text-transform:uppercase">Add-ons</td></tr>' : ''}
          ${addons.map((addon) => detailRow(addonLabel(addon), money(Number(addon.total) || 0, currency))).join('')}
          ${detailRow('Experience total', money(item.total, currency))}
        </table>
        ${productDetails ? bulletListHtml('Highlights', productDetails.highlights, '#ffd438') : ''}
        ${productDetails ? bulletListHtml('Important information', productDetails.importantInformation, '#ff168f') : ''}
        ${meetingPointHtml(productDetails?.meetingPoint ?? null)}
      </td></tr>
    </table>`;
};

const shell = (preheader: string, content: string, confirmation?: 'receipt' | 'recommendations'): string => `
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="x-apple-disable-message-reformatting">
    <title>${escapeHtml(preheader)}</title>${confirmation ? `
    <style>
      @media only screen and (max-width:380px) {
        .ktk-receipt-outer {padding:16px 6px!important}
        .ktk-receipt-inner {padding:26px 12px!important;overflow-wrap:anywhere}
      }${confirmation === 'recommendations' ? `
      @supports (background:linear-gradient(transparent,black)) and (position:relative) {
        .ktk-pick .ktk-caption {position:relative;margin-top:-72px;padding-top:62px!important;background:linear-gradient(transparent,#0b0a0bf2 47%,#0b0a0b 82%)}
      }
      @media only screen and (max-width:540px) {
        .ktk-pick {display:block!important;width:100%!important;padding:0 0 16px!important}
        .ktk-pick img {width:100%!important;height:auto!important;max-height:260px!important}
        .ktk-pick-title {font-size:25px!important}
      }` : ''}
    </style>` : ''}
  </head>
  <body style="margin:0;padding:0;background:#080708">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent">${escapeHtml(preheader)}</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;background:#080708">
      <tr>
        <td align="center"${confirmation ? ' class="ktk-receipt-outer"' : ''} style="padding:24px 12px">
          <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;background:#110d0f;border:1px solid #49353f">
            <tr><td style="height:7px;background:#ff168f"></td></tr>
            <tr><td${confirmation ? ' class="ktk-receipt-inner"' : ''} style="padding:36px 26px 30px">${content}</td></tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;

const policyHtml = (policy: StorefrontCancellationPolicy): string => {
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:20px;background:#171315;border:1px solid #49353f">
      <tr><td style="padding:20px;color:#c9bdc2;font-family:Arial,sans-serif;font-size:14px;line-height:1.65;text-align:center">
        <div style="margin-bottom:8px;color:#ff168f;font-size:11px;font-weight:800;letter-spacing:1.6px;text-transform:uppercase">Booking terms</div>
        <div style="margin-bottom:8px;color:#fff8f2;font-size:19px;font-weight:800">${escapeHtml(policy.title)}</div>
        <div style="margin-bottom:8px">${escapeHtml(policy.summary)}</div>
        ${policy.items
          .map(
            (item) =>
              `<div style="margin-top:10px;padding-top:10px;border-top:1px solid #3d3036"><strong style="color:#ffd438">${escapeHtml(item.title)}:</strong> ${escapeHtml(item.description)}</div>`,
          )
          .join('')}
      </td></tr>
    </table>`;
};

const contactHtml = `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px;background:#0c0a0b;border:1px solid #3d3036">
    <tr><td align="center" style="padding:20px;color:#a89ca2;font-family:Arial,sans-serif;font-size:14px;line-height:1.7">
      <div style="color:#fff8f2;font-size:17px;font-weight:800">Need to change something?</div>
      <div style="margin-top:5px">Reply to this email, call <a href="tel:${SUPPORT_PHONE}" style="color:#ffd438;font-weight:800;text-decoration:none">${SUPPORT_PHONE}</a>, or email <a href="mailto:${SUPPORT_EMAIL}" style="color:#ffd438;font-weight:800;text-decoration:none">${SUPPORT_EMAIL}</a>.</div>
    </td></tr>
  </table>`;

const referenceDetails = (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId,
): { label: string; value: string } => {
  const items = order.items || [];
  const bookingId = items.length === 1 ? bookingIdForItem(items[0], bookingIdsByItemId) : null;
  return bookingId
    ? { label: 'Booking reference', value: String(bookingId) }
    : { label: 'Order reference', value: order.publicId };
};

const referenceHtml = (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId,
  barcodeImages: ReadonlyMap<number, string> = new Map(),
): string => {
  const reference = referenceDetails(order, bookingIdsByItemId);
  const items = order.items || [];
  const barcodeContent = items.map((item) => {
    const bookingId = bookingIdForItem(item, bookingIdsByItemId);
    const imageSource = bookingId ? barcodeImages.get(bookingId) : null;
    if (!imageSource || !bookingId) return '';
    return `
        ${items.length > 1 ? `<div style="margin-top:20px;color:#fff8f2;font-size:14px;font-weight:800;line-height:1.5">${escapeHtml(item.productName)}<br><span style="color:#ffd438">Booking reference: ${bookingId}</span></div>` : ''}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:320px;margin:16px auto 0">
          <tr><td align="center" style="padding:0">
            <img src="${escapeHtml(imageSource)}" alt="Barcode for booking ${bookingId}" width="320" style="display:block;width:100%;max-width:320px;height:auto;border:0;background:#ffffff">
          </td></tr>
        </table>`;
  }).join('');
  return `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-bottom:22px;background:#1b1016;border:1px solid #49353f">
      <tr><td align="center" style="padding:23px;color:#ffffff;font-family:Arial,sans-serif">
        <div style="color:#ff168f;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase">${escapeHtml(reference.label)}</div>
        <div style="margin-top:8px;color:#ffd438;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:34px;font-weight:900;line-height:1.2;word-break:break-all">${escapeHtml(reference.value)}</div>
        ${barcodeContent}
      </td></tr>
    </table>`;
};

const paymentHtml = (order: StorefrontOrder): string => `
  <div style="margin:26px 0 8px;text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase">Payment</div>
  <div style="margin-bottom:10px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:30px;font-weight:900;text-transform:uppercase">${order.orderSource === 'partner' && order.paymentStatus !== 'paid' ? 'Payment due at arrival' : 'Paid in full'}</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #49353f;border-bottom:1px solid #49353f">
    ${detailRow('Experiences', money(order.subtotal, order.currency))}
    ${detailRow('Add-ons', money(order.addonTotal, order.currency))}
    ${Number(order.discountTotal) > 0 ? detailRow('Discount', `-${money(order.discountTotal, order.currency)}`) : ''}
    ${order.metadata?.bookingUpgradeRequestId ? detailRow('Booking total', money(Number(order.metadata.totalBeforeCredit), order.currency)) + detailRow('Previously paid', money(Number(order.metadata.priorPaymentCredit), order.currency)) : ''}
    ${detailRow(order.metadata?.bookingUpgradeRequestId ? 'Paid with this upgrade' : order.orderSource === 'partner' && order.paymentStatus !== 'paid' ? 'Amount due' : 'Total paid', money(order.total, order.currency))}
  </table>`;

const customerHtml = (order: StorefrontOrder): string => {
  const name = `${order.customerFirstName} ${order.customerLastName}`.trim();
  return `
    <div style="margin:26px 0 8px;text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase">Booked for</div>
    <div style="margin-bottom:10px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:30px;font-weight:900;text-transform:uppercase">Customer details</div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #49353f;border-bottom:1px solid #49353f">
      ${detailRow('Name', name)}
      ${detailRow('Email', order.customerEmail)}
      ${detailRow('Phone', order.customerPhone || 'Not provided')}
      ${detailRow('Country', countryLabel(order.customerCountryCode))}
    </table>`;
};

const bookingDetailsHtml = (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId,
  productDetailsByProductId: ProductDetailsByProductId,
  barcodeImages: ReadonlyMap<number, string> = new Map(),
  introduction = '',
): string => {
  const items = order.items || [];
  return `
    ${referenceHtml(order, bookingIdsByItemId, barcodeImages)}
    ${introduction ? `<p style="margin:0 auto 25px;max-width:500px;text-align:center;color:#c9bdc2;font-family:Arial,sans-serif;font-size:16px;line-height:1.65">${escapeHtml(introduction)}</p>` : ''}
    <div style="margin:0 0 8px;text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase">Your booking</div>
    <div style="margin-bottom:17px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:32px;font-weight:900;text-transform:uppercase">Experience details</div>
    ${items.map((item) => itemCard(
      item,
      order.currency,
      bookingIdsByItemId,
      items.length > 1,
      productDetailsByProductId.get(Number(item.productId)) ?? null,
    )).join('')}`;
};

const coreHtml = (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId,
  productDetailsByProductId: ProductDetailsByProductId,
  barcodeImages: ReadonlyMap<number, string> = new Map(),
  introduction = '',
): string => `
    ${bookingDetailsHtml(order, bookingIdsByItemId, productDetailsByProductId, barcodeImages, introduction)}
    ${paymentHtml(order)}
    ${customerHtml(order)}`;

const itemText = (
  item: StorefrontOrderItem,
  currency: string,
  bookingIdsByItemId: BookingIdByItemId,
  showBookingId: boolean,
  productDetails: StorefrontEmailProductDetails | null,
): string[] => {
  const addons = Array.isArray(item.addons) ? item.addons : [];
  const bookingId = bookingIdForItem(item, bookingIdsByItemId);
  const experienceLabel = item.quantity > 1
    ? `Experience (${item.quantity} × ${money(item.unitPrice, currency)})`
    : 'Experience';
  return [
    item.productName,
    ...(showBookingId && bookingId ? [`OmniLodge booking ID: ${bookingId}`] : []),
    `Date: ${dateLabel(item.experienceDate)}`,
    `Start time: ${timeLabel(item.experienceTime)}`,
    `Guests: ${guestLabel(item)}`,
    `${experienceLabel}: ${money(item.baseTotal, currency)}`,
    ...(addons.length > 0 ? ['Add-ons:', ...addons.map((addon) => `- ${addonLabel(addon)}: ${money(Number(addon.total) || 0, currency)}`)] : []),
    `Experience total: ${money(item.total, currency)}`,
    ...(productDetails?.summary ? ['', productDetails.summary] : []),
    ...(productDetails?.description ? [productDetails.description] : []),
    ...(productDetails?.highlights.length
      ? ['', 'HIGHLIGHTS', ...productDetails.highlights.map((highlight) => `- ${highlight}`)]
      : []),
    ...(productDetails?.importantInformation.length
      ? ['', 'IMPORTANT INFORMATION', ...productDetails.importantInformation.map((information) => `- ${information}`)]
      : []),
    ...(productDetails?.meetingPoint
      ? [
          '',
          'MEETING POINT',
          ...(productDetails.meetingPoint.name ? [`Name: ${productDetails.meetingPoint.name}`] : []),
          ...(productDetails.meetingPoint.address ? [`Address: ${productDetails.meetingPoint.address}`] : []),
          ...(productDetails.meetingPoint.instructions ? [`Instructions: ${productDetails.meetingPoint.instructions}`] : []),
          ...(safeHttpUrl(productDetails.meetingPoint.mapUrl) ? [`Map: ${safeHttpUrl(productDetails.meetingPoint.mapUrl)}`] : []),
          ...(safeHttpUrl(productDetails.meetingPoint.photoUrl) ? [`Meeting point photo: ${safeHttpUrl(productDetails.meetingPoint.photoUrl)}`] : []),
        ]
      : []),
    '',
  ];
};

const bookingDetailsText = (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId,
  productDetailsByProductId: ProductDetailsByProductId,
): string[] => {
  const items = order.items || [];
  const reference = referenceDetails(order, bookingIdsByItemId);
  return [
    `${reference.label}: ${reference.value}`,
    '',
    'EXPERIENCE DETAILS',
    ...items.flatMap((item) => itemText(
      item,
      order.currency,
      bookingIdsByItemId,
      items.length > 1,
      productDetailsByProductId.get(Number(item.productId)) ?? null,
    )),
  ];
};

const coreText = (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId,
  productDetailsByProductId: ProductDetailsByProductId,
): string[] => [
    ...bookingDetailsText(order, bookingIdsByItemId, productDetailsByProductId),
    'PAYMENT',
    order.orderSource === 'partner' && order.paymentStatus !== 'paid' ? 'Status: Payment due at arrival' : 'Status: Paid in full',
    `Experiences: ${money(order.subtotal, order.currency)}`,
    `Add-ons: ${money(order.addonTotal, order.currency)}`,
    ...(Number(order.discountTotal) > 0 ? [`Discount: -${money(order.discountTotal, order.currency)}`] : []),
    ...(order.metadata?.bookingUpgradeRequestId ? [`Booking total: ${money(Number(order.metadata.totalBeforeCredit), order.currency)}`, `Previously paid: ${money(Number(order.metadata.priorPaymentCredit), order.currency)}`] : []),
    `${order.metadata?.bookingUpgradeRequestId ? 'Paid with this upgrade' : order.orderSource === 'partner' && order.paymentStatus !== 'paid' ? 'Amount due' : 'Total paid'}: ${money(order.total, order.currency)}`,
    '',
    'CUSTOMER DETAILS',
    `Name: ${order.customerFirstName} ${order.customerLastName}`.trim(),
    `Email: ${order.customerEmail}`,
    `Phone: ${order.customerPhone || 'Not provided'}`,
    `Country: ${countryLabel(order.customerCountryCode)}`,
  ];

const dueAtLabel = (value: Date | null): string => {
  if (!value) return 'As soon as possible';
  const parsed = dayjs(value).tz('Europe/Warsaw');
  return parsed.isValid() ? parsed.format('dddd, D MMMM YYYY [at] HH:mm') : 'As soon as possible';
};

const bankTransferPaymentHtml = (
  order: StorefrontOrder,
  account: StorefrontBankTransferAccount,
): string => `
  <div style="margin:26px 0 8px;text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2px;text-transform:uppercase">Bank transfer</div>
  <div style="margin-bottom:10px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:30px;font-weight:900;text-transform:uppercase">Payment required</div>
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #49353f;border-bottom:1px solid #49353f">
    ${detailRow('Experiences', money(order.subtotal, order.currency))}
    ${detailRow('Add-ons', money(order.addonTotal, order.currency))}
    ${Number(order.discountTotal) > 0 ? detailRow('Discount', `-${money(order.discountTotal, order.currency)}`) : ''}
    ${detailRow('Amount to transfer', money(order.total, order.currency))}
    ${detailRow('Payment reference', order.paymentReference || order.publicId)}
    ${order.paymentDueAt ? detailRow('Pay by', dueAtLabel(order.paymentDueAt)) : detailRow('Reservation expiry', 'No expiry')}
    ${detailRow('Beneficiary', account.beneficiary)}
    ${detailRow('IBAN / account', account.iban)}
    ${account.bankName ? detailRow('Bank', account.bankName) : ''}
    ${account.bic ? detailRow('BIC / SWIFT', account.bic) : ''}
  </table>
  ${account.instructions ? `<div style="margin-top:14px;padding:16px;background:#171315;border-left:4px solid #ffd438;color:#ded4d8;font-family:Arial,sans-serif;font-size:14px;line-height:1.6">${escapeHtml(account.instructions)}</div>` : ''}`;

export const buildCustomerBankTransferInstructionsEmail = (
  order: StorefrontOrder,
  account: StorefrontBankTransferAccount,
  bookingIdsByItemId: BookingIdByItemId = new Map(),
  productDetailsByProductId: ProductDetailsByProductId = new Map(),
) => {
  const firstName = order.customerFirstName || 'there';
  const firstItem = (order.items || [])[0];
  const preheader = `Your booking is reserved. Complete the bank transfer to confirm it.`;
  const content = `
    <div style="text-align:center;color:#ffd438;font-family:Arial,sans-serif;font-size:12px;font-weight:800;letter-spacing:1.7px;text-transform:uppercase">Krawl Through Krakow</div>
    <div style="margin-top:13px;text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2.2px;text-transform:uppercase">Awaiting bank transfer</div>
    <h1 style="margin:10px 0 11px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:43px;font-weight:900;line-height:1.05;text-transform:uppercase">Booking reserved, ${escapeHtml(firstName)}</h1>
    <p style="margin:0 auto 25px;max-width:510px;text-align:center;color:#c9bdc2;font-family:Arial,sans-serif;font-size:16px;line-height:1.65">We saved your place. Use the exact amount and payment reference below. Your final confirmation will arrive after our team verifies the transfer.</p>
    ${bookingDetailsHtml(order, bookingIdsByItemId, productDetailsByProductId)}
    ${bankTransferPaymentHtml(order, account)}
    ${customerHtml(order)}
    ${contactHtml}
    <p style="margin:24px 0 0;text-align:center;color:#8f8288;font-family:Arial,sans-serif;font-size:13px;line-height:1.6">Krawl Through Krakow</p>`;
  const textBody = [
    `BOOKING RESERVED, ${firstName}`,
    '',
    preheader,
    '',
    ...bookingDetailsText(order, bookingIdsByItemId, productDetailsByProductId),
    'BANK TRANSFER',
    `Experiences: ${money(order.subtotal, order.currency)}`,
    `Add-ons: ${money(order.addonTotal, order.currency)}`,
    ...(Number(order.discountTotal) > 0 ? [`Discount: -${money(order.discountTotal, order.currency)}`] : []),
    `Amount to transfer: ${money(order.total, order.currency)}`,
    `Payment reference: ${order.paymentReference || order.publicId}`,
    order.paymentDueAt ? `Pay by: ${dueAtLabel(order.paymentDueAt)}` : 'Reservation expiry: No expiry',
    `Beneficiary: ${account.beneficiary}`,
    `IBAN / account: ${account.iban}`,
    ...(account.bankName ? [`Bank: ${account.bankName}`] : []),
    ...(account.bic ? [`BIC / SWIFT: ${account.bic}`] : []),
    ...(account.instructions ? [`Instructions: ${account.instructions}`] : []),
    '',
    'Your final booking confirmation will be sent after the transfer is verified.',
    `Questions? Call ${SUPPORT_PHONE} or email ${SUPPORT_EMAIL}.`,
  ].join('\n');

  return {
    subject: `Bank transfer details - ${header(firstItem?.productName ?? 'Krakow experience')}`,
    htmlBody: shell(preheader, content),
    textBody,
  };
};

export const buildCustomerBankTransferCancellationEmail = (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId = new Map(),
  productDetailsByProductId: ProductDetailsByProductId = new Map(),
) => {
  const firstName = order.customerFirstName || 'there';
  const firstItem = (order.items || [])[0];
  const expired = order.metadata?.bankTransferCancellationReason === 'payment_deadline_expired';
  const preheader = expired
    ? 'Your bank-transfer reservation expired before payment was received.'
    : 'Your reserved booking has been cancelled.';
  const statusLabel = expired ? 'Reservation expired' : 'Booking cancelled';
  const heading = expired ? 'Reservation expired' : 'Reservation cancelled';
  const introduction = expired
    ? `Hi ${escapeHtml(firstName)}, the bank-transfer deadline passed before payment was recorded, so the places below are no longer being held.`
    : `Hi ${escapeHtml(firstName)}, your reserved booking below has been cancelled and the places are no longer being held.`;
  const content = `
    <div style="text-align:center;color:#ffd438;font-family:Arial,sans-serif;font-size:12px;font-weight:800;letter-spacing:1.7px;text-transform:uppercase">Krawl Through Krakow</div>
    <div style="margin-top:13px;text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2.2px;text-transform:uppercase">${statusLabel}</div>
    <h1 style="margin:10px 0 11px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:43px;font-weight:900;line-height:1.05;text-transform:uppercase">${heading}</h1>
    <p style="margin:0 auto 25px;max-width:510px;text-align:center;color:#c9bdc2;font-family:Arial,sans-serif;font-size:16px;line-height:1.65">${introduction}</p>
    ${bookingDetailsHtml(order, bookingIdsByItemId, productDetailsByProductId)}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;background:#171315;border-left:4px solid #ffd438">
      <tr><td style="padding:18px;color:#ded4d8;font-family:Arial,sans-serif;font-size:14px;line-height:1.65;text-align:center">
        No payment was recorded for this bank-transfer reservation, so no refund is due.
      </td></tr>
    </table>
    ${contactHtml}
    <p style="margin:24px 0 0;text-align:center;color:#8f8288;font-family:Arial,sans-serif;font-size:13px;line-height:1.6">Krawl Through Krakow</p>`;

  return {
    subject: `${expired ? 'Booking reservation expired' : 'Booking cancelled'} - ${header(firstItem?.productName ?? 'Krakow experience')}`,
    htmlBody: shell(preheader, content),
    textBody: [
      expired ? 'BOOKING RESERVATION EXPIRED' : 'BOOKING CANCELLED',
      '',
      expired
        ? `Hi ${firstName}, the bank-transfer deadline passed before payment was recorded, so the places are no longer being held.`
        : `Hi ${firstName}, your reserved booking has been cancelled and the places are no longer being held.`,
      '',
      ...bookingDetailsText(order, bookingIdsByItemId, productDetailsByProductId),
      'No payment was recorded for this bank-transfer reservation, so no refund is due.',
      '',
      `Questions? Call ${SUPPORT_PHONE} or email ${SUPPORT_EMAIL}.`,
    ].join('\n'),
  };
};

const activityPrice = (activity: EmailActivity) => `From PLN ${activity.price.toFixed(2)}`;

function offerPanel(offer: NonNullable<EmailActivity['discount']>, partial: boolean) {
  const { headline, code, conditions } = offer;
  const instruction = offer.storewide ? 'Enter this code in your cart.'
    : partial ? 'Enter this code in your cart for the marked activities.'
    : 'Enter this code in your cart for the activities below.';
  return {
    html: `<div class="ktk-offer" style="border:1px solid #ff168f;background:#260e1b;margin-bottom:16px;padding:17px 18px;font:15px/1.45 Arial,sans-serif;color:#fff8f2;text-align:left">
      <strong style="display:block;color:#ffd438;font:900 25px/1.2 Arial,sans-serif">${escapeHtml(headline)}</strong>
      <div style="margin:5px 0 10px">${instruction}</div>
      <strong style="display:inline-block;max-width:100%;box-sizing:border-box;padding:8px 14px;border:1px dashed #ff82c2;color:#fff8f2;font:800 18px/1.3 Arial,sans-serif;letter-spacing:1px;word-break:break-all">${escapeHtml(code)}</strong>
      ${conditions ? `<div style="margin-top:9px;color:#e5d7de;font-size:13px">${escapeHtml(conditions)}</div>` : ''}
    </div>`,
    lines: [headline, instruction, code, ...(conditions ? [conditions] : []), ''],
  };
}

// The photo and caption form one link. Live text keeps prices and destinations
// usable when remote pictures are blocked by a mail client.
function activityCard(activity: EmailActivity, right: boolean, mark: boolean) {
  const { name, imageUrl, href, minimum } = activity;
  return `<td class="ktk-pick" width="50%" valign="top" style="padding:0 ${right ? '0 16px 8px' : '8px 16px 0'}">
    <a href="${escapeHtml(href)}" style="display:block;text-decoration:none;background:#0b0a0b;border:1px solid #49353f;color:#fff8f2;text-align:left">
      <img src="${escapeHtml(imageUrl)}" alt="" width="282" height="180" style="display:block;width:100%;height:180px;object-fit:cover;border:0">
      <span class="ktk-caption" style="display:block;padding:15px 14px 17px;font-family:Arial,Helvetica,sans-serif">
        ${mark ? '<span style="display:inline-block;background:#ffd438;color:#080708;padding:5px 9px;margin-bottom:9px;font:800 12px/1.25 Arial,sans-serif">CODE APPLIES</span>' : ''}
        <span class="ktk-pick-title" style="display:block;color:#fff8f2;font:700 23px/1.14 Impact,'Arial Black',Arial,sans-serif;font-synthesis:none;letter-spacing:0.2px;text-transform:uppercase;overflow-wrap:anywhere">${escapeHtml(name)}</span>
        <span style="display:block;margin-top:8px;font-size:14px;line-height:34px;color:#fff8f2">
          <span aria-hidden="true" style="float:right;display:inline-block;width:34px;height:34px;line-height:34px;border-radius:50%;background:#ff168f;color:#080708;text-align:center;font-size:22px;font-weight:bold">&#8594;</span>
          From <strong style="color:#ffd438;font-weight:900">PLN ${activity.price.toFixed(2)}</strong>${minimum > 1 ? ` <span style="color:#d8cfd2;font-size:12px;font-weight:bold;white-space:nowrap"> · ${minimum}+ guests</span>` : ''}
        </span>
      </span>
    </a>
  </td>`;
}

function activitySection(activities: EmailActivity[], budget: number) {
  const cards: string[] = [];
  const lines: string[] = [];
  const partial = activities.some(activity => !activity.discount);
  let panel: ReturnType<typeof offerPanel> | undefined;
  for (const activity of activities) {
    const mark = partial && !!activity.discount;
    const card = activityCard(activity, cards.length % 2 === 1, mark);
    // Include the code and its first applicable card together or neither.
    if (!panel && activity.discount) {
      const candidate = offerPanel(activity.discount, partial);
      budget -= Buffer.byteLength(candidate.html, 'utf8');
      if (budget < Buffer.byteLength(card, 'utf8') + 50) break;
      panel = candidate;
    }
    budget -= Buffer.byteLength(card, 'utf8') + 50;
    if (budget < 0) break;
    cards.push(card);
    lines.push(`${activity.name} — ${activityPrice(activity)}${activity.minimum > 1 ? ' · ' + activity.minimum + '+ guests' : ''}${mark ? ' · CODE APPLIES' : ''}`, activity.href, '');
  }
  if (!cards.length) return { html: '', lines: [] };
  const rows: string[] = [];
  for (let i = 0; i < cards.length; i += 2) {
    rows.push(`<tr>${cards[i]}${cards[i + 1] ?? '<td width="50%"></td>'}</tr>`);
  }
  return {
    html: `<div id="confirmation-activities" style="margin-top:32px;padding-top:26px;border-top:1px solid #49353f;text-align:left">
      <div style="font:900 12px/1.5 Arial,sans-serif;letter-spacing:2px;color:#ff168f"><span style="display:inline-block;width:32px;border-top:3px solid #ff168f;vertical-align:middle"></span>&nbsp; OUR LOCAL PICKS</div>
      <h2 style="margin:10px 0 18px;font:700 34px/1.04 Impact,'Arial Black',Arial,sans-serif;font-synthesis:none;letter-spacing:0.3px;color:#fff8f2;text-align:left">WHAT’S NEXT IN <span style="color:#ff168f">KRAKOW?</span></h2>
      ${panel?.html ?? ''}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="table-layout:fixed;width:100%">${rows.join('')}</table>
    </div>`,
    lines: ['OUR LOCAL PICKS', 'WHAT’S NEXT IN KRAKOW?', '', ...(panel?.lines ?? []), ...lines],
  };
}

export const buildCustomerStorefrontEmail = async (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId = new Map(),
  productDetailsByProductId: ProductDetailsByProductId = new Map(),
  imageMode: BookingBarcodeImageMode = 'cid',
  activities: EmailActivity[] = [],
) => {
  const firstName = order.customerFirstName || 'there';
  const items = order.items || [];
  const barcodes = await createBookingBarcodes(
    items.map((item) => bookingIdForItem(item, bookingIdsByItemId) ?? 0),
    imageMode,
  );
  const cancellationPolicy = getStorefrontCancellationPolicy();
  const firstItem = items[0];
  const payAtArrival = order.orderSource === 'partner' && order.paymentStatus !== 'paid';
  const preheader = `${payAtArrival ? 'Pay at the meeting point.' : 'Payment received.'} Your ${firstItem?.productName ?? 'Krakow experience'} is confirmed.`;
  const content = `
    <div style="text-align:center;color:#ffd438;font-family:Arial,sans-serif;font-size:12px;font-weight:800;letter-spacing:1.7px;text-transform:uppercase">Krawl Through Krakow</div>
    <div style="margin-top:13px;text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2.2px;text-transform:uppercase">${payAtArrival ? 'Reservation confirmed — payment due' : 'Payment confirmed'}</div>
    <h1 style="margin:10px 0 11px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:43px;font-weight:900;line-height:1.05;text-transform:uppercase">You're booked, ${escapeHtml(firstName)}!</h1>
    ${coreHtml(order, bookingIdsByItemId, productDetailsByProductId, barcodes.imageSources,
      payAtArrival ? 'Your reservation is confirmed. Payment is due at the meeting point. Your plans and meeting details are below.' : 'Your payment was successful. Your plans, meeting details, and everything you need for the experience are below.')}
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:22px;background:#ffd438">
      <tr><td style="padding:20px;color:#080708;font-family:Arial,sans-serif;font-size:14px;line-height:1.65;text-align:center">
        <div style="font-size:17px;font-weight:900">Keep this email handy</div>
        <div style="margin-top:5px">Save your booking reference and show it to the team if requested. If any detail looks incorrect, contact us as soon as possible.</div>
      </td></tr>
    </table>
    ${cancellationPolicy ? policyHtml(cancellationPolicy) : ''}
    ${contactHtml}`;
  // Keep the receipt and terms first, with room for the shell and footer.
  const picks = activitySection(activities, 88000 - Buffer.byteLength(content, 'utf8'));
  const footer = `
    <p style="margin:24px 0 0;text-align:center;color:#8f8288;font-family:Arial,sans-serif;font-size:13px;line-height:1.6">Krawl Through Krakow<br><span style="color:#ff168f;font-weight:800">SEE YOU IN KRAKOW</span></p>`;

  const text = [
    `YOU'RE BOOKED, ${firstName}!`,
    '',
    preheader,
    '',
    ...coreText(order, bookingIdsByItemId, productDetailsByProductId),
    '',
    ...(cancellationPolicy
      ? [
          cancellationPolicy.title.toUpperCase(),
          cancellationPolicy.summary,
          ...cancellationPolicy.items.map((item) => `${item.title}: ${item.description}`),
          '',
        ]
      : []),
    `To cancel or ask about a cancellation, call ${SUPPORT_PHONE} or email ${SUPPORT_EMAIL}.`,
    '',
    ...picks.lines,
    'Krawl Through Krakow',
  ].join('\n');

  const subjectExperience = header(firstItem?.productName ?? 'Krakow experience');
  const subjectDate = firstItem?.experienceDate ? ` - ${dateLabel(firstItem.experienceDate)}` : '';
  return {
    subject: `Booking confirmed - ${subjectExperience}${subjectDate}`,
    htmlBody: shell(preheader, content + picks.html + footer, picks.html ? 'recommendations' : 'receipt'),
    textBody: text,
    attachments: barcodes.attachments,
  };
};

export const buildInternalStorefrontEmail = (
  order: StorefrontOrder,
  bookingIdsByItemId: BookingIdByItemId = new Map(),
  productDetailsByProductId: ProductDetailsByProductId = new Map(),
) => {
  const guest = `${order.customerFirstName} ${order.customerLastName}`.trim();
  const items = order.items || [];
  const experienceDates = [...new Set(items.map((item) => dateLabel(item.experienceDate)))];
  const subjectDate = experienceDates.join(' / ') || 'To be confirmed';
  // Order attribution is also copied onto the projected bookings.
  const attribution = recordValue(order.attribution) ?? {};
  const utmTags = [
    ['utm_source', 'Source'],
    ['utm_medium', 'Medium'],
    ['utm_campaign', 'Campaign'],
    ['utm_term', 'Term'],
    ['utm_content', 'Content'],
  ].flatMap(([key, label]) => {
    const value = attribution[key];
    return typeof value === 'string' || (typeof value === 'number' && Number.isFinite(value))
      ? [[label, String(value).trim()] as const]
      : [];
  })
    .filter(([, value]) => value.length > 0);
  const discountCode = order.discountCode?.trim();
  const trackingDetails = [
    ...utmTags,
    ...(discountCode ? [['Discount Code', discountCode] as const] : []),
  ];
  const partnerArrival = order.orderSource === 'partner' && order.paymentStatus !== 'paid';
  const partnerCollected = order.orderSource === 'partner' && order.paymentMethod === 'partner_collected';
  const paymentHeading = partnerArrival ? 'Payment due at arrival' : partnerCollected ? 'Partner collected payment' : 'Payment received';
  const paymentDescription = partnerArrival ? `${guest} reserved through a partner. Collect payment at arrival.` : partnerCollected ? `${guest} paid the partner. The partner settlement remains separate.` : `${guest} completed payment.`;
  const preheader = order.orderSource === 'partner' ? paymentDescription : `${guest} completed a paid storefront checkout.`;
  const content = `
    <div style="text-align:center;color:#ffd438;font-family:Arial,sans-serif;font-size:12px;font-weight:800;letter-spacing:1.7px;text-transform:uppercase">Krawl Through Krakow</div>
    <div style="margin-top:13px;text-align:center;color:#ff168f;font-family:Arial,sans-serif;font-size:11px;font-weight:800;letter-spacing:2.2px;text-transform:uppercase">New storefront booking</div>
    <h1 style="margin:10px 0 12px;text-align:center;color:#fff8f2;font-family:Impact,'Arial Black',Arial,sans-serif;font-size:41px;font-weight:900;line-height:1.05;text-transform:uppercase">${paymentHeading}</h1>
    <p style="margin:0 auto ${trackingDetails.length ? 12 : 25}px;max-width:500px;text-align:center;color:#c9bdc2;font-family:Arial,sans-serif;font-size:16px;line-height:1.65">${escapeHtml(paymentDescription)}</p>
    ${trackingDetails.length ? `
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 25px;table-layout:fixed;background:#171315;border:1px solid #49353f">
      <tr><td style="padding:12px 16px;text-align:center;font-family:Arial,sans-serif;font-size:13px;line-height:1.7;word-break:break-word;overflow-wrap:anywhere">
        ${trackingDetails.map(([label, value]) => `<div style="margin:3px 0;color:#fff8f2"><strong style="color:#ff168f">${escapeHtml(label)}</strong>: ${escapeHtml(value)}</div>`).join('')}
      </td></tr>
    </table>` : ''}
    ${coreHtml(order, bookingIdsByItemId, productDetailsByProductId)}
    <p style="margin:24px 0 0;text-align:center;color:#8f8288;font-family:Arial,sans-serif;font-size:13px;line-height:1.6">Automatic OmniLodge notification</p>`;

  return {
    subject: header(`New Order - ${subjectDate} | ${orderGuestSubjectLabel(items)} | ${money(order.total, order.currency)}`),
    htmlBody: shell(preheader, content),
    textBody: [
      'NEW PAID STOREFRONT ORDER',
      '',
      `${guest} completed payment.`,
      ...trackingDetails.map(([label, value]) => `${label}: ${value}`),
      '',
      ...coreText(order, bookingIdsByItemId, productDetailsByProductId),
      '',
    ].join('\n'),
  };
};

export const deliverStorefrontOrderEmails = async (publicId: string): Promise<void> => {
  await sequelize.transaction(async (transaction) => {
    const order = await findLockedStorefrontOrderWithItems(publicId, transaction);
    if (!order || (order.paymentStatus !== 'paid' && !(order.orderSource === 'partner' && order.status === 'confirmed'))) return;
    const notificationPreferences = getStorefrontOrderConfirmationNotificationPreferences(order);

    const bookings = await Booking.findAll({
      where: { platform: 'omnilodge', platformOrderId: order.publicId },
      attributes: ['id', 'platformBookingId'],
      transaction,
    });
    const bookingIdsByItemId = new Map<number, number>();
    for (const item of order.items || []) {
      const booking = bookings.find(
        (candidate) => candidate.platformBookingId === `${order.publicId}-${item.id}`,
      );
      if (booking) bookingIdsByItemId.set(Number(item.id), Number(order.metadata?.bookingUpgradePrincipalId) || Number(booking.id));
    }

    const productDetailsByProductId = await loadOrderProductDetails(order.items ?? [], transaction);

    const from = fromAddress();
    if (notificationPreferences.customerConfirmation && !order.customerEmailSentAt) {
      const activities = await customerConfirmationActivities(order, transaction);
      const email = await buildCustomerStorefrontEmail(order, bookingIdsByItemId, productDetailsByProductId, 'cid', activities);
      await sendMessage({ to: order.customerEmail, from, ...email });
      await order.update({ customerEmailSentAt: new Date() }, { transaction });
    }

    const internalTo = header(getConfigValue('STOREFRONT_NOTIFICATION_EMAIL'));
    if (notificationPreferences.internalConfirmation && internalTo && !order.internalEmailSentAt) {
      const email = buildInternalStorefrontEmail(order, bookingIdsByItemId, productDetailsByProductId);
      await sendMessage({ to: internalTo, from, ...email });
      await order.update({ internalEmailSentAt: new Date() }, { transaction });
    }
  });

  logger.info(`[storefront-email] Completed paid-order email delivery for ${publicId}`);
};

export const isStorefrontOrderConfirmationEmailComplete = (order: StorefrontOrder): boolean => {
  const internalTo = header(getConfigValue('STOREFRONT_NOTIFICATION_EMAIL'));
  const notificationPreferences = getStorefrontOrderConfirmationNotificationPreferences(order);
  return Boolean(
    (!notificationPreferences.customerConfirmation || order.customerEmailSentAt)
    && (!notificationPreferences.internalConfirmation || !internalTo || order.internalEmailSentAt),
  );
};

export const deliverStorefrontBankTransferInstructionsEmail = async (
  publicId: string,
  account: StorefrontBankTransferAccount,
  options: { force?: boolean } = {},
): Promise<boolean> => {
  const sent = await sequelize.transaction(async (transaction): Promise<boolean> => {
    const order = await findLockedStorefrontOrderWithItems(publicId, transaction);
    if (!order) return false;
    if (
      order.paymentMethod !== 'bank_transfer'
      || order.paymentStatus !== 'unpaid'
      || order.status !== 'pending_payment'
    ) return false;
    if (order.bankTransferEmailSentAt && !options.force) return false;

    const bookings = await Booking.findAll({
      where: { platform: 'omnilodge', platformOrderId: order.publicId },
      attributes: ['id', 'platformBookingId'],
      transaction,
    });
    const bookingIdsByItemId = new Map<number, number>();
    for (const item of order.items || []) {
      const booking = bookings.find(
        (candidate) => candidate.platformBookingId === `${order.publicId}-${item.id}`,
      );
      if (booking) bookingIdsByItemId.set(Number(item.id), Number(order.metadata?.bookingUpgradePrincipalId) || Number(booking.id));
    }

    const productIds = Array.from(new Set((order.items || []).map((item) => Number(item.productId))));
    const products = productIds.length > 0
      ? await Product.findAll({
          where: { id: { [Op.in]: productIds } },
          attributes: ['id', 'storefrontConfig'],
          transaction,
        })
      : [];
    const productDetailsByProductId = new Map<number, StorefrontEmailProductDetails>(
      products.map((product) => [
        Number(product.id),
        normalizeProductDetails(product.storefrontConfig?.content),
      ]),
    );

    const email = buildCustomerBankTransferInstructionsEmail(
      order,
      account,
      bookingIdsByItemId,
      productDetailsByProductId,
    );
    await sendMessage({ to: order.customerEmail, from: fromAddress(), ...email });
    await order.update({ bankTransferEmailSentAt: new Date() }, { transaction });
    return true;
  });

  if (sent) {
    logger.info(`[storefront-email] Completed bank-transfer instruction delivery for ${publicId}`);
  }
  return sent;
};

export const deliverStorefrontBankTransferCancellationEmail = async (
  publicId: string,
  options: { force?: boolean } = {},
): Promise<boolean> => {
  const sent = await sequelize.transaction(async (transaction): Promise<boolean> => {
    const order = await findLockedStorefrontOrderWithItems(publicId, transaction);
    if (!order) return false;
    if (
      order.orderSource !== 'backoffice'
      || order.paymentMethod !== 'bank_transfer'
      || order.paymentStatus !== 'unpaid'
      || order.status !== 'cancelled'
    ) return false;
    if (order.bankTransferCancellationEmailSentAt && !options.force) return false;

    const bookings = await Booking.findAll({
      where: { platform: 'omnilodge', platformOrderId: order.publicId },
      attributes: ['id', 'platformBookingId'],
      transaction,
    });
    const bookingIdsByItemId = new Map<number, number>();
    for (const item of order.items || []) {
      const booking = bookings.find(
        (candidate) => candidate.platformBookingId === `${order.publicId}-${item.id}`,
      );
      if (booking) bookingIdsByItemId.set(Number(item.id), Number(order.metadata?.bookingUpgradePrincipalId) || Number(booking.id));
    }

    const productIds = Array.from(new Set((order.items || []).map((item) => Number(item.productId))));
    const products = productIds.length > 0
      ? await Product.findAll({
          where: { id: { [Op.in]: productIds } },
          attributes: ['id', 'storefrontConfig'],
          transaction,
        })
      : [];
    const productDetailsByProductId = new Map<number, StorefrontEmailProductDetails>(
      products.map((product) => [
        Number(product.id),
        normalizeProductDetails(product.storefrontConfig?.content),
      ]),
    );

    const email = buildCustomerBankTransferCancellationEmail(
      order,
      bookingIdsByItemId,
      productDetailsByProductId,
    );
    await sendMessage({ to: order.customerEmail, from: fromAddress(), ...email });
    await order.update({ bankTransferCancellationEmailSentAt: new Date() }, { transaction });
    return true;
  });

  if (sent) {
    logger.info(`[storefront-email] Completed bank-transfer cancellation delivery for ${publicId}`);
  }
  return sent;
};
