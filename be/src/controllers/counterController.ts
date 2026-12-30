import { getCounterDepartureOptions } from '../services/counterDepartureOptionsService.js';
import { getVerifiedMcpWriteContext } from '../services/mcp/delegation.js';
import { saveBookingAttendanceWithRoute } from '../services/eventRoutingService.js';
import { counterBookingWhere } from '../services/counterDepartureScope.js';
import { saveStaffPaidTickets } from '../services/staffPaidTicketService.js';
import { Response } from 'express';
import { Op } from 'sequelize';
import { DataType } from 'sequelize-typescript';
import CounterRegistryService, {
  type CounterRegistryPayload,
  type MetricInput,
} from '../services/counterRegistryService.js';
import HttpError from '../errors/HttpError.js';
import { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { getAllowedProductTypeIds, requireProductAccess } from '../services/productScopeService.js';
import logger from '../utils/logger.js';
import Counter from '../models/Counter.js';
import CounterProduct from '../models/CounterProduct.js';
import CounterUser from '../models/CounterUser.js';
import User from '../models/User.js';
import Product from '../models/Product.js';
import CounterChannelMetric from '../models/CounterChannelMetric.js';
import Booking from '../models/Booking.js';
import { assertBookingBalanceAttendance } from '../services/bookings/bookingBalanceService.js';
import NightReport from '../models/NightReport.js';
import NightReportPhoto from '../models/NightReportPhoto.js';
import NightReportVenue from '../models/NightReportVenue.js';
import { deleteNightReportPhoto as removeNightReportFile } from '../services/nightReportStorageService.js';
import { createEcwidBatchRequest, type EcwidBatchRequestItem } from '../services/ecwidService.js';
import {
  BOOKING_PAYMENT_STATUSES,
  type BookingAttendanceStatus,
  type BookingPaymentStatus,
  type BookingStatus,
} from '../constants/bookings.js';
import { reconcileCounterInventory } from '../services/inventoryService.js';
import { normalizeBookingExtrasSnapshot as normalizeBookingExtras } from '../utils/bookingExtras.js';
import { validateCounterWalkInNotes } from '../services/walkInPaymentService.js';
import StaffFreeEntry from '../models/StaffFreeEntry.js';
import { reconcileStaffFreeAllowances, saveStaffFreeChanges } from '../services/staffFreeEntryService.js';
import { parseStaffFreeChanges } from '../services/staffFreeEntryDraft.js';

const REGISTRY_FORMAT = 'registry';
const DEFAULT_ATTENDANCE_STATUS: BookingAttendanceStatus = 'pending';
const CHECKIN_ALLOWED_STATUSES = new Set<BookingStatus>(['pending', 'confirmed', 'amended', 'completed']);

type BookingAttendanceExtras = {
  tshirts: number;
  cocktails: number;
  photos: number;
};

type AddonRefundDisposition = 'pending_external' | 'customer_declined' | 'already_refunded_external';

type AttendanceUpdateInput = {
  wristbandRevision?: number;
  bookingId: number;
  attendedTotal?: number;
  attendedExtras?: Partial<BookingAttendanceExtras>;
  addonRefundRequests?: Partial<BookingAttendanceExtras>;
  addonRefundDisposition?: AddonRefundDisposition;
  addonRefundReason?: string | null;
  markNoShowWhenAbsent?: boolean;
  attendedTshirtSizes?: Record<string, number>;
  paymentStatus?: BookingPaymentStatus;
};

type BookingAddonRefundAction = {
  id: string;
  status: 'pending' | 'completed' | 'declined';
  source: 'counter_checkin';
  platform: string;
  addonKey: keyof BookingAttendanceExtras;
  quantity: number;
  reason: string;
  counterId: number;
  bookingId: number;
  createdAt: string;
  createdBy: number;
  completedAt?: string;
  completedSource?: string;
  updatedAt: string;
};

const normalizeEcwidOrderId = (booking: Booking): string | null => {
  const rawOrderId = String(booking.platformOrderId ?? booking.platformBookingId ?? '').trim();
  if (!rawOrderId) {
    return null;
  }
  return rawOrderId.replace(/-\d+$/, '') || rawOrderId;
};

const scheduleEcwidDeliveredSync = (orderIds: string[]): void => {
  if (orderIds.length === 0) {
    return;
  }

  setImmediate(() => {
    const chunkSize = 500;
    const chunks: string[][] = [];
    for (let index = 0; index < orderIds.length; index += chunkSize) {
      chunks.push(orderIds.slice(index, index + chunkSize));
    }

    void Promise.allSettled(
      chunks.map((chunk, chunkIndex) => {
        const requests: EcwidBatchRequestItem[] = chunk.map((orderId, requestIndex) => ({
          id: `${chunkIndex + 1}-${requestIndex + 1}`,
          path: `/orders/${encodeURIComponent(orderId)}`,
          method: 'PUT',
          body: {
            fulfillmentStatus: 'DELIVERED',
          },
        }));
        return createEcwidBatchRequest(requests, {
          allowParallelMode: true,
          stopOnFirstFailure: false,
        });
      }),
    )
      .then((results) => {
        const failed = results.filter((entry) => entry.status === 'rejected');
        if (failed.length > 0) {
          logger.warn(
            `Ecwid delivered batch sync failed for ${failed.length}/${chunks.length} batch request(s)`,
          );
        }
      })
      .catch((error) => {
        logger.warn('Ecwid delivered batch sync failed during background processing', error);
      });
  });
};

function requireActorId(req: AuthenticatedRequest): number {
  const actorId = req.authContext?.id;
  if (!actorId) {
    throw new HttpError(401, 'Unauthorized');
  }
  return actorId;
}

function resolveFormat(req: AuthenticatedRequest): string {
  const body = (req.body ?? {}) as { format?: unknown };
  const raw =
    (req.query.format ?? req.query.view ?? (typeof body.format === 'string' ? body.format : '') ?? '').toString();
  return raw.toLowerCase();
}

function buildCounterColumns() {
  const attributes = Counter.getAttributes();
  return Object.entries(attributes).map(([key, attribute]) => ({
    header: key.charAt(0).toUpperCase() + key.slice(1),
    accessorKey: key,
    type: attribute.type instanceof DataType.DATE ? 'date' : 'text',
  }));
}

async function fetchTableCounters(where: Record<string, unknown> = {}, allowedProductTypeIds: number[] | null = null) {
  return Counter.findAll({
    where,
    include: [
      { model: User, as: 'manager', attributes: ['id', 'firstName', 'lastName'] },
      { model: User, as: 'createdByUser', attributes: ['id', 'firstName', 'lastName'] },
      { model: User, as: 'updatedByUser', attributes: ['id', 'firstName', 'lastName'] },
      {
        model: Product,
        as: 'product',
        attributes: ['id', 'name'],
        ...(allowedProductTypeIds === null
          ? {}
          : { where: { productTypeId: { [Op.in]: allowedProductTypeIds } }, required: true }),
      },
    ],
    order: [['date', 'DESC']],
  });
}

function parseBodyAsArray(payload: unknown): MetricInput[] {
  if (!Array.isArray(payload)) {
    throw new HttpError(400, 'Metrics payload must be an array');
  }

  return payload.map((item) => {
    const typed = item as Partial<MetricInput>;
    if (typeof typed.channelId !== 'number') {
      throw new HttpError(400, 'channelId is required for each metric');
    }
    if (typeof typed.kind !== 'string') {
      throw new HttpError(400, 'kind is required for each metric');
    }
    if (typeof typed.tallyType !== 'string') {
      throw new HttpError(400, 'tallyType is required for each metric');
    }
    if (typeof typed.qty !== 'number') {
      throw new HttpError(400, 'qty is required for each metric');
    }

    return {
      channelId: Number(typed.channelId),
      kind: typed.kind,
      addonId: typed.addonId == null ? null : Number(typed.addonId),
      tallyType: typed.tallyType,
      period: (typed.period ?? null) as MetricInput['period'],
      qty: Number(typed.qty),
    } satisfies MetricInput;
  });
}

function normalizeAttendedExtras(snapshot: unknown): BookingAttendanceExtras {
  if (!snapshot || typeof snapshot !== 'object') {
    return { tshirts: 0, cocktails: 0, photos: 0 };
  }
  return {
    tshirts: Math.max(0, Math.round(Number((snapshot as Record<string, unknown>).tshirts) || 0)),
    cocktails: Math.max(0, Math.round(Number((snapshot as Record<string, unknown>).cocktails) || 0)),
    photos: Math.max(0, Math.round(Number((snapshot as Record<string, unknown>).photos) || 0)),
  };
}

function clampInt(value: number, min: number, max: number): number {
  const rounded = Math.round(value);
  if (!Number.isFinite(rounded)) {
    return min;
  }
  return Math.min(Math.max(rounded, min), max);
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

function resolveCheckInAllowance(booking: Booking): number {
  return CHECKIN_ALLOWED_STATUSES.has(booking.status as BookingStatus) ? deriveBookingPartySize(booking) : 0;
}

function resolveAttendanceStatus(
  booking: Booking,
  attendedTotal: number,
  hasAttendedExtrasValue: boolean,
  options: { markNoShowWhenAbsent?: boolean } = {},
): BookingAttendanceStatus {
  const allowance = resolveCheckInAllowance(booking);
  if (allowance <= 0) {
    return DEFAULT_ATTENDANCE_STATUS;
  }
  const normalizedAttendedTotal = clampInt(attendedTotal, 0, allowance);
  if (normalizedAttendedTotal >= allowance) {
    return 'checked_in_full';
  }
  if (normalizedAttendedTotal > 0 || hasAttendedExtrasValue) {
    return 'checked_in_partial';
  }
  if (options.markNoShowWhenAbsent) {
    return 'no_show';
  }
  return DEFAULT_ATTENDANCE_STATUS;
}

function parseAttendanceUpdates(payload: unknown): AttendanceUpdateInput[] {
  if (payload === undefined || payload === null) {
    return [];
  }
  if (!Array.isArray(payload)) {
    throw new HttpError(400, 'attendanceUpdates must be an array');
  }
  if (payload.length > 500) {
    throw new HttpError(400, 'attendanceUpdates must contain at most 500 rows');
  }

  return payload.map((item) => {
    const typed = (item ?? {}) as {
      wristbandRevision?: unknown;
      bookingId?: unknown;
      attendedTotal?: unknown;
      attendedExtras?: unknown;
      addonRefundRequests?: unknown;
      addonRefundDisposition?: unknown;
      addonRefundReason?: unknown;
      markNoShowWhenAbsent?: unknown;
      attendedTshirtSizes?: unknown;
      paymentStatus?: unknown;
    };
    const bookingId = Number(typed.bookingId);
    if (!Number.isInteger(bookingId) || bookingId <= 0) {
      throw new HttpError(400, 'attendanceUpdates[].bookingId must be a positive integer');
    }

    const hasAttendedTotal = Object.prototype.hasOwnProperty.call(typed, 'attendedTotal');
    const hasAttendedExtras = Object.prototype.hasOwnProperty.call(typed, 'attendedExtras');
    if (!hasAttendedTotal && !hasAttendedExtras) {
      throw new HttpError(
        400,
        'Each attendance update must include attendedTotal or attendedExtras',
      );
    }

    const update: AttendanceUpdateInput = { bookingId };
    if(typed.wristbandRevision!==undefined){if(!Number.isSafeInteger(typed.wristbandRevision)||Number(typed.wristbandRevision)<1)throw new HttpError(400,'Use a valid wristband assignment revision.');update.wristbandRevision=Number(typed.wristbandRevision);}

    if (hasAttendedTotal) {
      const parsed = Number(typed.attendedTotal);
      if (!Number.isFinite(parsed)) {
        throw new HttpError(400, 'attendanceUpdates[].attendedTotal must be a number');
      }
      update.attendedTotal = parsed;
    }

    if (hasAttendedExtras) {
      if (!typed.attendedExtras || typeof typed.attendedExtras !== 'object') {
        throw new HttpError(400, 'attendanceUpdates[].attendedExtras must be an object');
      }
      const extrasInput = typed.attendedExtras as Record<string, unknown>;
      const nextExtras: Partial<BookingAttendanceExtras> = {};
      (['tshirts', 'cocktails', 'photos'] as const).forEach((key) => {
        if (!Object.prototype.hasOwnProperty.call(extrasInput, key)) {
          return;
        }
        const parsed = Number(extrasInput[key]);
        if (!Number.isFinite(parsed)) {
          throw new HttpError(400, `attendanceUpdates[].attendedExtras.${key} must be a number`);
        }
        nextExtras[key] = parsed;
      });
      update.attendedExtras = nextExtras;
    }

    if (Object.prototype.hasOwnProperty.call(typed, 'addonRefundRequests')) {
      if (!typed.addonRefundRequests || typeof typed.addonRefundRequests !== 'object') {
        throw new HttpError(400, 'attendanceUpdates[].addonRefundRequests must be an object');
      }
      const refundInput = typed.addonRefundRequests as Record<string, unknown>;
      const nextRefundRequests: Partial<BookingAttendanceExtras> = {};
      (['tshirts', 'cocktails', 'photos'] as const).forEach((key) => {
        if (!Object.prototype.hasOwnProperty.call(refundInput, key)) {
          return;
        }
        const parsed = Number(refundInput[key]);
        if (!Number.isFinite(parsed)) {
          throw new HttpError(400, `attendanceUpdates[].addonRefundRequests.${key} must be a number`);
        }
        nextRefundRequests[key] = parsed;
      });
      update.addonRefundRequests = nextRefundRequests;
    }

    if (Object.prototype.hasOwnProperty.call(typed, 'addonRefundDisposition')) {
      const disposition = String(typed.addonRefundDisposition ?? '').trim();
      if (!['pending_external', 'customer_declined', 'already_refunded_external'].includes(disposition)) {
        throw new HttpError(400, 'attendanceUpdates[].addonRefundDisposition is invalid');
      }
      update.addonRefundDisposition = disposition as AddonRefundDisposition;
    }

    if (Object.prototype.hasOwnProperty.call(typed, 'addonRefundReason')) {
      if (typed.addonRefundReason !== null && typed.addonRefundReason !== undefined && typeof typed.addonRefundReason !== 'string') {
        throw new HttpError(400, 'attendanceUpdates[].addonRefundReason must be a string');
      }
      update.addonRefundReason = typed.addonRefundReason == null ? null : typed.addonRefundReason.trim();
    }

    if (Object.prototype.hasOwnProperty.call(typed, 'markNoShowWhenAbsent')) {
      if (typeof typed.markNoShowWhenAbsent !== 'boolean') {
        throw new HttpError(400, 'attendanceUpdates[].markNoShowWhenAbsent must be a boolean');
      }
      update.markNoShowWhenAbsent = typed.markNoShowWhenAbsent;
    }

    if (Object.prototype.hasOwnProperty.call(typed, 'attendedTshirtSizes')) {
      if (!typed.attendedTshirtSizes || typeof typed.attendedTshirtSizes !== 'object' || Array.isArray(typed.attendedTshirtSizes)) throw new HttpError(400, 'attendanceUpdates[].attendedTshirtSizes must be an object');
      const sizes: Record<string, number> = {};
      for (const [rawSize, rawQuantity] of Object.entries(typed.attendedTshirtSizes as Record<string, unknown>)) {
        const size = rawSize.trim().toUpperCase(); const quantity = Number(rawQuantity);
        if (!size || !Number.isFinite(quantity) || quantity < 0) throw new HttpError(400, 'T-shirt size quantities must be non-negative numbers');
        sizes[size] = Math.round(quantity);
      }
      update.attendedTshirtSizes = sizes;
    }

    if (Object.prototype.hasOwnProperty.call(typed, 'paymentStatus')) {
      const paymentStatus = String(typed.paymentStatus ?? '').trim().toLowerCase();
      if (!BOOKING_PAYMENT_STATUSES.includes(paymentStatus as BookingPaymentStatus)) {
        throw new HttpError(400, 'attendanceUpdates[].paymentStatus is invalid');
      }
      update.paymentStatus = paymentStatus as BookingPaymentStatus;
    }

    return update;
  });
}

function normalizeAddonRefundActions(value: unknown): BookingAddonRefundAction[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value
    .map((entry): BookingAddonRefundAction | null => {
      if (!entry || typeof entry !== 'object') {
        return null;
      }
      const record = entry as Record<string, unknown>;
      const addonKey = String(record.addonKey ?? '').trim() as keyof BookingAttendanceExtras;
      if (!(['cocktails', 'tshirts', 'photos'] as string[]).includes(addonKey)) {
        return null;
      }
      const quantity = Math.max(0, Math.round(Number(record.quantity ?? 0) || 0));
      if (quantity <= 0) {
        return null;
      }
      const rawStatus = String(record.status ?? '').trim();
      const status = rawStatus === 'completed' || rawStatus === 'declined' ? rawStatus : 'pending';
      const counterId = Math.max(0, Math.round(Number(record.counterId ?? 0) || 0));
      const bookingId = Math.max(0, Math.round(Number(record.bookingId ?? 0) || 0));
      const id =
        String(record.id ?? '').trim() ||
        `counter-${counterId || 'unknown'}-booking-${bookingId || 'unknown'}-${addonKey}`;
      const now = new Date().toISOString();
      return {
        id,
        status,
        source: 'counter_checkin',
        platform: String(record.platform ?? '').trim(),
        addonKey,
        quantity,
        reason: String(record.reason ?? '').trim(),
        counterId,
        bookingId,
        createdAt: String(record.createdAt ?? '').trim() || now,
        createdBy: Math.max(0, Math.round(Number(record.createdBy ?? 0) || 0)),
        updatedAt: String(record.updatedAt ?? '').trim() || now,
      };
    })
    .filter((entry): entry is BookingAddonRefundAction => entry !== null);
}

function removeRefundedAddonsFromSnapshot(
  booking: Booking,
  requests: Partial<BookingAttendanceExtras>,
): Record<string, number> {
  const snapshot =
    booking.addonsSnapshot && typeof booking.addonsSnapshot === 'object'
      ? { ...(booking.addonsSnapshot as Record<string, unknown>) }
      : {};
  const extras = normalizeBookingExtras(snapshot);
  const consumedByKey: Record<string, number> = {};

  (['tshirts', 'cocktails', 'photos'] as const).forEach((key) => {
    const requested = Math.max(0, Math.round(Number(requests[key] ?? 0) || 0));
    if (requested <= 0) {
      return;
    }
    const current = Math.max(0, Math.round(Number(extras[key]) || 0));
    const consumed = Math.min(current, requested);
    if (consumed <= 0) {
      return;
    }
    extras[key] = Math.max(current - consumed, 0);
    consumedByKey[key] = consumed;
  });

  if (Object.keys(consumedByKey).length > 0) {
    snapshot.extras = extras;
    booking.addonsSnapshot = snapshot;
  }

  return consumedByKey;
}

function applyExternalAddonRefundRequests(
  booking: Booking,
  update: AttendanceUpdateInput,
  actorId: number,
  counterId: number,
): void {
  if (booking.platform === 'ecwid' || !update.addonRefundRequests) {
    return;
  }
  const purchasedExtras = normalizeBookingExtras(booking.addonsSnapshot ?? undefined);
  const existingActions = normalizeAddonRefundActions(booking.addonRefundActions);
  const actionById = new Map(existingActions.map((entry) => [entry.id, entry] as const));
  const nowIso = new Date().toISOString();
  const disposition = update.addonRefundDisposition ?? 'pending_external';
  const actionStatus: BookingAddonRefundAction['status'] =
    disposition === 'customer_declined'
      ? 'declined'
      : disposition === 'already_refunded_external'
        ? 'completed'
        : 'pending';
  const completedAt =
    disposition === 'already_refunded_external'
      ? {
          completedAt: nowIso,
          completedSource: 'manual_external_refund',
        }
      : {};
  let changed = false;

  (['cocktails', 'tshirts', 'photos'] as const).forEach((key) => {
    const requested = Math.max(0, Math.round(Number(update.addonRefundRequests?.[key] ?? 0) || 0));
    if (requested <= 0) {
      return;
    }
    const purchased = Math.max(0, Math.round(Number(purchasedExtras[key]) || 0));
    const quantity = Math.min(requested, purchased);
    if (quantity <= 0) {
      return;
    }
    const actionId = `counter-${counterId}-booking-${booking.id}-${key}`;
    const existing = actionById.get(actionId);
    const reason =
      update.addonRefundReason ||
      (disposition === 'customer_declined'
        ? 'Add-on was not served at check-in; customer declined the refund.'
        : disposition === 'already_refunded_external'
          ? 'Add-on was not served at check-in; refund was already handled externally.'
          : 'Add-on was not served at check-in; refund must be handled in the external platform.');
    actionById.set(actionId, {
      ...(existing ?? {
        id: actionId,
        source: 'counter_checkin' as const,
        platform: booking.platform,
        addonKey: key,
        counterId,
        bookingId: booking.id,
        createdAt: nowIso,
        createdBy: actorId,
      }),
      status: existing?.status === 'completed' ? 'completed' : actionStatus,
      quantity,
      reason,
      ...completedAt,
      updatedAt: nowIso,
    });
    changed = true;
  });

  if (changed) {
    if (disposition === 'already_refunded_external') {
      removeRefundedAddonsFromSnapshot(booking, update.addonRefundRequests);
    }
    booking.addonRefundActions = Array.from(actionById.values());
  }
}

async function applyBookingAttendanceUpdate(
  booking: Booking,
  update: AttendanceUpdateInput,
  actorId: number,
  counterId: number,
): Promise<void> {
  const allowance = resolveCheckInAllowance(booking);

  const currentAttended = Number(booking.attendedTotal ?? 0);
  let nextAttendedTotal = Number.isFinite(currentAttended) ? Math.max(0, Math.round(currentAttended)) : 0;
  if (update.attendedTotal !== undefined) {
    nextAttendedTotal = clampInt(Number(update.attendedTotal), 0, allowance);
  } else {
    nextAttendedTotal = clampInt(nextAttendedTotal, 0, allowance);
  }

  const balanceStatus = await assertBookingBalanceAttendance(booking, nextAttendedTotal);
  const purchasedExtras = normalizeBookingExtras(booking.addonsSnapshot ?? undefined);
  const nextAttendedExtras = normalizeAttendedExtras(booking.attendedAddonsSnapshot ?? undefined);
  if (update.attendedExtras) {
    (['tshirts', 'cocktails', 'photos'] as const).forEach((key) => {
      if (!Object.prototype.hasOwnProperty.call(update.attendedExtras as object, key)) {
        return;
      }
      const parsed = Number(update.attendedExtras?.[key]);
      if (!Number.isFinite(parsed)) {
        throw new HttpError(400, `attendedExtras.${key} must be a number`);
      }
      const purchased = Math.max(0, Math.round(Number(purchasedExtras[key]) || 0));
      nextAttendedExtras[key] = clampInt(parsed, 0, purchased);
    });
  }
  if (update.attendedTshirtSizes) {
    const allocated = Object.values(update.attendedTshirtSizes).reduce((sum, quantity) => sum + quantity, 0);
    const purchased = Math.max(0, Math.round(Number(purchasedExtras.tshirts) || 0));
    if (allocated > purchased) throw new HttpError(400, 'Allocated T-shirt sizes cannot exceed purchased T-shirts');
    nextAttendedExtras.tshirts = allocated;
    booking.attendedTshirtSizes = allocated > 0 ? update.attendedTshirtSizes : null;
  }

  booking.attendedTotal = nextAttendedTotal;
  const hasAttendedExtrasValue =
    nextAttendedExtras.tshirts > 0 ||
    nextAttendedExtras.cocktails > 0 ||
    nextAttendedExtras.photos > 0;
  booking.attendedAddonsSnapshot = hasAttendedExtrasValue ? nextAttendedExtras : null;
  const nextAttendanceStatus = resolveAttendanceStatus(booking, nextAttendedTotal, hasAttendedExtrasValue, {
    markNoShowWhenAbsent: Boolean(update.markNoShowWhenAbsent),
  });
  booking.attendanceStatus = nextAttendanceStatus;

  const hasAttendance = nextAttendanceStatus === 'checked_in_full' || nextAttendanceStatus === 'checked_in_partial';
  booking.checkedInAt = hasAttendance ? new Date() : null;
  booking.checkedInBy = hasAttendance ? (actorId ?? booking.checkedInBy ?? null) : null;
  if (balanceStatus) {
    booking.paymentStatus = balanceStatus;
  } else if (update.paymentStatus) {
    booking.paymentStatus = update.paymentStatus;
  }
  booking.updatedBy = actorId;
  applyExternalAddonRefundRequests(booking, update, actorId, counterId);

  await saveBookingAttendanceWithRoute(booking,actorId,update.wristbandRevision);
}

function handleError(res: Response, error: unknown): void {
  if (error instanceof HttpError) {
    const payload: Record<string, unknown> = { message: error.message };
    if (error.details !== undefined) {
      payload.details = error.details;
    }
    res.status(error.status).json(payload);
    return;
  }

  logger.error('Counter controller error', error);
  res.status(500).json({ message: 'Internal server error' });
}

async function requireCounterSetupAccess(req: AuthenticatedRequest, body: { counterId?: number; productId?: number | null }) {
  if (body.productId != null) await requireProductAccess(req, body.productId);
  if (body.counterId != null) {
    if (!Number.isSafeInteger(body.counterId) || body.counterId < 1) throw new HttpError(400, 'Invalid counter ID.');
    const existing = await Counter.findByPk(body.counterId, { attributes: ['id', 'productId'] });
    if (!existing) throw new HttpError(404, 'Counter not found.');
    if (existing.productId != null) await requireProductAccess(req, existing.productId);
  }
}

export const createOrLoadCounter = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const format = resolveFormat(req);
  try {
    const context = getVerifiedMcpWriteContext(req, 'counters.create_or_load');
    if (context) {
      await requireCounterSetupAccess(req, { productId: req.body?.productId });
      const result = await CounterRegistryService.createReviewedCounter({ date: req.body?.date, userId: req.body?.userId, productId: req.body?.productId, departureTime: req.body?.departureTime, notes: req.body?.notes }, requireActorId(req), { context, sourceHash: req.body?.expectedSourceHash, reason: req.body?.reason });
      res.status(200).json(result);
      return;
    }
  } catch (error) { handleError(res, error); return; }

  if (format !== REGISTRY_FORMAT) {
    try {
      if (req.body?.productId != null) await requireProductAccess(req, Number(req.body.productId));
      const actorId = requireActorId(req);
      const payload = await CounterRegistryService.findOrCreateCounter({ date: req.body?.date,
        userId: req.body?.userId ?? actorId, productId: req.body?.productId,
        departureTime: req.body?.departureTime, notes: req.body?.notes }, actorId);
      res.status(201).json([payload.counter]);
    } catch (error) {
      const message = (error as { message?: string }).message ?? 'Failed to create counter';
      res.status(500).json([{ message }]);
    }
    return;
  }

  try {
    const actorId = requireActorId(req);
    const body = (req.body ?? {}) as {
      date?: string;
      counterId?: number;
      departureTime?: string | null;
      userId?: number;
      productId?: number | null;
      notes?: string | null;
    };

    await requireCounterSetupAccess(req, body);
    const payload = await CounterRegistryService.findOrCreateCounter(
      {
        date: body.date ?? '',
        departureTime: body.departureTime,
        counterId: body.counterId,
        userId: body.userId ?? actorId,
        productId: body.productId ?? null,
        notes: body.notes ?? null,
      },
      actorId,
    );

    res.status(200).json(payload);
  } catch (error) {
    handleError(res, error);
  }
};

export const previewCounterCreation = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    await requireCounterSetupAccess(req, { productId: req.body?.productId });
    res.setHeader('Cache-Control', 'private, no-store');
    res.json(await CounterRegistryService.readCounterCreationReview({ date: req.body?.date, userId: req.body?.userId, productId: req.body?.productId, departureTime: req.body?.departureTime, notes: req.body?.notes }));
  } catch (error) { handleError(res, error); }
};

