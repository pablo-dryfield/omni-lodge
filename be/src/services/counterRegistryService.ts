import { getCounterDepartureOptions } from './counterDepartureOptionsService.js';
import { counterBookingWhere, normalizeCounterDepartureTime, counterDepartureTimeZone, counterDepartureWindow } from './counterDepartureScope.js';
import { getConfigValue, refreshConfigCacheKeys, readConfigValueSnapshot } from './configService.js';
import { excludeMergedBookings } from './bookings/canonicalBookingScope.js';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { Op, Transaction, type WhereOptions } from 'sequelize';

import sequelize from '../config/database.js';
import Counter, { type CounterStatus } from '../models/Counter.js';
import CounterChannelMetric from '../models/CounterChannelMetric.js';
import { reconcileCounterInventory } from './inventoryService.js';
import {
  lockStorefrontInventoryReservationsForCounter,
  releaseReconciledStorefrontInventoryReservations,
} from './storefrontOrderResourceReservationService.js';
import CounterUser, { type CounterStaffRole } from '../models/CounterUser.js';
import Channel from '../models/Channel.js';
import PaymentMethod from '../models/PaymentMethod.js';
import Addon from '../models/Addon.js';
import Product from '../models/Product.js';
import ProductAddon from '../models/ProductAddon.js';
import ChannelProductPrice from '../models/ChannelProductPrice.js';
import User from '../models/User.js';
import UserType from '../models/UserType.js';
import AuditLog from '../models/AuditLog.js';
import type { VerifiedMcpWriteContext } from './mcp/delegation.js';
import { beginMcpBusinessMutation, recordMcpBusinessReceipt } from './mcp/businessReceipts.js';
import { resultDigest } from './mcp/canonicalJson.js';
import ShiftTypeProduct from '../models/ShiftTypeProduct.js';
import ShiftInstance from '../models/ShiftInstance.js';
import ShiftAssignment from '../models/ShiftAssignment.js';
import ShiftRole from '../models/ShiftRole.js';
import UserShiftRole from '../models/UserShiftRole.js';
import HttpError from '../errors/HttpError.js';
import { normalizeRoleSlug } from '../utils/normalizeRoleSlug.js';
import NightReport from '../models/NightReport.js';
import Booking from '../models/Booking.js';
import { DID_NOT_OPERATE_NOTE, isDidNotOperateNote } from '../constants/nightReports.js';
import { synchronizeNightReportTasks } from './nightReportTaskService.js';
import { type BookingAttendanceStatus, type BookingStatus } from '../constants/bookings.js';
import {
  normalizeCurrencyCode,
  normalizeWalkInTicketType,
} from '../constants/walkInTicketTypes.js';
import {
  buildMetricKey,
  computeSummary,
  createMetricGrid,
  type AddonConfig,
  type ChannelConfig,
  type CounterSummary,
  type MetricCell,
  type MetricKind,
  type MetricPeriod,
  type MetricTallyType,
  type WalkInTicketPriceConfig,
  toAddonConfig,
} from './counterMetricUtils.js';
import { normalizeBookingExtrasSnapshot } from '../utils/bookingExtras.js';
import { getWalkInTicketTypes } from './walkInTicketService.js';
import { validateCounterWalkInNotes } from './walkInPaymentService.js';
import { partnerCounterWalkIns } from './partners/partnerCounterBaseline.js';
import { reconcileStaffFreeAllowances, staffFreeCounterEntries } from './staffFreeEntryService.js';
import { getStaffFreeCounterMetrics } from './staffFreeCounterMetricsService.js';
import StaffFreeEntry from '../models/StaffFreeEntry.js';
import { bookingCocktailGuestCounts } from './bookingCocktailGuestCounts.js';

dayjs.extend(utc);
dayjs.extend(timezone);

const COUNTER_DATE_FORMAT = 'YYYY-MM-DD';
const DEFAULT_PRODUCT_NAME = 'Pub Crawl';
const COUNTER_SUMMARY_ATTENDANCE_NOSHOW_FROM_DATE = '2026-02-26';
const STORE_TIMEZONE = 'Europe/Warsaw';
const AFTER_CUTOFF_TIME = '21:00:00';

const DEFAULT_CHANNEL_ORDER = [
  'Fareharbor',
  'Viator',
  'GetYourGuide',
  'FreeTour',
  'Walk-In',
  'Ecwid',
  'Email',
  'Hostel Atlantis',
  'XperiencePoland',
  'TopDeck',
];
const CHECKIN_ALLOWED_BOOKING_STATUSES = new Set<BookingStatus>(['pending', 'confirmed', 'amended', 'completed']);
const SUMMARY_NOSHOW_BOOKING_STATUSES = new Set<BookingStatus>([
  'pending',
  'confirmed',
  'amended',
  'completed',
  'rebooked',
  'no_show',
]);
const SUMMARY_BOOKED_METRIC_BOOKING_STATUSES = new Set<BookingStatus>([
  'pending',
  'confirmed',
  'amended',
  'completed',
  'rebooked',
  'no_show',
]);
const DEFAULT_BOOKING_ATTENDANCE_STATUS: BookingAttendanceStatus = 'pending';


export type MetricInput = {
  channelId: number;
  kind: MetricKind;
  addonId: number | null;
  tallyType: MetricTallyType;
  period: MetricPeriod;
  qty: number;
};

export type CounterMetricProjectionSources = {
  counter: Counter;
  channels: Array<Channel & { paymentMethod?: PaymentMethod | null }>;
  addons: Addon[];
  bookings: Booking[];
  metrics: CounterChannelMetric[];
};

type CounterMetricProjectionOptions = {
  previewOnly?: boolean;
  preserveAttendance?: boolean;
  sources?: CounterMetricProjectionSources;
};

type CounterContext = {
  counter: Counter;
  channels: ChannelConfig[];
  addons: AddonConfig[];
  product: Product | null;
};

export type CounterRegistryPayload = {
  staffFreeEntries?: Awaited<ReturnType<typeof staffFreeCounterEntries>>;
  staffFreeMetrics?: Awaited<ReturnType<typeof getStaffFreeCounterMetrics>>;
  walkInTicketTypes?: Array<{ id: string; name: string; enabled: boolean }>;
  paymentMethods?: Array<{ id: number; name: string }>;
  counter: {
    id: number;
    date: string;
    departureTime: string | null;
    departureTimeZone: string | null;
    userId: number;
    status: CounterStatus;
    notes: string | null;
    productId: number | null;
    createdAt: Date;
    updatedAt: Date;
    manager: {
      id: number;
      firstName: string | null;
      lastName: string | null;
      fullName: string;
    } | null;
    product: { id: number; name: string } | null;
  };
  staff: Array<{
    userId: number;
    role: string;
    name: string;
    userTypeSlug: string | null;
    userTypeName: string | null;
  }>;
  metrics: MetricCell[];
  derivedSummary: CounterSummary;
  addons: AddonConfig[];
  channels: ChannelConfig[];
};

type FindOrCreateParams = {
  counterId?: number;
  departureTime?: string | null;
  date: string;
  userId: number;
  productId?: number | null;
  notes?: string | null;
};

type UpdateMetadataParams = {
  status?: CounterStatus | string;
  notes?: string | null;
  userId?: number;
  productId?: number | null;
};

type UserWithRole = User & { role?: UserType | null };

function getUserRole(user: UserWithRole | null | undefined) {
  if (!user) {
    return null;
  }
  return user.role ?? null;
}

function buildFullName(firstName?: string | null, lastName?: string | null): string {
  return [firstName ?? '', lastName ?? ''].join(' ').trim();
}