export const getCounterDepartures = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (typeof req.query.date !== 'string' || typeof req.query.productId !== 'string' || !/^[1-9]\d*$/.test(req.query.productId)) {
      throw new HttpError(400, 'A counter date and product are required.');
    }
    const productId = Number(req.query.productId);
    if (!Number.isSafeInteger(productId)) throw new HttpError(400, 'Invalid product ID.');
    await requireProductAccess(req, productId);
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(await getCounterDepartureOptions(req.query.date, productId));
  } catch (error) { handleError(res, error); }
};

export const getCounterByDate = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const format = resolveFormat(req);

  if (format !== REGISTRY_FORMAT) {
    try {
      const where: Record<string, unknown> = {};
      if (typeof req.query.date === 'string' && req.query.date.trim()) {
        where.date = req.query.date;
      }
      const data = await fetchTableCounters(where, await getAllowedProductTypeIds(req));
      res.status(200).json([{ data, columns: buildCounterColumns() }]);
    } catch (error) {
      const message = (error as { message?: string }).message ?? 'Failed to fetch counters';
      res.status(500).json([{ message }]);
    }
    return;
  }

  try {
    const date = req.query.date;
    if (typeof date !== 'string') {
      throw new HttpError(400, 'date query parameter is required');
    }

    const productIdParam = req.query.productId;
    let productId: number | null | undefined = undefined;
    if (productIdParam !== undefined) {
      if (Array.isArray(productIdParam)) {
        throw new HttpError(400, 'productId query parameter must be a single value');
      }
      if (typeof productIdParam !== 'string') {
        throw new HttpError(400, 'productId query parameter must be a single value');
      }
      const trimmed = productIdParam.trim();
      if (trimmed === '' || trimmed.toLowerCase() === 'null') {
        productId = null;
      } else {
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed) || parsed <= 0) {
          throw new HttpError(400, 'Invalid productId');
        }
        productId = parsed;
      }
    }

    if (productId != null) await requireProductAccess(req, productId);
    const time = req.query.departureTime;
    if (time !== undefined && typeof time !== 'string') throw new HttpError(400, 'departureTime must be a single value.');
    const payload = await CounterRegistryService.getCounterByDate(date, productId, time);
    if (payload.counter.productId != null) await requireProductAccess(req, payload.counter.productId);
    res.status(200).json(payload);
  } catch (error) {
    handleError(res, error);
  }
};

export const getCounterById = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const format = resolveFormat(req);

  if (format !== REGISTRY_FORMAT) {
    try {
      const { id } = req.params;
      const data = await Counter.findByPk(id, {
        include: [
          { model: User, as: 'manager', attributes: ['id', 'firstName', 'lastName'] },
          { model: User, as: 'createdByUser', attributes: ['id', 'firstName', 'lastName'] },
          { model: User, as: 'updatedByUser', attributes: ['id', 'firstName', 'lastName'] },
        ],
      });

      if (!data) {
        res.status(404).json([{ message: 'Counter not found' }]);
        return;
      }

      if (data.productId != null) await requireProductAccess(req, data.productId);

      res.status(200).json([{ data, columns: buildCounterColumns() }]);
    } catch (error) {
      const message = (error as { message?: string }).message ?? 'Failed to fetch counter';
      res.status(500).json([{ message }]);
    }
    return;
  }

  try {
    const counterId = Number(req.params.id);
    if (!Number.isInteger(counterId) || counterId <= 0) {
      throw new HttpError(400, 'Invalid counter id');
    }

    const scopedCounter = await Counter.findByPk(counterId, { attributes: ['id', 'productId'] });
    if (!scopedCounter) throw new HttpError(404, 'Counter not found');
    if (scopedCounter.productId != null) await requireProductAccess(req, scopedCounter.productId);

    const payload = await CounterRegistryService.getCounterById(counterId);
    res.status(200).json(payload);
  } catch (error) {
    handleError(res, error);
  }
};