function normalizeChannelSlug(name: string | null | undefined): string {
  return (name ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function buildChannelConfigs(
  channels: Array<Channel & { paymentMethod?: PaymentMethod | null }>,
  priceByChannel: Map<number, number | null>,
  walkInTicketPricesByChannel: Map<number, WalkInTicketPriceConfig[]>,
): ChannelConfig[] {
  const orderMap = new Map<string, number>();
  DEFAULT_CHANNEL_ORDER.forEach((name, index) => orderMap.set(name.toLowerCase(), index));

  return channels
    .map((channel) => {
      const lowerName = channel.name.toLowerCase();
      const explicitOrder = orderMap.get(lowerName);
      const paymentMethodName = channel.paymentMethod?.name ?? null;
      const isCashPaymentMethod = (paymentMethodName ?? '').toLowerCase() === 'cash';
      const cashPrice = priceByChannel.get(channel.id) ?? null;

      return {
        id: channel.id,
        name: channel.name,
        sortOrder: explicitOrder ?? DEFAULT_CHANNEL_ORDER.length + channel.name.charCodeAt(0),
        paymentMethodId: channel.paymentMethodId ?? null,
        paymentMethodName,
        cashPrice: isCashPaymentMethod ? (cashPrice ?? null) : null,
        cashPaymentEligible: isCashPaymentMethod,
        walkInTicketPrices: walkInTicketPricesByChannel.get(channel.id) ?? [],
      };
    })
    .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
}

function deriveBookingPartySize(booking: Booking): number {
  const fromTotal = Number(booking.partySizeTotal);
  if (Number.isFinite(fromTotal) && fromTotal > 0) {
    return Math.max(0, Math.round(fromTotal));
  }
  const fromBreakdown = Number(booking.partySizeAdults ?? 0) + Number(booking.partySizeChildren ?? 0);
  if (Number.isFinite(fromBreakdown) && fromBreakdown > 0) {
    return Math.max(0, Math.round(fromBreakdown));
  }
  return 0;
}

type BookingExtras = { tshirts: number; cocktails: number; photos: number };

function getNormalPeopleFromTotal(totalPeople: number, cocktails: number): number {
  return Math.max(
    0,
    Math.round(Number(totalPeople) || 0) - Math.max(0, Math.round(Number(cocktails) || 0)),
  );
}

function isAfterCutoffBySourceReceivedAt(
  experienceDate: string,
  sourceReceivedAt: Date | null,
): boolean {
  if (!sourceReceivedAt) {
    return false;
  }
  const sourceMoment = dayjs(sourceReceivedAt).tz(STORE_TIMEZONE);
  if (!sourceMoment.isValid()) {
    return false;
  }
  if (sourceMoment.format(COUNTER_DATE_FORMAT) !== experienceDate) {
    return false;
  }
  const cutoffMoment = dayjs.tz(
    `${experienceDate} ${AFTER_CUTOFF_TIME}`,
    'YYYY-MM-DD HH:mm:ss',
    STORE_TIMEZONE,
  );
  if (!cutoffMoment.isValid()) {
    return false;
  }
  return sourceMoment.isAfter(cutoffMoment);
}

function resolveAddonIdFromConfig(
  addons: AddonConfig[],
  extraKey: keyof BookingExtras,
): number | null {
  const match = addons.find((addon) => {
    const key = addon.key.toLowerCase();
    const name = addon.name.toLowerCase();
    if (extraKey === 'cocktails') {
      return key.includes('cocktail') || name.includes('cocktail');
    }
    if (extraKey === 'tshirts') {
      return key.includes('shirt') || key.includes('tshirt') || name.includes('shirt');
    }
    if (extraKey === 'photos') {
      return key.includes('photo') || key.includes('picture') || name.includes('photo') || name.includes('picture');
    }
    return false;
  });
  return match?.addonId ?? null;
}

function resolveCheckInAllowanceForBooking(booking: Booking): number {
  if (!CHECKIN_ALLOWED_BOOKING_STATUSES.has(booking.status)) {
    return 0;
  }
  return deriveBookingPartySize(booking);
}

function normalizeAttendedExtrasSnapshot(snapshot: unknown): { tshirts: number; cocktails: number; photos: number } {
  if (!snapshot || typeof snapshot !== 'object') {
    return { tshirts: 0, cocktails: 0, photos: 0 };
  }
  return {
    tshirts: Math.max(0, Math.round(Number((snapshot as Record<string, unknown>).tshirts) || 0)),
    cocktails: Math.max(0, Math.round(Number((snapshot as Record<string, unknown>).cocktails) || 0)),
    photos: Math.max(0, Math.round(Number((snapshot as Record<string, unknown>).photos) || 0)),
  };
}

function getUnservedAddonActionQty(booking: Booking, extraKey: keyof BookingExtras): number {
  const actions = Array.isArray(booking.addonRefundActions) ? booking.addonRefundActions : [];
  return actions.reduce((total, entry) => {
    if (!entry || typeof entry !== 'object') {
      return total;
    }
    const record = entry as Record<string, unknown>;
    const addonKey = String(record.addonKey ?? '').trim();
    const status = String(record.status ?? '').trim().toLowerCase();
    if (addonKey !== extraKey || (status !== 'pending' && status !== 'declined')) {
      return total;
    }
    return total + Math.max(0, Math.round(Number(record.quantity ?? 0) || 0));
  }, 0);
}

function resolveExtrasForPeopleMetricSplit(booking: Booking, purchasedExtras: BookingExtras): BookingExtras {
  const nextExtras: BookingExtras = { ...purchasedExtras };
  (Object.keys(nextExtras) as Array<keyof BookingExtras>).forEach((extraKey) => {
    const unservedQty = getUnservedAddonActionQty(booking, extraKey);
    if (unservedQty <= 0) {
      return;
    }
    nextExtras[extraKey] = Math.max(0, Math.round(Number(nextExtras[extraKey]) || 0) - unservedQty);
  });
  return nextExtras;
}

function resolveAttendedExtrasForMetricSplit(booking: Booking, purchasedExtras: BookingExtras): BookingExtras {
  const attendedExtras = normalizeAttendedExtrasSnapshot(booking.attendedAddonsSnapshot ?? undefined);
  const attendedTotal = Math.max(0, Math.round(Number(booking.attendedTotal ?? 0) || 0));
  const attendanceStatus = String(booking.attendanceStatus ?? DEFAULT_BOOKING_ATTENDANCE_STATUS)
    .trim()
    .toLowerCase();

  if (
    attendedExtras.cocktails <= 0 &&
    purchasedExtras.cocktails > 0 &&
    attendedTotal > 0 &&
    attendanceStatus === 'checked_in_full' &&
    getUnservedAddonActionQty(booking, 'cocktails') <= 0
  ) {
    attendedExtras.cocktails = Math.min(purchasedExtras.cocktails, attendedTotal);
  }

  return attendedExtras;
}

function buildBookingCustomerGroupKey(booking: Booking): string {
  const email = String(booking.guestEmail ?? '').trim().toLowerCase();
  if (email) {
    return `email:${email}`;
  }
  const name = [booking.guestFirstName, booking.guestLastName]
    .map((value) => String(value ?? '').trim().toLowerCase())
    .filter(Boolean)
    .join(' ');
  if (name) {
    return `name:${name}`;
  }
  return `booking:${booking.id}`;
}

type BookingMetricSnapshot = {
  booking: Booking;
  channelId: number;
  bookedPeriod: Extract<MetricPeriod, 'before_cutoff' | 'after_cutoff'>;
  partySize: number;
  bookedExtras: BookingExtras;
  extras: BookingExtras;
  attendedTotal: number;
  attendedExtras: BookingExtras;
  customerGroupKey: string;
};

function buildBookingMetricSnapshots(
  bookings: Booking[],
  date: string,
  resolveChannelId: (booking: Booking) => number | undefined,
): BookingMetricSnapshot[] {
  const snapshots = bookings.flatMap((booking): BookingMetricSnapshot[] => {
    const channelId = resolveChannelId(booking);
    if (!channelId) return [];
    const purchasedExtras = normalizeBookingExtrasSnapshot(booking.addonsSnapshot ?? undefined);
    const extras = resolveExtrasForPeopleMetricSplit(booking, purchasedExtras);
    return [{
      booking, channelId,
      bookedPeriod: isAfterCutoffBySourceReceivedAt(date, booking.sourceReceivedAt) ? 'after_cutoff' : 'before_cutoff',
      partySize: deriveBookingPartySize(booking), bookedExtras: purchasedExtras, extras,
      attendedTotal: Math.max(0, Math.round(Number(booking.attendedTotal ?? 0) || 0)),
      attendedExtras: resolveAttendedExtrasForMetricSplit(booking, extras),
      customerGroupKey: buildBookingCustomerGroupKey(booking),
    }];
  });
  const cocktailGuests = bookingCocktailGuestCounts(snapshots.map(snapshot => ({
    id: Number(snapshot.booking.id), groupKey: `${snapshot.channelId}|${snapshot.customerGroupKey}`,
    partySize: snapshot.partySize, attendedTotal: snapshot.attendedTotal,
    bookedCocktails: snapshot.bookedExtras.cocktails, attendedCocktails: snapshot.attendedExtras.cocktails,
  })));
  return snapshots.map(snapshot => {
    const counts = cocktailGuests.get(Number(snapshot.booking.id))!;
    return {
      ...snapshot,
      bookedExtras: { ...snapshot.bookedExtras, cocktails: counts.booked },
      extras: { ...snapshot.extras, cocktails: Math.min(snapshot.extras.cocktails, counts.booked) },
      attendedExtras: { ...snapshot.attendedExtras, cocktails: counts.attended },
    };
  });
}

type NormalGroupAccumulator = {
  baseBookedPartyByPeriod: Record<Extract<MetricPeriod, 'before_cutoff' | 'after_cutoff'>, number>;
  baseBookedCocktailsByPeriod: Record<Extract<MetricPeriod, 'before_cutoff' | 'after_cutoff'>, number>;
  totalBookedCocktails: number;
  baseAttendedTotal: number;
  baseAttendedCocktails: number;
  totalAttendedCocktails: number;
};

function createNormalGroupAccumulator(): NormalGroupAccumulator {
  return {
    baseBookedPartyByPeriod: { before_cutoff: 0, after_cutoff: 0 },
    baseBookedCocktailsByPeriod: { before_cutoff: 0, after_cutoff: 0 },
    totalBookedCocktails: 0,
    baseAttendedTotal: 0,
    baseAttendedCocktails: 0,
    totalAttendedCocktails: 0,
  };
}

function distributeNormalByPeriod(group: NormalGroupAccumulator): Record<Extract<MetricPeriod, 'before_cutoff' | 'after_cutoff'>, number> {
  const periods: Array<Extract<MetricPeriod, 'before_cutoff' | 'after_cutoff'>> = ['before_cutoff', 'after_cutoff'];
  const normalByPeriod = {
    before_cutoff: getNormalPeopleFromTotal(
      group.baseBookedPartyByPeriod.before_cutoff,
      group.baseBookedCocktailsByPeriod.before_cutoff,
    ),
    after_cutoff: getNormalPeopleFromTotal(
      group.baseBookedPartyByPeriod.after_cutoff,
      group.baseBookedCocktailsByPeriod.after_cutoff,
    ),
  };
  let upgradeCocktailsToSubtract = Math.max(
    0,
    Math.round(Number(group.totalBookedCocktails) || 0) -
      Math.max(0, Math.round(Number(group.baseBookedCocktailsByPeriod.before_cutoff + group.baseBookedCocktailsByPeriod.after_cutoff) || 0)),
  );

  periods.forEach((period) => {
    if (upgradeCocktailsToSubtract <= 0) {
      return;
    }
    const consumed = Math.min(normalByPeriod[period], upgradeCocktailsToSubtract);
    normalByPeriod[period] -= consumed;
    upgradeCocktailsToSubtract -= consumed;
  });

  return normalByPeriod;
}

function resolveBookingAttendanceStatusForFinalization(booking: Booking): BookingAttendanceStatus {
  const allowance = resolveCheckInAllowanceForBooking(booking);
  if (allowance <= 0) {
    return DEFAULT_BOOKING_ATTENDANCE_STATUS;
  }
  const rawAttendedTotal = Number(booking.attendedTotal ?? 0);
  const normalizedAttendedTotal = Number.isFinite(rawAttendedTotal)
    ? Math.max(0, Math.round(rawAttendedTotal))
    : 0;
  const attendedTotal = Math.min(normalizedAttendedTotal, allowance);
  if (attendedTotal >= allowance) {
    return 'checked_in_full';
  }
  if (attendedTotal > 0) {
    return 'checked_in_partial';
  }
  const attendedExtras = normalizeAttendedExtrasSnapshot(booking.attendedAddonsSnapshot ?? undefined);
  if (attendedExtras.tshirts > 0 || attendedExtras.cocktails > 0 || attendedExtras.photos > 0) {
    return 'checked_in_partial';
  }
  return 'no_show';
}

function resolveBookingNoShowPeopleByAttendance(booking: Booking): number {
  const allowance = deriveBookingPartySize(booking);
  if (allowance <= 0) {
    return 0;
  }
  const purchasedExtras = resolveExtrasForPeopleMetricSplit(
    booking,
    normalizeBookingExtrasSnapshot(booking.addonsSnapshot ?? undefined),
  );
  const bookedNormal = getNormalPeopleFromTotal(allowance, purchasedExtras.cocktails);
  const status = booking.status as BookingStatus;
  if (status === 'no_show') {
    return bookedNormal;
  }
  if (!CHECKIN_ALLOWED_BOOKING_STATUSES.has(status)) {
    return 0;
  }
  const attendanceStatus = String(booking.attendanceStatus ?? DEFAULT_BOOKING_ATTENDANCE_STATUS)
    .trim()
    .toLowerCase();
  if (attendanceStatus === 'checked_in_full') {
    return 0;
  }
  if (attendanceStatus === 'no_show') {
    return bookedNormal;
  }
  const attended = Math.max(0, Math.round(Number(booking.attendedTotal ?? 0) || 0));
  const attendedExtras = normalizeAttendedExtrasSnapshot(booking.attendedAddonsSnapshot ?? undefined);
  const attendedNormal = getNormalPeopleFromTotal(attended, attendedExtras.cocktails);
  return Math.max(bookedNormal - attendedNormal, 0);
}

export default class CounterRegistryService {
  static resolveStaffRoleForUser(
    userId: number,
    userShiftRoles: Map<number, Set<number>>,
    roles: { guideRoleId: number | null; managerRoleId: number | null },
    fallbackSlug?: string | null,
  ): CounterStaffRole | null {
    const roleIds = userShiftRoles.get(userId);
    if (roleIds) {
      if (roles.managerRoleId != null && roleIds.has(roles.managerRoleId)) {
        return 'assistant_manager';
      }
      if (roles.guideRoleId != null && roleIds.has(roles.guideRoleId)) {
        return 'guide';
      }
    }
    if (fallbackSlug) {
      return this.resolveStaffRole(fallbackSlug);
    }
    return null;
  }

  static async syncScheduleAssignmentsForCounter(
    params: {
      date: string;
      productId: number | null;
      addedUserIds: number[];
      removedUserIds: number[];
      userShiftRoles: Map<number, Set<number>>;
      roles: { guideRoleId: number | null; managerRoleId: number | null };
    },
    transaction: Transaction,
  ): Promise<void> {
    const { date, productId, addedUserIds, removedUserIds, userShiftRoles, roles } = params;
    if (!date || !productId) {
      return;
    }
    if (addedUserIds.length === 0 && removedUserIds.length === 0) {
      return;
    }

    const shiftTypeLinks = await ShiftTypeProduct.findAll({
      where: { productId },
      transaction,
    });
    const shiftTypeIds = shiftTypeLinks.map((link) => link.shiftTypeId);
    if (shiftTypeIds.length === 0) {
      return;
    }

    const instances = await ShiftInstance.findAll({
      where: { date, shiftTypeId: { [Op.in]: shiftTypeIds } },
      transaction,
    });
    if (instances.length === 0) {
      return;
    }
    const instanceIds = instances.map((instance) => instance.id);

    const relevantUserIds = Array.from(new Set([...addedUserIds, ...removedUserIds]));
    const existingAssignments = await ShiftAssignment.findAll({
      where: {
        shiftInstanceId: { [Op.in]: instanceIds },
        userId: { [Op.in]: relevantUserIds },
      },
      transaction,
    });

    const assignmentsByInstanceUser = new Map<string, ShiftAssignment>();
    existingAssignments.forEach((assignment) => {
      assignmentsByInstanceUser.set(`${assignment.shiftInstanceId}:${assignment.userId}`, assignment);
    });

    if (removedUserIds.length > 0) {
      const removedSet = new Set(removedUserIds);
      const removals = existingAssignments.filter((assignment) => removedSet.has(assignment.userId));
      for (const assignment of removals) {
        await assignment.destroy({ transaction });
      }
    }

    if (addedUserIds.length > 0) {
      const addedSet = new Set(addedUserIds);
      for (const instance of instances) {
        for (const userId of addedSet) {
          const key = `${instance.id}:${userId}`;
          if (assignmentsByInstanceUser.has(key)) {
            continue;
          }
          const roleIds = userShiftRoles.get(userId);
          let shiftRoleId: number | null = null;
          let roleInShift = 'Guide';
          if (roles.managerRoleId != null && roleIds?.has(roles.managerRoleId)) {
            shiftRoleId = roles.managerRoleId;
            roleInShift = 'Manager';
          } else if (roles.guideRoleId != null && roleIds?.has(roles.guideRoleId)) {
            shiftRoleId = roles.guideRoleId;
            roleInShift = 'Guide';
          } else {
            roleInShift = 'Staff';
          }

          await ShiftAssignment.create(
            {
              shiftInstanceId: instance.id,
              userId,
              shiftRoleId,
              roleInShift,
            },
            { transaction },
          );
        }
      }
    }
  }

  static async findOrCreateCounter(
    params: FindOrCreateParams,
    actorUserId: number,
  ): Promise<CounterRegistryPayload> {
    if (params.counterId != null) {
      const normalizedDate = this.normalizeDate(params.date);
      if (!await this.loadUser(params.userId)) throw new HttpError(400, 'Manager not found');
      const resolvedProductId = await this.resolveProductId(params.productId);
      const existing = await this.loadCounterById(params.counterId);
      if (!existing || existing.date !== normalizedDate) throw new HttpError(409, 'The counter date changed. Reopen this counter.');
      if (params.departureTime !== undefined && normalizeCounterDepartureTime(params.departureTime) !== (existing.departureTime ?? null)) {
        throw new HttpError(409, 'A saved counter keeps its departure. Create a counter for another departure.');
      }
      return this.updateCounterMetadata(existing.id, { userId: params.userId, productId: resolvedProductId, notes: params.notes }, actorUserId);
    }
    const { normalizedDate, resolvedProductId, departureTime, departureTimeZone } = await this.resolveCounterCreationSource(params);
    const where: WhereOptions<Counter> = { date: normalizedDate, productId: resolvedProductId ?? null, departureTime };
    let counter: Counter;
    try {
      [counter] = await Counter.findOrCreate({ where, defaults: {
        userId: params.userId, productId: resolvedProductId, departureTime, departureTimeZone,
        notes: params.notes ?? null, status: 'draft', createdBy: actorUserId, updatedBy: actorUserId,
      } });
    } catch (error) {
      const code = (error as { original?: { code?: string } }).original?.code;
      if (code === '23P01' || code === '23505') throw new HttpError(409, 'A counter already covers this departure. Refresh and open the existing counter.');
      throw error;
    }
    if (counter.userId !== params.userId) throw new HttpError(409, 'A counter already exists for this departure. Open it to change its manager.');

    const refreshed = await this.loadCounterById(counter.id);
    if (!refreshed) {
      throw new HttpError(404, 'Counter not found after creation');
    }

    const context = await this.buildContext(refreshed);
    return this.buildPayload(context);
  }

  /** Shared native setup rules. Reviewed calls keep the source in one transaction. */
  static async resolveCounterCreationSource(params: FindOrCreateParams, transaction?: Transaction, lockSources = false) {
    const normalizedDate = this.normalizeDate(params.date);
    const manager = await this.loadUser(params.userId, transaction, lockSources);
    if (!manager) throw new HttpError(400, 'Manager not found');
    const resolvedProductId = await this.resolveProductId(params.productId, transaction, lockSources);
    const product = resolvedProductId == null ? null : await Product.findByPk(resolvedProductId, { ...(transaction ? { transaction } : {}), ...(lockSources && transaction ? { lock: transaction.LOCK.SHARE } : {}) });
    let fallbackTimeZone = '', timeZoneSource: unknown = null;
    if (transaction) {
      if (!(typeof product?.storefrontConfig?.timeZone === 'string' && product.storefrontConfig.timeZone.trim())) {
        const snapshot = await readConfigValueSnapshot('COUNTER_DEFAULT_TIMEZONE', transaction, lockSources);
        if (!snapshot.source.stored) throw new HttpError(409, 'Save the default counter timezone in Control Panel before reviewing counter creation.');
        fallbackTimeZone = String(snapshot.value); timeZoneSource = snapshot.source;
      }
    } else {
      await refreshConfigCacheKeys(['COUNTER_DEFAULT_TIMEZONE']);
      fallbackTimeZone = String(getConfigValue('COUNTER_DEFAULT_TIMEZONE') || 'Europe/Warsaw');
    }
    const options = resolvedProductId == null ? null : await getCounterDepartureOptions(normalizedDate, resolvedProductId, transaction ? { transaction, fallbackTimeZone, lockSources } : undefined);
    const times = options?.times ?? [];
    let departureTime = normalizeCounterDepartureTime(params.departureTime);
    const legacy = await Counter.findOne({ where: { date: normalizedDate, productId: resolvedProductId ?? null, departureTime: null }, ...(transaction ? { transaction } : {}), ...(lockSources && transaction ? { lock: transaction.LOCK.SHARE } : {}) });
    if (!departureTime && legacy) {
      if (legacy.userId !== params.userId) throw new HttpError(409, 'A daily counter already exists. Open that counter to change its manager.');
    } else {
      if (!departureTime && times.length === 1) departureTime = times[0];
      if (!departureTime) throw new HttpError(400, 'Select a configured departure time.');
      if (departureTime && times.length && !times.includes(departureTime)) throw new HttpError(400, 'Select a configured departure or a time with active bookings for this date and product.');
      if (departureTime && legacy) throw new HttpError(409, 'An existing daily counter covers all departures for this product and date. It cannot overlap departure counters.');
    }
    if (departureTime && resolvedProductId == null) throw new HttpError(400, 'Select a product for this departure.');
    const departureTimeZone = departureTime ? options?.timeZone ?? counterDepartureTimeZone(product?.storefrontConfig, fallbackTimeZone) : null;
    counterDepartureWindow({ date: normalizedDate, departureTime, departureTimeZone });
    return { normalizedDate, manager, resolvedProductId, product, options, timeZoneSource, departureTime, departureTimeZone };
  }

  static async counterCreationReview(params: FindOrCreateParams, transaction: Transaction, lockSources = false) {
    if (!Number.isSafeInteger(params.userId) || params.userId < 1 || !Number.isSafeInteger(params.productId) || Number(params.productId) < 1 || !params.departureTime || params.counterId != null
      || (params.notes != null && (typeof params.notes !== 'string' || params.notes.length > 2000))) throw new HttpError(400, 'Choose an exact product, date, departure and manager.');
    const source = await this.resolveCounterCreationSource(params, transaction, lockSources);
    if (source.manager.status !== true || source.manager.approved !== true) throw new HttpError(409, 'Choose an active approved manager account.');
    const role = source.manager.userTypeId ? await UserType.findByPk(source.manager.userTypeId, { transaction, ...(lockSources ? { lock: transaction.LOCK.SHARE } : {}) }) : null;
    if (!role?.status) throw new HttpError(409, 'The selected manager role is inactive.');
    const where = { date: source.normalizedDate, productId: source.resolvedProductId, departureTime: source.departureTime };
    const existing = await Counter.findOne({ where, transaction, ...(lockSources ? { lock: transaction.LOCK.SHARE } : {}) });
    if (existing && existing.userId !== params.userId) throw new HttpError(409, 'A counter already exists for this departure. Open it to change its manager.');
    const counter = existing ? { id: Number(existing.id), date: existing.date, userId: existing.userId, productId: existing.productId, departureTime: existing.departureTime, departureTimeZone: existing.departureTimeZone, status: existing.status, notes: existing.notes, updatedAt: existing.updatedAt?.toISOString() ?? null } : null;
    const manager = { id: Number(source.manager.id), name: `${source.manager.firstName ?? ''} ${source.manager.lastName ?? ''}`.trim() };
    const product = { id: Number(source.product!.id), name: source.product!.name };
    const target = { date: source.normalizedDate, userId: params.userId, productId: source.resolvedProductId!, departureTime: source.departureTime!, departureTimeZone: existing ? existing.departureTimeZone! : source.departureTimeZone!, notes: existing ? existing.notes : params.notes ?? null, manager, product };
    const sourceHash = resultDigest({ target, counter, options: source.options, timezone: source.timeZoneSource, user: { status: source.manager.status, approved: source.manager.approved, userTypeId: source.manager.userTypeId }, role: { id: role.id, slug: role.slug, status: role.status }, product: { status: source.product!.status, config: source.product!.storefrontConfig } });
    return { sourceHash, mode: existing ? 'load' as const : 'create' as const, before: counter, target, departures: source.options };
  }

  static async readCounterCreationReview(params: FindOrCreateParams) {
    return sequelize.transaction(async transaction => {
      await sequelize.query('SET TRANSACTION READ ONLY', { transaction });
      return this.counterCreationReview(params, transaction);
    });
  }

  static async createReviewedCounter(params: FindOrCreateParams, actorUserId: number, review: { context: VerifiedMcpWriteContext; sourceHash: string; reason: string }) {
    if (review.context.userId !== actorUserId || !/^[a-f0-9]{64}$/.test(review.sourceHash) || typeof review.reason !== 'string' || review.reason.trim().length < 5 || review.reason.length > 500) throw new HttpError(400, 'Use the exact reviewed counter setup.');
    return sequelize.transaction({ isolationLevel: Transaction.ISOLATION_LEVELS.SERIALIZABLE }, async transaction => {
      await beginMcpBusinessMutation(review.context, transaction);
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:key))', { replacements: { key: `mcp-counter-setup:${params.date}:${params.productId}` }, transaction });
      let plan: Awaited<ReturnType<typeof CounterRegistryService.counterCreationReview>>;
      try { plan = await this.counterCreationReview(params, transaction, true); }
      catch (error) {
        if (error instanceof HttpError && [400, 404].includes(error.status)) throw new HttpError(409, 'The reviewed counter setup is no longer available. Prepare it again.');
        throw error;
      }
      if (plan.sourceHash !== review.sourceHash) throw new HttpError(409, 'The manager, product, departure or counter changed. Prepare counter setup again.');
      const [counter, created] = await Counter.findOrCreate({ where: { date: plan.target.date, productId: plan.target.productId, departureTime: plan.target.departureTime }, defaults: { userId: plan.target.userId, departureTimeZone: plan.target.departureTimeZone, notes: plan.target.notes, status: 'draft', createdBy: actorUserId, updatedBy: actorUserId }, transaction });
      if (created !== (plan.mode === 'create') || counter.userId !== plan.target.userId) throw new HttpError(409, 'This departure counter changed while opening it. Prepare setup again.');
      const result = { created, counter: { id: Number(counter.id), date: counter.date, userId: counter.userId, productId: counter.productId, departureTime: counter.departureTime, departureTimeZone: counter.departureTimeZone, status: counter.status, notes: counter.notes }, manager: plan.target.manager, product: plan.target.product };
      await AuditLog.create({ actorId: actorUserId, action: created ? 'counter.mcp.created' : 'counter.mcp.opened', entity: 'counter', entityId: String(counter.id), metaJson: { reason: review.reason, before: plan.before, after: result.counter, mcpOperationId: review.context.operationId } }, { transaction });
      await recordMcpBusinessReceipt(review.context, { status: 200, data: result }, transaction);
      return result;
    });
  }

  static async getCounterByDate(date: string, productId?: number | null, departureTime?: string | null): Promise<CounterRegistryPayload> {
    const normalized = this.normalizeDate(date);
    const where: WhereOptions<Counter> = { date: normalized };
    if (productId !== undefined) {
      where.productId = productId ?? null;
    }
    if (departureTime !== undefined) where.departureTime = normalizeCounterDepartureTime(departureTime);
    const candidates = await Counter.findAll({ where, attributes: ['id'], limit: 2 });
    if (candidates.length > 1) throw new HttpError(409, 'Select a specific counter or departure time.');
    const counter = await this.loadCounter(where);
    if (!counter) {
      throw new HttpError(404, 'Counter not found');
    }
    const context = await this.buildContext(counter);
    return this.buildPayload(context);
  }

  static async getCounterById(counterId: number): Promise<CounterRegistryPayload> {
    const counter = await this.loadCounterById(counterId);
    if (!counter) {
      throw new HttpError(404, 'Counter not found');
    }
    const context = await this.buildContext(counter);
    return this.buildPayload(context);
  }

  /** Reporting/MCP reads must not submit a did-not-operate report or waive tasks. */
  static async readCounterSnapshot(counterId: number): Promise<CounterRegistryPayload> {
    const counter = await this.loadCounterById(counterId);
    if (!counter) throw new HttpError(404, 'Counter not found');
    const context = await this.buildContext(counter);
    return this.buildPayload(context, { allowAutomaticNightReport: false });
  }

  static async updateCounterMetadata(
    counterId: number,
    updates: UpdateMetadataParams,
    actorUserId: number,
  ): Promise<CounterRegistryPayload> {
    const counter = await this.loadCounterById(counterId);
    if (!counter) {
      throw new HttpError(404, 'Counter not found');
    }

    const delta: Partial<Counter> & { [key: string]: unknown } = {};

    if (updates.status !== undefined) {
      const allowedStatuses: CounterStatus[] = ['draft', 'platforms', 'reservations', 'final'];
      const nextStatus = updates.status as string;
      if (!allowedStatuses.includes(nextStatus as CounterStatus)) {
        throw new HttpError(400, 'Invalid status value');
      }
      let normalizedStatus = nextStatus as CounterStatus;
      if (normalizedStatus === 'final') {
        const staffCount = await CounterUser.count({ where: { counterId } });
        if (staffCount === 0) {
          throw new HttpError(400, 'Cannot finalize counter without staff assigned');
        }
      }
      if (counter.status === 'final' && normalizedStatus !== 'final') {
        normalizedStatus = counter.status;
      }
      if (counter.status !== normalizedStatus) {
        delta.status = normalizedStatus;
      }
    }

    if (updates.notes !== undefined) {
      delta.notes = await validateCounterWalkInNotes(updates.notes ?? null);
    }

    if (updates.userId !== undefined) {
      if (await StaffFreeEntry.count({ where: { counterId, userId: updates.userId, cancelledAt: null } })) {
        throw new HttpError(409, 'Cancel this person\'s off-duty staff entry before assigning them as the counter manager.');
      }
      if (!Number.isInteger(updates.userId) || (updates.userId ?? 0) <= 0) {
        throw new HttpError(400, 'Invalid manager id');
      }
      const manager = await this.loadUser(updates.userId);
      if (!manager) {
        throw new HttpError(400, 'Manager not found');
      }
      const role = getUserRole(manager);
      const slug = normalizeRoleSlug(role?.slug) ?? '';
      if (!['admin', 'owner', 'manager', 'assistant-manager'].includes(slug)) {
        throw new HttpError(400, 'Counter manager must be an administrator, owner, manager or assistant manager');
      }
      if (counter.userId !== updates.userId) {
        delta.userId = updates.userId;
      }
    }

    if (updates.productId !== undefined) {
      if (counter.departureTime && counter.productId !== updates.productId) throw new HttpError(409, 'A departure counter keeps its product. Create another counter for a different product.');
      if (counter.productId !== updates.productId && await StaffFreeEntry.count({ where: { counterId } })) {
        throw new HttpError(409, 'This counter has staff free-entry history. Preserve its product and create another counter for a different product.');
      }
      const resolvedProductId =
        updates.productId == null ? null : await this.resolveProductId(Number(updates.productId));
      if (counter.productId !== resolvedProductId) {
        delta.productId = resolvedProductId;
      }
    }

    if (Object.keys(delta).length === 0) {
      const context = await this.buildContext(counter);
      return this.buildPayload(context);
    }

    await sequelize.transaction(async (transaction) => {
      const lockedCounter = await Counter.findByPk(counterId, {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!lockedCounter) {
        throw new HttpError(404, 'Counter not found');
      }
      // Re-evaluate the one-way final transition against the locked row. Two
      // simultaneous finalize requests may both have loaded the same draft
      // before entering this transaction, but only the lock winner performs
      // attendance/inventory reconciliation.
      if (lockedCounter.status === 'final' && delta.status !== undefined) {
        delete delta.status;
      }
      const shouldFinalizeBookingAttendance = delta.status === 'final'
        && lockedCounter.status !== 'final';
      lockedCounter.set(delta);
      const reservationSettlement = shouldFinalizeBookingAttendance
        ? await lockStorefrontInventoryReservationsForCounter(lockedCounter, transaction)
        : { reservationIds: [] };
      if (Object.keys(delta).length > 0) {
        lockedCounter.updatedBy = actorUserId;
        await lockedCounter.save({ transaction });
      }

      if (shouldFinalizeBookingAttendance) {
        await this.finalizeBookingAttendanceForCounter(lockedCounter, actorUserId, transaction);
        await reconcileCounterInventory(lockedCounter, actorUserId, transaction);
        await releaseReconciledStorefrontInventoryReservations(
          reservationSettlement,
          transaction,
        );
      }
    });

    const refreshed = await this.loadCounterById(counterId);
    if (!refreshed) {
      throw new HttpError(404, 'Counter not found after update');
    }

    await reconcileStaffFreeAllowances(counterId, actorUserId);

    const context = await this.buildContext(refreshed);
    return this.buildPayload(context);
  }

  static async finalizeBookingAttendanceForCounter(
    counter: Counter,
    actorUserId: number,
    transaction: Transaction,
  ): Promise<void> {
    const where = counterBookingWhere(counter);
    const bookings = await Booking.findAll({ where: excludeMergedBookings(where), transaction });
    for (const booking of bookings) {
      const nextAttendanceStatus = resolveBookingAttendanceStatusForFinalization(booking);
      let shouldSave = false;
      if (booking.attendanceStatus !== nextAttendanceStatus) {
        booking.attendanceStatus = nextAttendanceStatus;
        shouldSave = true;
      }
      if (nextAttendanceStatus === 'no_show' || nextAttendanceStatus === DEFAULT_BOOKING_ATTENDANCE_STATUS) {
        if (booking.checkedInAt !== null) {
          booking.checkedInAt = null;
          shouldSave = true;
        }
        if (booking.checkedInBy !== null) {
          booking.checkedInBy = null;
          shouldSave = true;
        }
      }
      if (shouldSave) {
        booking.updatedBy = actorUserId;
        await booking.save({ transaction });
      }
    }
  }

  static async updateCounterStaff(
    counterId: number,
    userIds: number[],
    actorUserId: number,
  ): Promise<CounterRegistryPayload> {
    const counter = await this.loadCounterById(counterId);
    if (!counter) {
      throw new HttpError(404, 'Counter not found');
    }

    const uniqueUserIds = Array.from(new Set(userIds));
    if (uniqueUserIds.length && await StaffFreeEntry.count({ where: { counterId, userId: { [Op.in]: uniqueUserIds }, cancelledAt: null } })) {
      throw new HttpError(409, 'Cancel off-duty staff free entries before assigning those people to work on this counter.');
    }
    const users = (await User.findAll({
      where: { id: { [Op.in]: uniqueUserIds } },
      include: [{ model: UserType, as: 'role' }],
    })) as UserWithRole[];

    if (users.length !== uniqueUserIds.length) {
      throw new HttpError(400, 'One or more users not found');
    }

    const shiftRoles = await ShiftRole.findAll({
      where: {
        [Op.or]: [
          { slug: { [Op.in]: ['guide', 'manager'] } },
          { name: { [Op.in]: ['Guide', 'Manager'] } },
        ],
      },
    });
    const guideRole = shiftRoles.find((role) => role.slug === 'guide' || role.name === 'Guide') ?? null;
    const managerRole = shiftRoles.find((role) => role.slug === 'manager' || role.name === 'Manager') ?? null;
    const roleIds = [guideRole?.id, managerRole?.id].filter((id): id is number => typeof id === 'number');
    const userShiftRoles = new Map<number, Set<number>>();
    if (roleIds.length > 0 && uniqueUserIds.length > 0) {
      const shiftRoleLinks = await UserShiftRole.findAll({
        where: { userId: { [Op.in]: uniqueUserIds }, shiftRoleId: { [Op.in]: roleIds } },
      });
      shiftRoleLinks.forEach((link) => {
        const set = userShiftRoles.get(link.userId) ?? new Set<number>();
        set.add(link.shiftRoleId);
        userShiftRoles.set(link.userId, set);
      });
    }

    const assignments: Array<{ user: UserWithRole; role: CounterStaffRole }> = users.map((user) => {
      const roleSlug = getUserRole(user)?.slug ?? null;
      const resolvedRole = this.resolveStaffRoleForUser(
        user.id,
        userShiftRoles,
        { guideRoleId: guideRole?.id ?? null, managerRoleId: managerRole?.id ?? null },
        roleSlug,
      );
      if (!resolvedRole) {
        throw new HttpError(400, `User ${user.id} is not eligible for staff assignment`);
      }
      return { user, role: resolvedRole as CounterStaffRole };
    });

    await sequelize.transaction(async (transaction) => {
      const existing = await CounterUser.findAll({ where: { counterId }, transaction });
      const existingMap = new Map<number, CounterUser>();
      existing.forEach((record) => existingMap.set(record.userId, record));
      const existingUserIds = new Set(existing.map((record) => record.userId));

      const handledUserIds = new Set<number>();

      for (const entry of assignments) {
        const existingRecord = existingMap.get(entry.user.id);
        if (existingRecord) {
          if (existingRecord.role !== entry.role) {
            existingRecord.role = entry.role;
            existingRecord.updatedBy = actorUserId;
            await existingRecord.save({ transaction });
          }
        } else {
          await CounterUser.create(
            {
              counterId,
              userId: entry.user.id,
              role: entry.role,
              createdBy: actorUserId,
              updatedBy: actorUserId,
            },
            { transaction },
          );
        }
        handledUserIds.add(entry.user.id);
      }

      for (const record of existing) {
        if (!handledUserIds.has(record.userId)) {
          await record.destroy({ transaction });
        }
      }

      const addedUserIds = uniqueUserIds.filter((id) => !existingUserIds.has(id));
      const removedUserIds = Array.from(existingUserIds).filter((id) => !uniqueUserIds.includes(id));

      // A published work shift can start before either departure. Never guess which roster to rewrite.
      if (!counter.departureTime) await this.syncScheduleAssignmentsForCounter(
        {
          date: counter.date,
          productId: counter.productId ?? null,
          addedUserIds,
          removedUserIds,
          userShiftRoles,
          roles: { guideRoleId: guideRole?.id ?? null, managerRoleId: managerRole?.id ?? null },
        },
        transaction,
      );
    });

    const refreshed = await this.loadCounterById(counterId);
    if (!refreshed) {
      throw new HttpError(404, 'Counter not found after staff update');
    }
    const context = await this.buildContext(refreshed);
    return this.buildPayload(context);
  }

  static async upsertMetrics(
    counterId: number,
    rows: MetricInput[],
    actorUserId: number,
    notesOverride?: string | null,
    outerTransaction?: Transaction,
    options: CounterMetricProjectionOptions = {},
  ): Promise<{ metrics: MetricCell[]; derivedSummary: CounterSummary }> {
    if (!outerTransaction) {
      return sequelize.transaction(transaction => this.upsertMetrics(counterId, rows, actorUserId, notesOverride, transaction, options));
    }
    const counter = options.sources?.counter ?? await this.loadCounterById(counterId, outerTransaction);
    if (!counter) {
      throw new HttpError(404, 'Counter not found');
    }

    const [channelRecords, addonRecords] = options.sources ? [options.sources.channels, options.sources.addons] : await Promise.all([
      Channel.findAll({
        include: [{ model: PaymentMethod, as: 'paymentMethod' }],
        attributes: ['id', 'name', 'paymentMethodId'],
      }) as Promise<Array<Channel & { paymentMethod?: PaymentMethod | null }>>,
      Addon.findAll({
        where: { isActive: true },
        attributes: ['id', 'name'],
        order: [['name', 'ASC']],
      }),
    ]);

    const walkInChannelIdSet = new Set<number>();
    const onlineChannelIdByPlatform = new Map<string, number>();
    channelRecords.forEach((channel) => {
      const slug = normalizeChannelSlug(channel.name);
      if (!slug) {
        return;
      }
      if (slug === 'walkin') {
        walkInChannelIdSet.add(channel.id);
        return;
      }
      const paymentMethodName = (channel.paymentMethod?.name ?? '').toLowerCase();
      const isCashChannel = paymentMethodName === 'cash';
      if (!isCashChannel) {
        onlineChannelIdByPlatform.set(slug, channel.id);
      }
    });
    const onlineChannelIdSet = new Set<number>(Array.from(onlineChannelIdByPlatform.values()));
    const registeredChannelIds = new Set(channelRecords.map(channel => Number(channel.id)));
    const preservesManualAttendance =
      options.preserveAttendance || (counter.date >= '2025-10-01' && counter.date < COUNTER_SUMMARY_ATTENDANCE_NOSHOW_FROM_DATE);

    const addonConfigs = addonRecords.map((addon, index) =>
      toAddonConfig({
        addonId: addon.id,
        name: addon.name,
        maxPerAttendee: null,
        sortOrder: index,
      }),
    );
    const addonIdByExtraKey: Record<keyof BookingExtras, number | null> = {
      cocktails: resolveAddonIdFromConfig(addonConfigs, 'cocktails'),
      tshirts: resolveAddonIdFromConfig(addonConfigs, 'tshirts'),
      photos: resolveAddonIdFromConfig(addonConfigs, 'photos'),
    };

    const bookedPeopleByChannelPeriod = new Map<string, number>();
    const bookedAddonByChannelPeriod = new Map<string, number>();
    const attendedPeopleByChannel = new Map<number, number>();
    const attendedAddonByChannel = new Map<string, number>();
    if (counter.productId) {
      const bookings = options.sources?.bookings ?? await Booking.findAll({
        transaction: outerTransaction,
        where: excludeMergedBookings(counterBookingWhere(counter, {
          status: { [Op.in]: Array.from(SUMMARY_BOOKED_METRIC_BOOKING_STATUSES) },
        })),
        attributes: [
          'id',
          'platform',
          'channelId',
          'guestEmail',
          'guestFirstName',
          'guestLastName',
          'sourceReceivedAt',
          'partySizeTotal',
          'partySizeAdults',
          'partySizeChildren',
          'addonsSnapshot',
          'attendedTotal',
          'attendedAddonsSnapshot',
          'addonRefundActions',
          'attendanceStatus',
        ],
      });
      const bookingSnapshots = buildBookingMetricSnapshots(bookings, counter.date, booking => {
        const platformKey = normalizeChannelSlug(booking.platform);
        const explicitChannelId = Number(booking.channelId);
        const channelId = Number.isSafeInteger(explicitChannelId) && registeredChannelIds.has(explicitChannelId)
          ? explicitChannelId : onlineChannelIdByPlatform.get(platformKey);
        if (channelId) onlineChannelIdSet.add(channelId);
        return channelId;
      });
      bookingSnapshots.forEach(({ channelId, bookedPeriod, bookedExtras, attendedExtras }) => {
        (Object.keys(bookedExtras) as Array<keyof BookingExtras>).forEach((extraKey) => {
          const addonId = addonIdByExtraKey[extraKey];
          const qty = Math.max(0, Math.round(Number(bookedExtras[extraKey]) || 0));
          if (!addonId || qty <= 0) return;
          const addonKey = `${channelId}|${bookedPeriod}|${addonId}`;
          bookedAddonByChannelPeriod.set(addonKey, (bookedAddonByChannelPeriod.get(addonKey) ?? 0) + qty);
        });
        (Object.keys(attendedExtras) as Array<keyof BookingExtras>).forEach((extraKey) => {
          const addonId = addonIdByExtraKey[extraKey];
          const qty = Math.max(0, Math.round(Number(attendedExtras[extraKey]) || 0));
          if (!addonId || qty <= 0) return;
          const addonKey = `${channelId}|${addonId}`;
          attendedAddonByChannel.set(addonKey, (attendedAddonByChannel.get(addonKey) ?? 0) + qty);
        });
      });

      const normalGroupByKey = new Map<string, NormalGroupAccumulator>();
      bookingSnapshots.forEach((snapshot) => {
        const groupKey = `${snapshot.channelId}|${snapshot.customerGroupKey}`;
        const group = normalGroupByKey.get(groupKey) ?? createNormalGroupAccumulator();
        normalGroupByKey.set(groupKey, group);

        group.totalBookedCocktails += Math.max(0, Math.round(Number(snapshot.extras.cocktails) || 0));
        group.totalAttendedCocktails += Math.max(0, Math.round(Number(snapshot.attendedExtras.cocktails) || 0));

        if (snapshot.partySize > 0) {
          group.baseBookedPartyByPeriod[snapshot.bookedPeriod] += snapshot.partySize;
          group.baseBookedCocktailsByPeriod[snapshot.bookedPeriod] += Math.max(
            0,
            Math.round(Number(snapshot.extras.cocktails) || 0),
          );
        }

        if (snapshot.attendedTotal > 0) {
          group.baseAttendedTotal += snapshot.attendedTotal;
          group.baseAttendedCocktails += Math.max(0, Math.round(Number(snapshot.attendedExtras.cocktails) || 0));
        }
      });

      normalGroupByKey.forEach((group, groupKey) => {
        const [channelIdRaw] = groupKey.split('|');
        const channelId = Number(channelIdRaw);
        if (!Number.isInteger(channelId) || channelId <= 0) {
          return;
        }

        const normalByPeriod = distributeNormalByPeriod(group);
        (Object.keys(normalByPeriod) as Array<Extract<MetricPeriod, 'before_cutoff' | 'after_cutoff'>>).forEach(
          (period) => {
            const qty = Math.max(0, Math.round(Number(normalByPeriod[period]) || 0));
            if (qty <= 0) {
              return;
            }
            const peopleKey = `${channelId}|${period}`;
            bookedPeopleByChannelPeriod.set(peopleKey, (bookedPeopleByChannelPeriod.get(peopleKey) ?? 0) + qty);
          },
        );

        const attendedUpgradeCocktails = Math.max(
          0,
          Math.round(Number(group.totalAttendedCocktails) || 0) -
            Math.max(0, Math.round(Number(group.baseAttendedCocktails) || 0)),
        );
        const attendedNormal = Math.max(
          getNormalPeopleFromTotal(group.baseAttendedTotal, group.baseAttendedCocktails) - attendedUpgradeCocktails,
          0,
        );
        if (attendedNormal > 0) {
          attendedPeopleByChannel.set(channelId, (attendedPeopleByChannel.get(channelId) ?? 0) + attendedNormal);
        }
      });
    }

    const persistMetrics = async (transaction: Transaction) => {
      const existingMetrics = options.sources?.metrics ?? await CounterChannelMetric.findAll({
        where: { counterId },
        transaction,
      });

      const existingByKey = new Map<string, CounterChannelMetric>(
        existingMetrics.map((metric) => [
          buildMetricKey({
            channelId: metric.channelId,
            kind: metric.kind as MetricKind,
            addonId: metric.addonId ?? null,
            tallyType: metric.tallyType as MetricTallyType,
            period:
              metric.tallyType === 'booked'
                ? (metric.period ?? 'before_cutoff')
                : metric.tallyType === 'attended'
                ? null
                : metric.period ?? null,
          }),
          metric,
        ]),
      );

      type NormalizedMetric = MetricInput & { period: MetricPeriod };

      const incomingByKey = new Map<string, NormalizedMetric>();

      for (const row of rows) {
        const normalizedPeriod: MetricPeriod =
          row.tallyType === 'booked'
            ? (row.period ?? 'before_cutoff')
            : row.tallyType === 'attended'
            ? null
            : row.period ?? null;

        const key = buildMetricKey({
          channelId: row.channelId,
          kind: row.kind,
          addonId: row.addonId,
          tallyType: row.tallyType,
          period: normalizedPeriod,
        });

        incomingByKey.set(key, { ...row, period: normalizedPeriod });
      }

      if (onlineChannelIdSet.size > 0) {
        const setBookedMetricFromSource = (
          channelId: number,
          kind: MetricKind,
          addonId: number | null,
          period: Extract<MetricPeriod, 'before_cutoff' | 'after_cutoff'>,
          qty: number,
        ) => {
          const normalizedQty = Math.max(0, Math.round(Number(qty) || 0));
          const key = buildMetricKey({
            channelId,
            kind,
            addonId,
            tallyType: 'booked',
            period,
          });
          const hasExisting = existingByKey.has(key);
          const hasIncoming = incomingByKey.has(key);
          if (normalizedQty <= 0 && !hasExisting && !hasIncoming) {
            return;
          }
          incomingByKey.set(key, {
            channelId,
            kind,
            addonId,
            tallyType: 'booked',
            period,
            qty: normalizedQty,
          });
        };
        const setAttendedMetricFromSource = (
          channelId: number,
          kind: MetricKind,
          addonId: number | null,
          qty: number,
        ) => {
          const normalizedQty = Math.max(0, Math.round(Number(qty) || 0));
          const key = buildMetricKey({
            channelId,
            kind,
            addonId,
            tallyType: 'attended',
            period: null,
          });
          const hasExisting = existingByKey.has(key);
          const hasIncoming = incomingByKey.has(key);
          if (normalizedQty <= 0 && !hasExisting && !hasIncoming) {
            return;
          }
          incomingByKey.set(key, {
            channelId,
            kind,
            addonId,
            tallyType: 'attended',
            period: null,
            qty: normalizedQty,
          });
        };

        onlineChannelIdSet.forEach((channelId) => {
          const walkIns = partnerCounterWalkIns(notesOverride === undefined ? counter.notes : notesOverride, channelId, addonIdByExtraKey.cocktails);
          const beforePeopleQty = bookedPeopleByChannelPeriod.get(`${channelId}|before_cutoff`) ?? 0;
          const afterPeopleQty = (bookedPeopleByChannelPeriod.get(`${channelId}|after_cutoff`) ?? 0) + walkIns.people;
          setBookedMetricFromSource(channelId, 'people', null, 'before_cutoff', beforePeopleQty);
          setBookedMetricFromSource(channelId, 'people', null, 'after_cutoff', afterPeopleQty);
          if (!preservesManualAttendance) {
            setAttendedMetricFromSource(channelId, 'people', null, (attendedPeopleByChannel.get(channelId) ?? 0) + walkIns.people);
          }

          const addonIds = new Set<number>();
          (Object.values(addonIdByExtraKey) as Array<number | null>).forEach((addonId) => {
            if (addonId != null) {
              addonIds.add(addonId);
            }
          });
          incomingByKey.forEach((incomingMetric) => {
            if (
              incomingMetric.channelId === channelId &&
              incomingMetric.kind === 'addon' &&
              incomingMetric.tallyType === 'booked' &&
              incomingMetric.addonId != null
            ) {
              addonIds.add(incomingMetric.addonId);
            }
          });
          existingByKey.forEach((existingMetric) => {
            if (
              existingMetric.channelId === channelId &&
              existingMetric.kind === 'addon' &&
              existingMetric.tallyType === 'booked' &&
              existingMetric.addonId != null
            ) {
              addonIds.add(existingMetric.addonId);
            }
          });

          addonIds.forEach((addonId) => {
            const beforeAddonQty = bookedAddonByChannelPeriod.get(`${channelId}|before_cutoff|${addonId}`) ?? 0;
            const afterAddonQty = (bookedAddonByChannelPeriod.get(`${channelId}|after_cutoff|${addonId}`) ?? 0) + (walkIns.addons.get(addonId) || 0);
            setBookedMetricFromSource(channelId, 'addon', addonId, 'before_cutoff', beforeAddonQty);
            setBookedMetricFromSource(channelId, 'addon', addonId, 'after_cutoff', afterAddonQty);
            if (!preservesManualAttendance) {
              setAttendedMetricFromSource(channelId, 'addon', addonId, (attendedAddonByChannel.get(`${channelId}|${addonId}`) ?? 0) + (walkIns.addons.get(addonId) || 0));
            }
          });
        });
      }

      if (!options.preserveAttendance && walkInChannelIdSet.size > 0) {
        const resolveMetricQty = (
          channelId: number,
          kind: MetricKind,
          addonId: number | null,
          tallyType: MetricTallyType,
          period: MetricPeriod,
        ): number => {
          const key = buildMetricKey({ channelId, kind, addonId, tallyType, period });
          const incoming = incomingByKey.get(key);
          if (incoming) {
            return Math.max(0, Number(incoming.qty) || 0);
          }
          const current = existingByKey.get(key);
          return Math.max(0, Number(current?.qty) || 0);
        };

        const ensureAfterCutoffMetric = (
          channelId: number,
          kind: MetricKind,
          addonId: number | null,
        ) => {
          const bookedBeforeQty = resolveMetricQty(channelId, kind, addonId, 'booked', 'before_cutoff');
          const attendedQty = resolveMetricQty(channelId, kind, addonId, 'attended', null);
          const desiredBookedAfterQty = Math.max(attendedQty - bookedBeforeQty, 0);
          const afterKey = buildMetricKey({
            channelId,
            kind,
            addonId,
            tallyType: 'booked',
            period: 'after_cutoff',
          });

          const hasExistingAfter = existingByKey.has(afterKey);
          const existingIncomingAfter = incomingByKey.get(afterKey);
          if (desiredBookedAfterQty <= 0 && !hasExistingAfter && !existingIncomingAfter) {
            return;
          }

          incomingByKey.set(afterKey, {
            channelId,
            kind,
            addonId,
            tallyType: 'booked',
            period: 'after_cutoff',
            qty: desiredBookedAfterQty,
          });
        };

        walkInChannelIdSet.forEach((channelId) => {
          if (onlineChannelIdSet.has(channelId)) return; // Source bookings and genuine Walk-Ins were already combined above.
          ensureAfterCutoffMetric(channelId, 'people', null);
          const addonIds = new Set<number>();
          incomingByKey.forEach((row) => {
            if (row.channelId === channelId && row.kind === 'addon' && row.addonId != null) {
              addonIds.add(row.addonId);
            }
          });
          existingByKey.forEach((metric) => {
            if (metric.channelId === channelId && metric.kind === 'addon' && metric.addonId != null) {
              addonIds.add(metric.addonId);
            }
          });
          addonIds.forEach((addonId) => {
            ensureAfterCutoffMetric(channelId, 'addon', addonId);
          });
        });
      }

      if (options.previewOnly) {
        return Array.from(incomingByKey.values()).filter(row => row.qty > 0).map(row => ({ ...row, counterId }));
      }

      const rowsToCreate: NormalizedMetric[] = [];
      const rowsToUpdate: Array<{ metric: CounterChannelMetric; row: NormalizedMetric }> = [];
      const rowsToDelete: CounterChannelMetric[] = [];

      incomingByKey.forEach((row: NormalizedMetric, key) => {
        const current = existingByKey.get(key);
        if (!current) {
          const nextQty = Math.max(0, Number(row.qty) || 0);
          if (nextQty > 0) {
            rowsToCreate.push({ ...row, qty: nextQty });
          }
          return;
        }

        const currentPeriod: MetricPeriod =
          current.tallyType === 'booked'
            ? (current.period ?? 'before_cutoff')
            : current.tallyType === 'attended'
            ? null
            : current.period ?? null;

        const currentQty = Number(current.qty);
        const nextQty = Math.max(0, Number(row.qty) || 0);
        if (currentPeriod !== row.period || currentQty !== nextQty) {
          if (nextQty === 0) {
            rowsToDelete.push(current);
          } else {
            rowsToUpdate.push({ metric: current, row: { ...row, qty: nextQty } });
          }
        }
      });

      if (rowsToCreate.length > 0) {
        await CounterChannelMetric.bulkCreate(
          rowsToCreate
            .map((row) => ({
              counterId,
              channelId: row.channelId,
              kind: row.kind,
              addonId: row.addonId,
              tallyType: row.tallyType,
              period: row.tallyType === 'attended' ? null : row.period,
              qty: row.qty,
              createdBy: actorUserId,
              updatedBy: actorUserId,
            }))
            .map((payload) => payload as Record<string, unknown>),
          { transaction, returning: false },
        );
      }

      for (const record of rowsToDelete) {
        await record.destroy({ transaction });
      }

      for (const { metric, row } of rowsToUpdate) {
        const nextPeriod = row.tallyType === 'attended' ? null : row.period;
        const nextQty = Math.max(0, Number(row.qty) || 0);
        metric.qty = nextQty;
        metric.period = nextPeriod;
        metric.set('updatedBy', actorUserId);
        await metric.save({ transaction });
      }

      const refreshedMetrics = await CounterChannelMetric.findAll({
        where: { counterId },
        transaction,
      });

      return refreshedMetrics.map(
        (metric): MetricCell => ({
          id: metric.id,
          counterId: metric.counterId,
          channelId: metric.channelId,
          kind: metric.kind as MetricKind,
          addonId: metric.addonId ?? null,
          tallyType: metric.tallyType as MetricTallyType,
          period:
            metric.tallyType === 'attended'
              ? null
              : (metric.period as MetricPeriod) ?? 'before_cutoff',
          qty: Number(metric.qty ?? 0),
        }),
      );
    };
    const job = await persistMetrics(outerTransaction);

    const context = options.preserveAttendance || options.previewOnly ? {
      channels: channelRecords.map((channel, sortOrder): ChannelConfig => ({
        id: channel.id, name: channel.name, sortOrder, paymentMethodId: channel.paymentMethodId ?? null,
        paymentMethodName: channel.paymentMethod?.name ?? null, cashPrice: null,
        cashPaymentEligible: false, walkInTicketPrices: [],
      })), addons: addonConfigs,
    } : await this.buildContext(counter);
    const metrics = createMetricGrid({
      counterId: counter.id,
      channels: context.channels,
      addons: context.addons,
      existingMetrics: job,
    });
    const summary = computeSummary({
      metrics,
      channels: context.channels,
      addons: context.addons,
    });
    return { metrics, derivedSummary: summary };
  }

  static normalizeDate(date: string): string {
    const parsed = dayjs(date, COUNTER_DATE_FORMAT, true);
    if (!parsed.isValid()) {
      throw new HttpError(400, 'date must be in YYYY-MM-DD format');
    }
    return parsed.format(COUNTER_DATE_FORMAT);
  }

  static async loadUser(userId: number, transaction?: Transaction, lockSources = false): Promise<UserWithRole | null> {
    return (await User.findByPk(userId, {
      include: [{ model: UserType, as: 'role' }],
      ...(transaction ? { transaction, ...(lockSources ? { lock: { level: transaction.LOCK.SHARE, of: User } } : {}) } : {}),
    })) as UserWithRole | null;
  }

  static async resolveProductId(productId?: number | null, transaction?: Transaction, lockSources = false): Promise<number | null> {
    if (productId != null) {
      const product = await Product.findByPk(productId, transaction ? { transaction, ...(lockSources ? { lock: transaction.LOCK.SHARE } : {}) } : undefined);
      if (!product || product.status === false) {
        throw new HttpError(400, 'Invalid product');
      }
      return product.id;
    }
    const defaultProduct = await Product.findOne({
      where: {
        name: DEFAULT_PRODUCT_NAME,
        status: { [Op.ne]: false },
      },
      order: [['id', 'ASC']],
      ...(transaction ? { transaction, ...(lockSources ? { lock: transaction.LOCK.SHARE } : {}) } : {}),
    });
    if (defaultProduct) {
      return defaultProduct.id;
    }
    return null;
  }

  static async loadCounter(where: WhereOptions<Counter>, transaction?: Transaction) {
    return Counter.findOne({
      where,
      ...(transaction ? { transaction, lock: { level: transaction.LOCK.UPDATE, of: Counter } } : {}),
      include: [
        { model: User, as: 'manager' },
        { model: Product, as: 'product' },
      ],
    });
  }

  static async loadCounterById(counterId: number, transaction?: Transaction) {
    return this.loadCounter({ id: counterId }, transaction);
  }

  static resolveStaffRole(slug: string): CounterStaffRole | null {
    if (slug === 'pub-crawl-guide' || slug === 'guide') {
      return 'guide';
    }
    if (slug === 'manager') {
      return 'assistant_manager';
    }
    if (slug === 'assistant-manager') {
      return 'assistant_manager';
    }
    return null;
  }

  static async buildContext(counter: Counter): Promise<CounterContext> {
    const [channels, addons, product] = await Promise.all([
      Channel.findAll({
        order: [['name', 'ASC']],
        include: [{ model: PaymentMethod, as: 'paymentMethod' }],
      }),
      Addon.findAll({ where: { isActive: true }, order: [['name', 'ASC']] }),
      counter.productId ? Product.findByPk(counter.productId) : Promise.resolve(null),
    ]);

    const targetProductId = product?.id ?? counter.productId ?? null;
    const priceByChannel = new Map<number, number | null>();
    const walkInTicketPricesByChannel = new Map<number, WalkInTicketPriceConfig[]>();

    if (targetProductId != null && channels.length > 0) {
      const channelIds = channels.map((channel) => channel.id);
      const priceRecords = await ChannelProductPrice.findAll({
        where: { productId: targetProductId, channelId: channelIds },
        order: [
          ['channelId', 'ASC'],
          ['ticketType', 'ASC'],
          ['currencyCode', 'ASC'],
          ['validFrom', 'DESC'],
          ['id', 'DESC'],
        ],
      });

      const counterDate = dayjs(counter.date);
      const ticketTypes = await getWalkInTicketTypes();
      const walkInPriceMapByChannel = new Map<number, Map<string, WalkInTicketPriceConfig>>();

      for (const record of priceRecords) {
        const validFrom = dayjs(record.validFrom);
        if (validFrom.isAfter(counterDate, 'day')) {
          continue;
        }
        const validTo = record.validTo ? dayjs(record.validTo) : null;
        if (validTo && counterDate.isAfter(validTo, 'day')) {
          continue;
        }
        const numericPrice = Number(record.price);
        if (!Number.isFinite(numericPrice)) {
          continue;
        }

        const ticketType = normalizeWalkInTicketType(record.ticketType);
        const currencyCode = normalizeCurrencyCode(record.currencyCode);

        if (ticketType === 'normal' && currencyCode === 'PLN' && !priceByChannel.has(record.channelId)) {
          priceByChannel.set(record.channelId, numericPrice);
        }

        const byKey = walkInPriceMapByChannel.get(record.channelId) ?? new Map<string, WalkInTicketPriceConfig>();
        const key = `${ticketType}|${currencyCode}`;
        if (byKey.has(key)) {
          continue;
        }
        byKey.set(key, {
          ticketType,
          ticketTypeLabel: ticketTypes.find((type) => type.id === ticketType)?.name ?? ticketType,
          enabled: ticketTypes.some((type) => type.id === ticketType && type.enabled),
          currencyCode,
          price: numericPrice,
        });
        walkInPriceMapByChannel.set(record.channelId, byKey);
      }

      walkInPriceMapByChannel.forEach((priceMap, channelId) => {
        const rows = Array.from(priceMap.values()).sort((left, right) => {
          return (
            left.ticketType.localeCompare(right.ticketType) ||
            left.currencyCode.localeCompare(right.currencyCode)
          );
        });
        walkInTicketPricesByChannel.set(channelId, rows);
      });
    }

    const channelConfigs = buildChannelConfigs(
      channels as Array<Channel & { paymentMethod?: PaymentMethod | null }>,
      priceByChannel,
      walkInTicketPricesByChannel,
    );

    let addonConfigs = addons.map((addon, index) =>
      toAddonConfig({
        addonId: addon.id,
        name: addon.name,
        maxPerAttendee: null,
        sortOrder: index,
      }),
    );

    if (product) {
      const productAddons = (await ProductAddon.findAll({
        where: { productId: product.id },
        include: [{ model: Addon, as: 'addon' }],
        order: [['sortOrder', 'ASC']],
      })) as Array<ProductAddon & { addon?: Addon | null }>;

      addonConfigs = productAddons
        .filter((record) => record.addon?.isActive !== false)
        .map((record, index) => {
          const addon = record.addon;
          return toAddonConfig({
            addonId: record.addonId,
            name: addon?.name ?? `Addon ${record.addonId}`,
            maxPerAttendee: record.maxPerAttendee ?? null,
            sortOrder: record.sortOrder ?? index,
          });
        });
    }

    return {
      counter,
      channels: channelConfigs,
      addons: addonConfigs,
      product: product ?? null,
    };
  }

  static async buildPayload(context: CounterContext, options: { allowAutomaticNightReport?: boolean } = {}): Promise<CounterRegistryPayload> {
    const { counter, channels, addons, product } = context;

    const [metricRows, staffRows] = await Promise.all([
      CounterChannelMetric.findAll({ where: { counterId: counter.id } }),
      CounterUser.findAll({
        where: { counterId: counter.id },
        include: [
          {
            model: User,
            as: 'counterUser',
            include: [{ model: UserType, as: 'role' }],
          },
        ],
        order: [[{ model: User, as: 'counterUser' }, 'firstName', 'ASC']],
      }),
    ]);

    const grid = createMetricGrid({
      counterId: counter.id,
      channels,
      addons,
      existingMetrics: metricRows.map((metric) => ({
        id: metric.id,
        counterId: metric.counterId,
        channelId: metric.channelId,
        kind: metric.kind,
        addonId: metric.addonId ?? null,
        tallyType: metric.tallyType,
        period: metric.period ?? null,
        qty: Number(metric.qty ?? 0),
      })),
    });

    const baseSummary = computeSummary({ metrics: grid, channels, addons });
    const attendanceAdjustedSummary = await this.applyAttendanceNoShowSummary(baseSummary, counter, channels, addons);
    const summary = this.applyWalkInAfterCutoffSummary(attendanceAdjustedSummary, channels);

    const staff = staffRows.map((record) => {
      const user = record.counterUser;
      const role = getUserRole(user);
      const name = user ? buildFullName(user.firstName, user.lastName) : '';
      return {
        userId: record.userId,
        role: record.role,
        name,
        userTypeSlug: role?.slug ?? null,
        userTypeName: role?.name ?? null,
      };
    });

    const manager = counter.manager
      ? {
          id: counter.manager.id,
          firstName: counter.manager.firstName ?? null,
          lastName: counter.manager.lastName ?? null,
          fullName: buildFullName(counter.manager.firstName, counter.manager.lastName),
        }
      : null;

    const productSummary = product
      ? { id: product.id, name: product.name }
      : counter.product
      ? { id: counter.product.id, name: counter.product.name }
      : null;

    if (options.allowAutomaticNightReport !== false) await CounterRegistryService.ensureNightReportForCounter(counter, summary);

    const staffFreeEntries = await staffFreeCounterEntries(counter.id);
    const payload: CounterRegistryPayload = {
      staffFreeEntries,
      staffFreeMetrics: await getStaffFreeCounterMetrics(counter, staffFreeEntries.length),
      walkInTicketTypes: await getWalkInTicketTypes(),
      paymentMethods: (await PaymentMethod.findAll({ attributes: ['id', 'name'], order: [['name', 'ASC']] }))
        .map((method) => ({ id: method.id, name: method.name })),
      counter: {
        id: counter.id,
        date: counter.date,
        departureTime: counter.departureTime ?? null,
        departureTimeZone: counter.departureTimeZone ?? null,
        userId: counter.userId,
        status: counter.status as CounterStatus,
        notes: counter.notes ?? null,
        productId: counter.productId ?? productSummary?.id ?? null,
        createdAt: counter.createdAt,
        updatedAt: counter.updatedAt,
        manager,
        product: productSummary,
      },
      staff,
      metrics: grid,
      derivedSummary: summary,
      addons,
      channels,
    };

    return payload;
  }

  private static async applyAttendanceNoShowSummary(
    summary: CounterSummary,
    counter: Counter,
    channels: ChannelConfig[],
    addons: AddonConfig[],
  ): Promise<CounterSummary> {
    if (!counter.productId) {
      return summary;
    }
    if (counter.date < COUNTER_SUMMARY_ATTENDANCE_NOSHOW_FROM_DATE) {
      return summary;
    }

    const onlineChannels = channels.filter((channel) => {
      const slug = normalizeChannelSlug(channel.name);
      if (slug === 'walkin') {
        return false;
      }
      return true;
    });
    if (onlineChannels.length === 0) {
      return summary;
    }

    const channelIdByPlatform = new Map<string, number>();
    onlineChannels.forEach((channel) => {
      const key = normalizeChannelSlug(channel.name);
      if (key) {
        channelIdByPlatform.set(key, channel.id);
      }
    });

    const bookings = await Booking.findAll({
      where: excludeMergedBookings(counterBookingWhere(counter, {
        status: { [Op.in]: Array.from(SUMMARY_NOSHOW_BOOKING_STATUSES) },
      })),
      attributes: [
        'id',
        'platform',
        'channelId',
        'guestEmail',
        'guestFirstName',
        'guestLastName',
        'status',
        'attendanceStatus',
        'attendedTotal',
        'attendedAddonsSnapshot',
        'addonRefundActions',
        'sourceReceivedAt',
        'partySizeTotal',
        'partySizeAdults',
        'partySizeChildren',
        'addonsSnapshot',
      ],
    });

    const noShowByChannelId = new Map<number, number>();
    const addonSummaryByChannelAddon = new Map<
      string,
      CounterSummary['totals']['addons'][string]
    >();
    const addonByExtraKey = new Map<keyof BookingExtras, AddonConfig>();
    (['cocktails', 'tshirts', 'photos'] as Array<keyof BookingExtras>).forEach((extraKey) => {
      const addonId = resolveAddonIdFromConfig(addons, extraKey);
      const addon = addonId == null ? null : addons.find((entry) => entry.addonId === addonId);
      if (addon) {
        addonByExtraKey.set(extraKey, addon);
      }
    });

    bookings.forEach((booking) => {
      const platformKey = normalizeChannelSlug(booking.platform);
      const channelId = onlineChannels.some(channel => channel.id === Number(booking.channelId)) ? Number(booking.channelId) : channelIdByPlatform.get(platformKey);
      if (!channelId) {
        return;
      }
      const noShowPeople = resolveBookingNoShowPeopleByAttendance(booking);
      if (noShowPeople <= 0) {
        return;
      }
      noShowByChannelId.set(channelId, (noShowByChannelId.get(channelId) ?? 0) + noShowPeople);
    });

    const bookingSnapshots = buildBookingMetricSnapshots(bookings, counter.date, booking =>
      onlineChannels.some(channel => channel.id === Number(booking.channelId))
        ? Number(booking.channelId) : channelIdByPlatform.get(normalizeChannelSlug(booking.platform)));
    bookingSnapshots.forEach(({ channelId, bookedPeriod, bookedExtras, attendedExtras }) => {
      (['cocktails', 'tshirts', 'photos'] as Array<keyof BookingExtras>).forEach((extraKey) => {
        const addon = addonByExtraKey.get(extraKey);
        if (!addon) {
          return;
        }
        const bookedQty = Math.max(0, Math.round(Number(bookedExtras[extraKey]) || 0));
        const attendedQty = Math.max(0, Math.round(Number(attendedExtras[extraKey]) || 0));
        if (bookedQty <= 0 && attendedQty <= 0) {
          return;
        }

        const key = `${channelId}|${addon.addonId}`;
        const bucket = addonSummaryByChannelAddon.get(key) ?? {
          addonId: addon.addonId,
          name: addon.name,
          key: addon.key,
          bookedBefore: 0,
          bookedAfter: 0,
          attended: 0,
          nonShow: 0,
        };
        if (bookedPeriod === 'before_cutoff') {
          bucket.bookedBefore += bookedQty;
        } else {
          bucket.bookedAfter += bookedQty;
        }
        bucket.attended += attendedQty;
        bucket.nonShow = Math.max(bucket.bookedBefore + bucket.bookedAfter - bucket.attended, 0);
        addonSummaryByChannelAddon.set(key, bucket);
      });
    });

    if (noShowByChannelId.size === 0 && addonSummaryByChannelAddon.size === 0) {
      return summary;
    }

    const onlineChannelIdSet = new Set<number>(onlineChannels.map((channel) => channel.id));
    const byChannel = summary.byChannel.map((channelSummary) => {
      if (!onlineChannelIdSet.has(channelSummary.channelId)) {
        return channelSummary;
      }
      const nextNoShow = Math.max(
        0,
        Math.round(Number(noShowByChannelId.get(channelSummary.channelId) ?? 0) || 0),
      );
      let addonsChanged = false;
      const nextAddons = { ...channelSummary.addons };
      addons.forEach((addon) => {
        const nextAddonBucket = addonSummaryByChannelAddon.get(`${channelSummary.channelId}|${addon.addonId}`) ?? {
          addonId: addon.addonId,
          name: addon.name,
          key: addon.key,
          bookedBefore: 0,
          bookedAfter: 0,
          attended: 0,
          nonShow: 0,
        };
        const currentAddonBucket = channelSummary.addons[addon.key];
        if (
          !currentAddonBucket ||
          currentAddonBucket.bookedBefore !== nextAddonBucket.bookedBefore ||
          currentAddonBucket.bookedAfter !== nextAddonBucket.bookedAfter ||
          currentAddonBucket.attended !== nextAddonBucket.attended ||
          currentAddonBucket.nonShow !== nextAddonBucket.nonShow
        ) {
          nextAddons[addon.key] = nextAddonBucket;
          addonsChanged = true;
        }
      });
      if (nextNoShow === channelSummary.people.nonShow && !addonsChanged) {
        return channelSummary;
      }
      return {
        ...channelSummary,
        people: {
          ...channelSummary.people,
          nonShow: nextNoShow,
        },
        addons: nextAddons,
      };
    });

    const totalPeopleNoShow = byChannel.reduce(
      (sum, channelSummary) => sum + Math.max(0, Math.round(Number(channelSummary.people.nonShow) || 0)),
      0,
    );
    const totalAddons = Object.fromEntries(
      addons.map((addon) => [
        addon.key,
        {
          addonId: addon.addonId,
          name: addon.name,
          key: addon.key,
          bookedBefore: 0,
          bookedAfter: 0,
          attended: 0,
          nonShow: 0,
        },
      ]),
    ) as CounterSummary['totals']['addons'];
    byChannel.forEach((channelSummary) => {
      addons.forEach((addon) => {
        const channelAddon = channelSummary.addons[addon.key];
        const totalAddon = totalAddons[addon.key];
        if (!channelAddon || !totalAddon) {
          return;
        }
        totalAddon.bookedBefore += channelAddon.bookedBefore;
        totalAddon.bookedAfter += channelAddon.bookedAfter;
        totalAddon.attended += channelAddon.attended;
        totalAddon.nonShow += channelAddon.nonShow;
      });
    });

    return {
      ...summary,
      byChannel,
      totals: {
        ...summary.totals,
        people: {
          ...summary.totals.people,
          nonShow: totalPeopleNoShow,
        },
        addons: totalAddons,
      },
    };
  }

  private static applyWalkInAfterCutoffSummary(
    summary: CounterSummary,
    channels: ChannelConfig[],
  ): CounterSummary {
    const walkInChannelIdSet = new Set<number>(
      channels
        .filter((channel) => normalizeChannelSlug(channel.name) === 'walkin')
        .map((channel) => channel.id),
    );
    if (walkInChannelIdSet.size === 0) {
      return summary;
    }

    let changed = false;
    const byChannel = summary.byChannel.map((channelSummary) => {
      if (!walkInChannelIdSet.has(channelSummary.channelId)) {
        return channelSummary;
      }

      const nextPeopleBookedAfter = Math.max(channelSummary.people.attended - channelSummary.people.bookedBefore, 0);
      const nextPeopleNonShow = Math.max(
        channelSummary.people.bookedBefore + nextPeopleBookedAfter - channelSummary.people.attended,
        0,
      );

      let addonChanged = false;
      const nextAddons = Object.fromEntries(
        Object.entries(channelSummary.addons).map(([key, addonBucket]) => {
          const nextBookedAfter = Math.max(addonBucket.attended - addonBucket.bookedBefore, 0);
          const nextNonShow = Math.max(addonBucket.bookedBefore + nextBookedAfter - addonBucket.attended, 0);
          if (nextBookedAfter !== addonBucket.bookedAfter || nextNonShow !== addonBucket.nonShow) {
            addonChanged = true;
          }
          return [
            key,
            {
              ...addonBucket,
              bookedAfter: nextBookedAfter,
              nonShow: nextNonShow,
            },
          ];
        }),
      );

      const peopleChanged =
        nextPeopleBookedAfter !== channelSummary.people.bookedAfter ||
        nextPeopleNonShow !== channelSummary.people.nonShow;

      if (!peopleChanged && !addonChanged) {
        return channelSummary;
      }

      changed = true;
      return {
        ...channelSummary,
        people: {
          ...channelSummary.people,
          bookedAfter: nextPeopleBookedAfter,
          nonShow: nextPeopleNonShow,
        },
        addons: nextAddons,
      };
    });

    if (!changed) {
      return summary;
    }

    const totalsPeople = {
      bookedBefore: 0,
      bookedAfter: 0,
      attended: 0,
      nonShow: 0,
    };
    const totalsAddons: CounterSummary['totals']['addons'] = {};

    Object.entries(summary.totals.addons).forEach(([key, bucket]) => {
      totalsAddons[key] = {
        ...bucket,
        bookedBefore: 0,
        bookedAfter: 0,
        attended: 0,
        nonShow: 0,
      };
    });

    byChannel.forEach((channelSummary) => {
      totalsPeople.bookedBefore += Math.max(0, Math.round(Number(channelSummary.people.bookedBefore) || 0));
      totalsPeople.bookedAfter += Math.max(0, Math.round(Number(channelSummary.people.bookedAfter) || 0));
      totalsPeople.attended += Math.max(0, Math.round(Number(channelSummary.people.attended) || 0));
      totalsPeople.nonShow += Math.max(0, Math.round(Number(channelSummary.people.nonShow) || 0));

      Object.entries(channelSummary.addons).forEach(([key, addonBucket]) => {
        const existing = totalsAddons[key] ?? {
          ...addonBucket,
          bookedBefore: 0,
          bookedAfter: 0,
          attended: 0,
          nonShow: 0,
        };
        existing.bookedBefore += Math.max(0, Math.round(Number(addonBucket.bookedBefore) || 0));
        existing.bookedAfter += Math.max(0, Math.round(Number(addonBucket.bookedAfter) || 0));
        existing.attended += Math.max(0, Math.round(Number(addonBucket.attended) || 0));
        existing.nonShow += Math.max(0, Math.round(Number(addonBucket.nonShow) || 0));
        totalsAddons[key] = existing;
      });
    });

    return {
      ...summary,
      byChannel,
      totals: {
        people: totalsPeople,
        addons: totalsAddons,
      },
    };
  }

  private static async ensureNightReportForCounter(
    counter: Counter,
    summary: CounterSummary,
  ): Promise<void> {
    if (counter.status !== 'final') {
      return;
    }
    const totals = summary?.totals?.people ?? {
      bookedBefore: 0,
      bookedAfter: 0,
      attended: 0,
      nonShow: 0,
    };
    const zeroAttendance =
      Math.max(0, totals.attended ?? 0) === 0 &&
      Math.max(0, totals.bookedBefore ?? 0) === 0 &&
      Math.max(0, totals.bookedAfter ?? 0) === 0;

    if (!zeroAttendance && !isDidNotOperateNote(counter.notes)) {
      return;
    }

    await sequelize.transaction(async (transaction) => {
      // Serialize concurrent finalizations even when no report exists yet.
      const current = await this.loadCounterById(counter.id, transaction);
      if (!current || current.status !== 'final') return;
      if (!isDidNotOperateNote(current.notes)) {
        if (!zeroAttendance || await StaffFreeEntry.count({ where: { counterId: current.id, cancelledAt: null }, transaction })) {
          return;
        }
        await Counter.update(
          {
            notes: DID_NOT_OPERATE_NOTE,
            updatedBy: current.updatedBy ?? current.createdBy ?? current.userId,
          },
          { where: { id: current.id }, transaction },
        );
        counter.notes = DID_NOT_OPERATE_NOTE;
      }

      let report = await NightReport.findOne({
        where: { counterId: current.id }, transaction, lock: transaction.LOCK.UPDATE,
      });
      // Building a counter payload also runs on reads. Only sync on submission.
      if (report?.status === 'submitted') return;
      if (report) {
        report.notes = DID_NOT_OPERATE_NOTE;
        report.status = 'submitted';
        report.submittedAt = new Date();
        await report.save({ transaction });
      } else {
        report = await NightReport.create({
          counterId: current.id,
          leaderId: current.userId,
          activityDate: current.date,
          status: 'submitted',
          notes: DID_NOT_OPERATE_NOTE,
          createdBy: current.createdBy ?? current.userId,
          updatedBy: current.updatedBy ?? current.userId,
          submittedAt: new Date(),
        }, { transaction });
      }

      // The locked counter includes the product used by name-based waiver rules.
      report.counter = current;
      await synchronizeNightReportTasks(report, transaction, 'submit');
    });
  }
}