export const getCounterSnapshot = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const counterId = Number(req.params.id);
    if (!Number.isSafeInteger(counterId) || counterId <= 0) throw new HttpError(400, 'Invalid counter id');
    // The route runs requireCounterProductScope before this read-only service.
    res.setHeader('Cache-Control', 'private, no-store');
    res.status(200).json(await CounterRegistryService.readCounterSnapshot(counterId));
  } catch (error) { handleError(res, error); }
};

export const updateCounter = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  const format = resolveFormat(req);

  if (format !== REGISTRY_FORMAT) {
    try {
      const { id } = req.params;
      const existing = await Counter.findByPk(id);
      if (!existing) throw new HttpError(404, 'Counter not found');
      if (existing.productId != null) await requireProductAccess(req, existing.productId);
      if (req.body?.productId != null) await requireProductAccess(req, Number(req.body.productId));
      if (['date', 'productId', 'departureTime', 'departureTimeZone'].some(key =>
        req.body?.[key] !== undefined && req.body[key] !== existing.get(key))) {
        throw new HttpError(409, 'A saved counter keeps its date, product and departure.');
      }
      const payload = await CounterRegistryService.updateCounterMetadata(existing.id,
        { notes: req.body?.notes, userId: req.body?.userId, status: req.body?.status }, requireActorId(req));
      res.status(200).json([payload.counter]);
    } catch (error) {
      const message = (error as { message?: string }).message ?? 'Failed to update counter';
      res.status(500).json([{ message }]);
    }
    return;
  }

  try {
    const actorId = requireActorId(req);
    const counterId = Number(req.params.id);
    if (!Number.isInteger(counterId) || counterId <= 0) {
      throw new HttpError(400, 'Invalid counter id');
    }

    const body = (req.body ?? {}) as { status?: string; notes?: string | null };

    const payload = await CounterRegistryService.updateCounterMetadata(counterId, body, actorId);
    res.status(200).json(payload);
  } catch (error) {
    handleError(res, error);
  }
};

export const deleteCounter = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    const { id } = req.params;
    const counterId = Number(id);
    if (!Number.isInteger(counterId) || counterId <= 0) {
      throw new HttpError(400, 'Invalid counter id');
    }

    const scopedCounter = await Counter.findByPk(counterId, { attributes: ['id', 'productId'] });
    if (!scopedCounter) throw new HttpError(404, 'Counter not found');
    if (scopedCounter.productId != null) await requireProductAccess(req, scopedCounter.productId);

    const actorId = req.authContext?.id ?? null;

    if (await StaffFreeEntry.count({ where: { counterId } })) {
      throw new HttpError(409, 'This counter has staff free-entry history and cannot be deleted. Correct an entry through Staff free entry to preserve the audit trail.');
    }

    const counter = await Counter.findByPk(counterId, {
      attributes: ['id', 'date', 'productId', 'departureTime', 'departureTimeZone'],
    });
    if (!counter) {
      res.status(404).json([{ message: 'Counter not found' }]);
      return;
    }
    if (counter.productId != null) await requireProductAccess(req, counter.productId);

    const sequelize = Counter.sequelize;
    if (!sequelize) {
      throw new HttpError(500, 'Database connection is not available');
    }

    const reports = await NightReport.findAll({
      where: { counterId },
      include: [{ model: NightReportPhoto, as: 'photos', attributes: ['id', 'storagePath'] }],
    });
    const reportIds = reports.map((report) => report.id);
    const photoStoragePaths = reports.flatMap((report) =>
      (report.photos ?? []).map((photo) => photo.storagePath),
    );

    let deleted = 0;
    await sequelize.transaction(async (transaction) => {
      await Booking.update(
        {
          attendedTotal: null,
          attendanceStatus: DEFAULT_ATTENDANCE_STATUS,
          attendedAddonsSnapshot: null,
          checkedInAt: null,
          checkedInBy: null,
          updatedBy: actorId,
        },
        {
          where: counterBookingWhere(counter),
          transaction,
        },
      );

      if (reportIds.length > 0) {
        await NightReportVenue.destroy({ where: { reportId: reportIds }, transaction });
        await NightReportPhoto.destroy({ where: { reportId: reportIds }, transaction });
        await NightReport.destroy({ where: { id: reportIds }, transaction });
      }
      await CounterChannelMetric.destroy({ where: { counterId }, transaction });
      await CounterUser.destroy({ where: { counterId }, transaction });
      await CounterProduct.destroy({ where: { counterId }, transaction });
      deleted = await Counter.destroy({ where: { id: counterId }, transaction });
    });

    if (!deleted) {
      res.status(404).json([{ message: 'Counter not found' }]);
      return;
    }

    await Promise.all(
      photoStoragePaths.map((storagePath) =>
        removeNightReportFile(storagePath).catch((error) => {
          logger.warn(`Failed to remove night report photo at ${storagePath}`, error);
        }),
      ),
    );

    res.status(204).send();
  } catch (error) {
    handleError(res, error);
  }
};

export const upsertCounterSetup = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  if (resolveFormat(req) !== REGISTRY_FORMAT) {
    res.status(400).json({ message: 'Counter setup updates require registry format' });
    return;
  }

  try {
    const actorId = requireActorId(req);
    const body = (req.body ?? {}) as {
      date?: string;
      counterId?: number;
      departureTime?: string | null;
      userId?: number;
      productId?: number | null;
      notes?: string | null;
      staffIds?: number[];
      status?: string;
    };

    if (!body.date || typeof body.date !== 'string') {
      throw new HttpError(400, 'date is required');
    }

    await requireCounterSetupAccess(req, body);

    const userId = Number(body.userId ?? actorId);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new HttpError(400, 'Invalid manager id');
    }

    let payload: CounterRegistryPayload = await CounterRegistryService.findOrCreateCounter(
      {
        date: body.date,
        departureTime: body.departureTime,
        counterId: body.counterId,
        userId,
        productId: body.productId ?? null,
        notes: body.notes ?? null,
      },
      actorId,
    );

    const counterId = payload.counter?.id ?? null;
    if (!counterId) {
      throw new HttpError(404, 'Counter not found after setup');
    }

    if (Array.isArray(body.staffIds)) {
      payload = await CounterRegistryService.updateCounterStaff(counterId, body.staffIds, actorId);
    }

    if (body.status) {
      payload = await CounterRegistryService.updateCounterMetadata(
        counterId,
        { status: body.status },
        actorId,
      );
    }

    res.status(200).json(payload);
  } catch (error) {
    handleError(res, error);
  }
};

export const updateCounterStaff = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (resolveFormat(req) !== REGISTRY_FORMAT) {
      throw new HttpError(400, 'Counter staff updates require registry format');
    }

    const actorId = requireActorId(req);
    const counterId = Number(req.params.id);
    if (!Number.isInteger(counterId) || counterId <= 0) {
      throw new HttpError(400, 'Invalid counter id');
    }

    const rawIds = Array.isArray(req.body?.userIds) ? (req.body.userIds as unknown[]) : [];
    const userIds = rawIds.map((value) => {
      const parsed = Number(value);
      if (!Number.isInteger(parsed) || parsed <= 0) {
        throw new HttpError(400, 'userIds must contain positive integers');
      }
      return parsed;
    });

    const payload = await CounterRegistryService.updateCounterStaff(counterId, userIds, actorId);
    res.status(200).json(payload);
  } catch (error) {
    handleError(res, error);
  }
};

export const commitCounterRegistry = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (resolveFormat(req) !== REGISTRY_FORMAT) {
      throw new HttpError(400, 'Counter registry commit requires registry format');
    }

    const actorId = requireActorId(req);
    const counterId = Number(req.params.id);
    if (!Number.isInteger(counterId) || counterId <= 0) {
      throw new HttpError(400, 'Invalid counter id');
    }

    const body = (req.body ?? {}) as {
      metrics?: unknown;
      status?: string;
      notes?: string | null;
      staffFreeChanges?: unknown;
    };

    const staffFreeChanges = parseStaffFreeChanges(body.staffFreeChanges, req.authContext?.roleSlug);
    body.notes = await validateCounterWalkInNotes(body.notes);

    if (body.metrics !== undefined) {
      const rows = parseBodyAsArray(body.metrics);
      await CounterRegistryService.upsertMetrics(counterId, rows, actorId, body.notes);
    }

    // Save current Walk-In prices before applying the staff allowance rules, but defer
    // final status until every staff addition/removal has been accepted.
    if (await saveStaffPaidTickets(counterId, body.notes, actorId, req.authContext?.roleSlug)) body.notes = undefined;
    if (staffFreeChanges) {
      if (body.notes !== undefined) await CounterRegistryService.updateCounterMetadata(counterId, { notes: body.notes }, actorId);
      await saveStaffFreeChanges(counterId, staffFreeChanges, actorId);
      body.notes = undefined;
    }

    const metadataUpdates: { status?: string; notes?: string | null } = {};
    if (body.status) {
      metadataUpdates.status = body.status;
    }
    if (body.notes !== undefined) {
      metadataUpdates.notes = body.notes ?? null;
    }

    let payload;
    if (Object.keys(metadataUpdates).length > 0) {
      payload = await CounterRegistryService.updateCounterMetadata(counterId, metadataUpdates, actorId);
    } else {
      payload = await CounterRegistryService.getCounterById(counterId);
    }

    await reconcileStaffFreeAllowances(counterId, actorId);
    payload = await CounterRegistryService.getCounterById(counterId);
    res.status(200).json(payload);
  } catch (error) {
    handleError(res, error);
  }
};

export const finalizeCounterReservations = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (resolveFormat(req) !== REGISTRY_FORMAT) {
      throw new HttpError(400, 'Counter finalization requires registry format');
    }

    const actorId = requireActorId(req);
    const counterId = Number(req.params.id);
    if (!Number.isInteger(counterId) || counterId <= 0) {
      throw new HttpError(400, 'Invalid counter id');
    }

    const body = (req.body ?? {}) as {
      attendanceUpdates?: unknown;
      metrics?: unknown;
      status?: string;
      notes?: string | null;
      staffFreeChanges?: unknown;
    };

    const staffFreeChanges = parseStaffFreeChanges(body.staffFreeChanges, req.authContext?.roleSlug);
    body.notes = await validateCounterWalkInNotes(body.notes);

    const departureCounter = await Counter.findByPk(counterId);
    if (!departureCounter) throw new HttpError(404, 'Counter not found');
    const attendanceUpdates = parseAttendanceUpdates(body.attendanceUpdates);
    const shouldSyncEcwidDelivered = String(body.status ?? '').trim().toLowerCase() === 'final';
    const ecwidOrdersToDeliver = new Set<string>();
    if (attendanceUpdates.length > 0) {
      const bookingIds = Array.from(new Set(attendanceUpdates.map((row) => row.bookingId)));
      const bookings = await Booking.findAll({
        where: counterBookingWhere(departureCounter, { id: { [Op.in]: bookingIds } }),
      });
      if (bookings.length !== bookingIds.length) throw new HttpError(409, 'One or more bookings do not belong to this counter departure. No check-ins were saved.');
      const bookingById = new Map<number, Booking>();
      bookings.forEach((booking) => bookingById.set(Number(booking.id), booking));

      for (const update of attendanceUpdates) {
        const booking = bookingById.get(update.bookingId);
        if (!booking) {
          throw new HttpError(404, `Booking ${update.bookingId} not found`);
        }
        const currentAttendanceStatus = String(booking.attendanceStatus ?? '')
          .trim()
          .toLowerCase();
        const wasPendingAttendance = currentAttendanceStatus === DEFAULT_ATTENDANCE_STATUS;
        if (shouldSyncEcwidDelivered && booking.platform === 'ecwid' && wasPendingAttendance) {
          const orderId = normalizeEcwidOrderId(booking);
          if (orderId) {
            ecwidOrdersToDeliver.add(orderId);
          }
        }
        await applyBookingAttendanceUpdate(booking, update, actorId, counterId);
      }
    }

    if (body.metrics !== undefined || attendanceUpdates.length > 0) {
      const rows = body.metrics !== undefined ? parseBodyAsArray(body.metrics) : [];
      await CounterRegistryService.upsertMetrics(counterId, rows, actorId, body.notes);
    }

    // Save current Walk-In prices before applying the staff allowance rules, but defer
    // final status until every staff addition/removal has been accepted.
    if (await saveStaffPaidTickets(counterId, body.notes, actorId, req.authContext?.roleSlug)) body.notes = undefined;
    if (staffFreeChanges) {
      if (body.notes !== undefined) await CounterRegistryService.updateCounterMetadata(counterId, { notes: body.notes }, actorId);
      await saveStaffFreeChanges(counterId, staffFreeChanges, actorId);
      body.notes = undefined;
    }

    const metadataUpdates: { status?: string; notes?: string | null } = {};
    if (body.status) {
      metadataUpdates.status = body.status;
    }
    if (body.notes !== undefined) {
      metadataUpdates.notes = body.notes ?? null;
    }

    const payload =
      Object.keys(metadataUpdates).length > 0
        ? await CounterRegistryService.updateCounterMetadata(counterId, metadataUpdates, actorId)
        : await CounterRegistryService.getCounterById(counterId);

    if (attendanceUpdates.length > 0) {
      const counter = await Counter.findByPk(counterId);
      const database = Counter.sequelize;
      if (counter?.status === 'final' && database) await database.transaction(transaction => reconcileCounterInventory(counter, actorId, transaction));
    }

    if (shouldSyncEcwidDelivered) {
      scheduleEcwidDeliveredSync(Array.from(ecwidOrdersToDeliver));
    }
    await reconcileStaffFreeAllowances(counterId, actorId);
    res.status(200).json(await CounterRegistryService.getCounterById(counterId));
  } catch (error) {
    handleError(res, error);
  }
};

export const upsertCounterMetrics = async (req: AuthenticatedRequest, res: Response): Promise<void> => {
  try {
    if (resolveFormat(req) !== REGISTRY_FORMAT) {
      throw new HttpError(400, 'Counter metrics updates require registry format');
    }

    const actorId = requireActorId(req);
    const counterId = Number(req.params.id);
    if (!Number.isInteger(counterId) || counterId <= 0) {
      throw new HttpError(400, 'Invalid counter id');
    }

    const rows = parseBodyAsArray(req.body);
    const result = await CounterRegistryService.upsertMetrics(counterId, rows, actorId);
    await reconcileStaffFreeAllowances(counterId, actorId);
    res.status(200).json(result);
  } catch (error) {
    handleError(res, error);
  }
};


