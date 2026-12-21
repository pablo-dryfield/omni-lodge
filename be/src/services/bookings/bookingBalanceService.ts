import { bookingMatchesCounterDeparture } from '../counterDepartureScope.js';
import { createHash, randomUUID } from "node:crypto";
import { QueryTypes, type Transaction } from "sequelize";
import type Stripe from "stripe";
import sequelize from "../../config/database.js";
import Booking from "../../models/Booking.js";
import Counter from "../../models/Counter.js";
import AuditLog from "../../models/AuditLog.js";
import HttpError from "../../errors/HttpError.js";
import { getStorefrontStripeClient } from "../../finance/services/stripeClient.js";
import { getConfigValue, refreshConfigCacheKeys } from "../configService.js";
import {
  balanceFingerprint,
  minor,
  money,
  quoteBalance,
} from "./bookingBalancePolicy.js";

export type BalanceCollection = {
  id: string;
  booking_id: string;
  counter_id: number | null;
  kind: "card" | "cash" | "linked_booking";
  status:
    | "creating"
    | "pending"
    | "paid"
    | "expired"
    | "cancelled"
    | "unknown"
    | "refunded";
  amount: string;
  fee_amount: string;
  currency: string;
  guest_quantity: number;
  attendance_end: number | null;
  request_hash: string;
  checkout_session_id: string | null;
  checkout_url: string | null;
  payment_intent_id: string | null;
  charge_id: string | null;
  linked_booking_id: string | null;
  stripe_mode: "test" | "live" | null;
  snapshot: Record<string, unknown>;
  failure_reason: string | null;
  created_by: number;
  created_at: string;
  paid_at: string | null;
  last_verified_at: string | null;
};
export type BalanceInput = {
  counterId: number;
  targetGuests: number;
  requestId?: string;
  quoteHash?: string;
  priorCash?: { guests: number; amount: number; currency: string };
};
const query = <T extends object>(
  sql: string,
  replacements: Record<string, unknown> = {},
  transaction?: Transaction,
) =>
  sequelize.query<T>(sql, {
    replacements,
    type: QueryTypes.SELECT,
    transaction,
    logging: false,
  });
const hash = (x: unknown) =>
  createHash("sha256").update(JSON.stringify(x)).digest("hex");
const requestHash = (bookingId: number, input: BalanceInput) =>
  hash({
    bookingId,
    counterId: input.counterId,
    targetGuests: input.targetGuests,
  });
const mode = () => (process.env.NODE_ENV === "production" ? "live" : "test");
const object = (x: unknown): Record<string, unknown> =>
  x && typeof x === "object" && !Array.isArray(x)
    ? (x as Record<string, unknown>)
    : {};
const uuid = (x: unknown) => {
  if (
    typeof x !== "string" ||
    !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(x)
  )
    throw new HttpError(400, "A payment request ID is required.");
  return x;
};
const idOf = (x: unknown): string | null =>
  typeof x === "string"
    ? x
    : typeof object(x).id === "string"
      ? String(object(x).id)
      : null;

export async function balancePolicy() {
  await refreshConfigCacheKeys([
    "BOOKING_BALANCE_CARD_ENABLED",
    "BOOKING_BALANCE_CARD_FEE_PERCENT",
    "BOOKING_BALANCE_CARD_FEE_FIXED_PLN",
    "BOOKING_BALANCE_CHECKOUT_MINUTES",
    "BOOKING_BALANCE_PUBLIC_ORIGIN",
    "STRIPE_SECRET_KEY",
    "STRIPE_TEST_SECRET_KEY",
  ]);
  return {
    enabled: getConfigValue("BOOKING_BALANCE_CARD_ENABLED") === true,
    percent: Number(getConfigValue("BOOKING_BALANCE_CARD_FEE_PERCENT") ?? 0),
    fixed: Number(getConfigValue("BOOKING_BALANCE_CARD_FEE_FIXED_PLN") ?? 0),
    minutes: Number(getConfigValue("BOOKING_BALANCE_CHECKOUT_MINUTES") ?? 30),
    origin: String(
      getConfigValue("BOOKING_BALANCE_PUBLIC_ORIGIN") ??
        "https://omni-lodge.com",
    ).replace(/\/$/, ""),
  };
}
export async function balanceRows(
  bookingId: number,
  transaction?: Transaction,
) {
  return query<BalanceCollection>(
    "SELECT * FROM booking_balance_collections WHERE booking_id=:bookingId ORDER BY created_at,id",
    { bookingId },
    transaction,
  );
}
export async function bookingBalanceHistory(bookingId: number) {
  const collections = await balanceRows(bookingId);
  const booking = await Booking.findByPk(bookingId);
  const external = booking ? await recordedXperienceDeposit(booking) : null;
  const received = collections.filter(r => ['paid','refunded'].includes(r.status)).reduce((n,r) =>
    n + Math.max(0, minor(r.amount) + minor(r.fee_amount) - minor(object(r.snapshot.receipt).refundedAmount ?? 0)), 0);
  return {
    bookingId,
    collections: collections.map(safeRow),
    paymentSummary: { externalDeposit: external?.deposit ?? null, receivedHere: money(received),
      recordedCustomerPayments: external ? money(received + minor(external.deposit)) : null,
      externalFullValue: external?.fullValue ?? null },
  };
}
/** Use the explicit resale-email amounts, never infer a deposit from a commission or expected balance. */
export async function recordedXperienceDeposit(booking: Booking, transaction?: Transaction) {
  if (booking.platform !== 'xperiencepoland' || booking.currency !== 'PLN') return null;
  const [event] = await query<{id:string;event_payload: Record<string,unknown>}>(`SELECT id,event_payload FROM booking_events
    WHERE booking_id=:id AND event_payload->>'xperienceEmailKind'='resale_booking'
    ORDER BY occurred_at DESC NULLS LAST,ingested_at DESC,id DESC LIMIT 1`, {id:Number(booking.id)}, transaction);
  if (!event) return null;
  const p = event.event_payload;
  const values = [p.depositAmount,p.cashToCollectAmount,p.externalFullValueAmount ?? p.fullValueAmount];
  if (values.some(v => typeof v !== 'number' || !Number.isFinite(v) || v < 0)) return null;
  const [deposit,balance,full] = values.map(minor);
  if (Math.abs(deposit + balance - full) > 1 || balance !== minor(booking.baseAmount ?? booking.priceNet)) return null;
  return {deposit:money(deposit),fullValue:money(full),sourceEventId:String(event.id)};
}
const coverage = (rows: BalanceCollection[]) =>
  rows
    .filter((r) => r.status === "paid")
    .reduce(
      (sum, r) => ({
        amount: sum.amount + minor(r.amount),
        guests: sum.guests + Number(r.guest_quantity),
      }),
      { amount: 0, guests: 0 },
    );

export function savedCash(counter: Counter, bookingId: number) {
  const start = "-- CASH-SNAPSHOT START --",
    end = "-- CASH-SNAPSHOT END --",
    notes = String(counter.notes ?? "");
  if (!notes.includes(start)) return { guests: 0, amount: 0, currency: "PLN" };
  const from = notes.indexOf(start) + start.length,
    to = notes.indexOf(end, from);
  let data: Record<string, unknown>;
  try {
    if (to < 0) throw new Error();
    data = object(JSON.parse(notes.slice(from, to)));
  } catch {
    throw new HttpError(
      409,
      "Save the counter to repair its cash snapshot before collecting a card balance.",
    );
  }
  let guests = 0,
    amount = 0;
  for (const channel of Object.values(object(data.channels)))
    for (const raw of Array.isArray(object(channel).tickets)
      ? (object(channel).tickets as unknown[])
      : []) {
      const ticket = object(raw);
      if (ticket.key !== `booking-cash:xperiencepoland:${bookingId}`) continue;
      for (const value of Array.isArray(ticket.currencies)
        ? ticket.currencies
        : []) {
        const row = object(value);
        if (row.currency !== "PLN")
          throw new HttpError(
            409,
            "The saved cash currency does not match this PLN booking.",
          );
        guests += Number(row.people ?? 0);
        amount += minor(row.cash ?? 0);
      }
    }
  return { guests, amount: money(amount), currency: "PLN" };
}
async function context(
  bookingId: number,
  input: BalanceInput,
  transaction?: Transaction,
  allowReview = false,
) {
  if (!Number.isSafeInteger(input.counterId) || input.counterId < 1)
    throw new HttpError(400, "A counter is required.");
  // This is the same counter-before-booking lock order used by reservation saves.
  const counter = await Counter.findByPk(input.counterId, {
    transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  const booking = await Booking.findByPk(bookingId, {
    transaction,
    ...(transaction ? { lock: transaction.LOCK.UPDATE } : {}),
  });
  if (!counter || !booking)
    throw new HttpError(404, "Booking or counter not found.");
  if (
    booking.platform !== "xperiencepoland" ||
    counter.productId !== booking.productId ||
    !bookingMatchesCounterDeparture(counter, booking)
  )
    throw new HttpError(
      409,
      "This Xperience booking does not belong to the selected counter.",
    );
  const merged = await query<{ primary_booking_id: string }>(
    "SELECT primary_booking_id FROM booking_merges WHERE source_booking_id=:bookingId",
    { bookingId },
    transaction,
  );
  if (merged.length)
    throw new HttpError(
      409,
      `Use the merged booking #${merged[0].primary_booking_id}.`,
    );
  const rows = await balanceRows(bookingId, transaction);
  if (
    !rows.length &&
    !String(booking.paymentMethod ?? "")
      .toLowerCase()
      .includes("cash on arrival")
  )
    throw new HttpError(
      409,
      "This booking has no Xperience cash-on-arrival balance.",
    );
  const fingerprint = balanceFingerprint(booking);
  const review = rows.some(r => r.status === "refunded" || r.snapshot.reconciliationRequired === true ||
    (["paid", "creating", "pending", "unknown"].includes(r.status) && r.snapshot.fingerprint !== fingerprint));
  const blockedReason = review ? "Review the changed booking or linked refund before collecting another payment." : null;
  if (blockedReason && !allowReview) throw new HttpError(409, blockedReason);
  const cash = savedCash(counter, bookingId),
    draft = input.priorCash;
  if (draft) {
    if (
      draft.currency !== "PLN" ||
      !Number.isSafeInteger(draft.guests) ||
      draft.guests < 0 ||
      draft.guests > Number(booking.partySizeTotal) ||
      !Number.isFinite(draft.amount) ||
      draft.amount < 0
    )
      throw new HttpError(400, "The previous cash collection is invalid.");
    if (draft.guests > cash.guests) {
      cash.guests = draft.guests;
      cash.amount = draft.amount;
    } else if (
      draft.guests === cash.guests &&
      Math.abs(minor(draft.amount) - minor(cash.amount)) > 1
    )
      throw new HttpError(
        409,
        "The saved cash collection changed. Refresh the counter before continuing.",
      );
  }
  const paid = coverage(rows),
    cashRows = rows.filter((r) => r.kind === "cash" && r.status === "paid");
  const knownCash = {
    guests: cashRows.reduce((n, r) => n + Number(r.guest_quantity), 0),
    amount: cashRows.reduce((n, r) => n + minor(r.amount), 0),
  };
  const deltaGuests = Math.max(0, cash.guests - knownCash.guests),
    deltaAmount = Math.max(0, minor(cash.amount) - knownCash.amount);
  if (deltaGuests === 0 && deltaAmount > 1)
    throw new HttpError(409, "The previous cash amount needs reconciliation.");
  if (deltaGuests > 0) {
    const expected = Math.round(
      (minor(booking.baseAmount ?? booking.priceNet) * deltaGuests) /
        Number(booking.partySizeTotal),
    );
    if (Math.abs(deltaAmount - expected) > deltaGuests)
      throw new HttpError(
        409,
        "The previous cash amount does not match its ticket quantity.",
      );
  }
  const totalPaid = {
    guests: paid.guests + deltaGuests,
    amount: paid.amount + deltaAmount,
  };
  if (!review && Number(booking.attendedTotal ?? 0) > totalPaid.guests)
    throw new HttpError(
      409,
      "Earlier check-ins have no recorded payment coverage. Save or reconcile their cash collection first.",
    );
  return {
    booking,
    counter,
    rows,
    fingerprint,
    paid: totalPaid,
    deltaGuests,
    deltaAmount,
    blockedReason,
  };
}
const safeRow = (r: BalanceCollection) => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  amount: Number(r.amount),
  fee: Number(r.fee_amount),
  total: Number(r.amount) + Number(r.fee_amount),
  currency: r.currency,
  guestQuantity: Number(r.guest_quantity),
  checkoutUrl: r.checkout_url,
  paidAt: r.paid_at,
  linkedBookingId: r.linked_booking_id ? Number(r.linked_booking_id) : null,
  receipt: r.snapshot.receipt ?? null,
  error: r.failure_reason,
});
async function output(bookingId: number, input: BalanceInput) {
  const policy = await balancePolicy(),
    c = await context(bookingId, input, undefined, true);
  const pending = c.rows.find(r => ["creating", "pending", "unknown"].includes(r.status));
  const blockedReason = c.blockedReason ?? (pending && pending.attendance_end !== input.targetGuests
    ? `The pending card payment is for ${pending.attendance_end} guests. Cancel it before changing the check-in quantity.` : null);
  const safePaid = c.blockedReason ? { guests: 0, amount: 0 } : c.paid;
  const cash = quoteBalance(c.booking, safePaid, input.targetGuests, {
      percent: 0,
      fixed: 0,
    }),
    card = quoteBalance(c.booking, safePaid, input.targetGuests, policy);
  const quoteHash = hash({
    fingerprint: c.fingerprint,
    target: input.targetGuests,
    counter: input.counterId,
    paid: c.paid,
    percent: policy.percent,
    fixed: policy.fixed,
  });
  const cashRows = c.rows.filter(
    (r) => r.kind === "cash" && r.status === "paid",
  );
  return {
    bookingId,
    blockedReason,
    cardEnabled: policy.enabled,
    cash,
    card,
    quoteHash,
    paymentStatus: c.booking.paymentStatus,
    active:
      c.rows
        .filter((r) => ["creating", "pending", "unknown"].includes(r.status))
        .map(r => ({ ...safeRow(r), checkoutUrl: blockedReason ? null : r.checkout_url }))[0] ?? null,
    history: c.rows.map(safeRow),
    cashCollected: {
      guests: cashRows.reduce((n, r) => n + Number(r.guest_quantity), 0),
      amount: cashRows.reduce((n, r) => n + Number(r.amount), 0),
      currency: "PLN",
    },
    canCheckIn: !blockedReason && c.paid.guests >= input.targetGuests,
  };
}
export const bookingBalanceQuote = output;

async function importPriorCash(
  c: Awaited<ReturnType<typeof context>>,
  actorId: number,
  transaction: Transaction,
) {
  if (!c.deltaGuests) return;
  const id = randomUUID();
  await query(
    `INSERT INTO booking_balance_collections(id,booking_id,counter_id,kind,status,amount,currency,guest_quantity,request_hash,snapshot,created_by,paid_at) VALUES(:id,:booking,:counter,'cash','paid',:amount,'PLN',:guests,:hash,CAST(:snapshot AS jsonb),:actor,now()) RETURNING id`,
    {
      id,
      booking: c.booking.id,
      counter: c.counter.id,
      amount: money(c.deltaAmount),
      guests: c.deltaGuests,
      hash: hash({ id }),
      snapshot: JSON.stringify({
        fingerprint: c.fingerprint,
        source: "staff-confirmed counter cash",
        counterRevision: c.counter.updatedAt,
      }),
      actor: actorId,
    },
    transaction,
  );
}
async function markPayment(booking: Booking, transaction: Transaction) {
  const paid = coverage(await balanceRows(Number(booking.id), transaction));
  const status =
    paid.guests >= Number(booking.partySizeTotal) &&
    paid.amount >= minor(booking.baseAmount ?? booking.priceNet)
      ? "paid"
      : paid.amount > 0
        ? "partial"
        : "unpaid";
  if (booking.paymentStatus !== status)
    await booking.update({ paymentStatus: status }, { transaction });
}

export async function collectBookingCash(
  bookingId: number,
  input: BalanceInput,
  actorId: number,
) {
  const requestId = uuid(input.requestId);
  await sequelize.transaction(async (transaction) => {
    const c = await context(bookingId, input, transaction);
    const [existing] = await query<BalanceCollection>(
      "SELECT * FROM booking_balance_collections WHERE id=:id",
      { id: requestId },
      transaction,
    );
    if (existing) {
      if (
        Number(existing.booking_id) !== bookingId ||
        existing.kind !== "cash" ||
        existing.request_hash !== requestHash(bookingId, input)
      )
        throw new HttpError(
          409,
          "This payment request was already used with different details.",
        );
      return;
    }
    if (
      c.rows.some((r) => ["creating", "pending", "unknown"].includes(r.status))
    )
      throw new HttpError(
        409,
        "Cancel or verify the pending card payment before recording cash.",
      );
    const policy = await balancePolicy();
    const quoteHash = hash({
      fingerprint: c.fingerprint,
      target: input.targetGuests,
      counter: input.counterId,
      paid: c.paid,
      percent: policy.percent,
      fixed: policy.fixed,
    });
    if (input.quoteHash !== quoteHash)
      throw new HttpError(
        409,
        "The payment amount changed. Refresh before collecting cash.",
      );
    await importPriorCash(c, actorId, transaction);
    const quote = quoteBalance(c.booking, c.paid, input.targetGuests, {
      percent: 0,
      fixed: 0,
    });
    if (quote.guestQuantity)
      await query(
        `INSERT INTO booking_balance_collections(id,booking_id,counter_id,kind,status,amount,currency,guest_quantity,attendance_end,request_hash,snapshot,created_by,paid_at) VALUES(:id,:booking,:counter,'cash','paid',:amount,'PLN',:guests,:target,:hash,CAST(:snapshot AS jsonb),:actor,now()) RETURNING id`,
        {
          id: requestId,
          booking: bookingId,
          counter: input.counterId,
          amount: quote.amount,
          guests: quote.guestQuantity,
          target: input.targetGuests,
          hash: requestHash(bookingId, input),
          snapshot: JSON.stringify({
            fingerprint: c.fingerprint,
            source: "staff cash confirmation",
          }),
          actor: actorId,
        },
        transaction,
      );
    await markPayment(c.booking, transaction);
    await AuditLog.create(
      {
        actorId,
        action: "booking.balance.cash",
        entity: "booking",
        entityId: String(bookingId),
        metaJson: {
          collectionId: requestId,
          amount: quote.amount,
          guests: quote.guestQuantity,
          counterId: input.counterId,
        },
      },
      { transaction },
    );
  });
  return output(bookingId, { ...input, priorCash: undefined });
}

export async function createBookingCardPayment(
  bookingId: number,
  input: BalanceInput,
  actorId: number,
) {
  const policy = await balancePolicy();
  if (!policy.enabled)
    throw new HttpError(
      503,
      "New card balance payments are disabled in Control Panel.",
    );
  const requestId = uuid(input.requestId);
  const row = await sequelize.transaction(async (transaction) => {
    const c = await context(bookingId, input, transaction);
    const [previous] = await query<BalanceCollection>(
      "SELECT * FROM booking_balance_collections WHERE id=:id",
      { id: requestId },
      transaction,
    );
    if (previous) {
      if (
        Number(previous.booking_id) !== bookingId ||
        previous.kind !== "card" ||
        previous.request_hash !== requestHash(bookingId, input)
      )
        throw new HttpError(
          409,
          "This payment request was already used with different details.",
        );
      return previous;
    }
    const quote = quoteBalance(c.booking, c.paid, input.targetGuests, policy);
    const quoteHash = hash({
      fingerprint: c.fingerprint,
      target: input.targetGuests,
      counter: input.counterId,
      paid: c.paid,
      percent: policy.percent,
      fixed: policy.fixed,
    });
    if (input.quoteHash !== quoteHash)
      throw new HttpError(
        409,
        "The payment amount changed. Refresh before creating the payment link.",
      );
    const active = c.rows.find((r) =>
      ["creating", "pending", "unknown"].includes(r.status),
    );
    if (active) {
      if (active.attendance_end !== input.targetGuests)
        throw new HttpError(
          409,
          "Another card payment is pending for this booking. Open or cancel it first.",
        );
      return active;
    }
    await importPriorCash(c, actorId, transaction);
    await markPayment(c.booking, transaction);
    if (!quote.guestQuantity) {
      await markPayment(c.booking, transaction);
      return null;
    }
    const [created] = await query<BalanceCollection>(
      `INSERT INTO booking_balance_collections(id,booking_id,counter_id,kind,status,amount,fee_amount,currency,guest_quantity,attendance_end,request_hash,stripe_mode,snapshot,created_by) VALUES(:id,:booking,:counter,'card','creating',:amount,:fee,'PLN',:guests,:target,:hash,:mode,CAST(:snapshot AS jsonb),:actor) RETURNING *`,
      {
        id: requestId,
        booking: bookingId,
        counter: input.counterId,
        amount: quote.amount,
        fee: quote.fee,
        guests: quote.guestQuantity,
        target: input.targetGuests,
        hash: requestHash(bookingId, input),
        mode: mode(),
        snapshot: JSON.stringify({
          fingerprint: c.fingerprint,
          feePercent: policy.percent,
          feeFixed: policy.fixed,
          bookingReference: c.booking.platformBookingId,
          checkoutExpiresAt:
            Math.floor(Date.now() / 1000) + Math.min(1440 * 60, Math.max(35 * 60, policy.minutes * 60)),
          checkoutOrigin: policy.origin,
        }),
        actor: actorId,
      },
      transaction,
    );
    return created;
  });
  if (row && !row.checkout_session_id) await createCheckout(row, policy);
  return output(bookingId, { ...input, priorCash: undefined });
}

async function createCheckout(
  row: BalanceCollection,
  policy: Awaited<ReturnType<typeof balancePolicy>>,
) {
  if (row.stripe_mode !== mode())
    throw new HttpError(
      409,
      "This payment belongs to a different Stripe environment.",
    );
  if (Date.now() - new Date(row.created_at).getTime() > 23 * 3600000)
    throw new HttpError(
      409,
      "This unconfirmed payment link needs manual reconciliation before it can be replaced.",
    );
  const metadata = {
    bookingBalanceId: row.id,
    bookingId: String(row.booking_id),
  };
  const expiresAt = Number(row.snapshot.checkoutExpiresAt),
    origin = String(row.snapshot.checkoutOrigin ?? "");
  if (
    !Number.isSafeInteger(expiresAt) ||
    !/^https:\/\/[A-Za-z0-9.-]+(?::[0-9]{1,5})?$|^http:\/\/localhost(?::[0-9]{1,5})?$/.test(
      origin,
    )
  )
    throw new HttpError(
      409,
      "This payment is missing its original checkout parameters and needs reconciliation.",
    );
  try {
    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] = [
      {
        price_data: {
          currency: "pln",
          unit_amount: minor(row.amount),
          product_data: {
            name: `Pub crawl balance · ${String(row.snapshot.bookingReference ?? row.booking_id)}`,
          },
        },
        quantity: 1,
      },
    ];
    if (minor(row.fee_amount) > 0)
      lineItems.push({
        price_data: {
          currency: "pln",
          unit_amount: minor(row.fee_amount),
          product_data: { name: "Card payment fee" },
        },
        quantity: 1,
      });
    const session = await getStorefrontStripeClient().checkout.sessions.create(
      {
        mode: "payment",
        payment_method_types: ["card"],
        client_reference_id: row.id,
        line_items: lineItems,
        metadata,
        payment_intent_data: { metadata },
        success_url: `${origin}/api/booking-balance-payments/result?reference=${row.id}`,
        cancel_url: `${origin}/api/booking-balance-payments/result?reference=${row.id}&cancelled=1`,
        expires_at: expiresAt,
      },
      { idempotencyKey: `booking-balance-${row.id}` },
    );
    if (!session.url || new URL(session.url).hostname !== "checkout.stripe.com")
      throw new Error("Stripe payment link unavailable");
    await query(
      `UPDATE booking_balance_collections SET checkout_session_id=:session,checkout_url=:url,status=CASE WHEN status IN('creating','unknown') THEN 'pending' ELSE status END,failure_reason=NULL,updated_at=now() WHERE id=:id AND (checkout_session_id IS NULL OR checkout_session_id=:session) RETURNING id`,
      { id: row.id, session: session.id, url: session.url },
    );
  } catch {
    await query(
      "UPDATE booking_balance_collections SET failure_reason='Stripe payment link creation could not be confirmed. Retry this same payment request.',updated_at=now() WHERE id=:id AND status IN('creating','unknown') RETURNING id",
      { id: row.id },
    );
    throw new HttpError(
      502,
      "The payment link could not be confirmed. Retry this payment; a second link will not be created.",
    );
  }
}

export async function verifyBookingBalancePayment(
  collectionId: string,
  trustedSessionId?: string,
) {
  uuid(collectionId);
  const [row] = await query<BalanceCollection>(
    "SELECT * FROM booking_balance_collections WHERE id=:id",
    { id: collectionId },
  );
  if (!row || row.kind !== "card")
    throw new HttpError(404, "Card balance payment not found.");
  const sessionId = row.checkout_session_id ?? trustedSessionId;
  if (!sessionId) return;
  if (row.stripe_mode !== mode())
    throw new HttpError(
      409,
      "This payment belongs to a different Stripe environment.",
    );
  await balancePolicy();
  const session = await getStorefrontStripeClient().checkout.sessions.retrieve(
    sessionId,
    { expand: ["payment_intent.latest_charge.balance_transaction"] },
  );
  const expected = minor(row.amount) + minor(row.fee_amount);
  if (
    session.metadata?.bookingBalanceId !== row.id ||
    session.metadata?.bookingId !== String(row.booking_id) ||
    session.client_reference_id !== row.id ||
    session.mode !== "payment" ||
    session.amount_total !== expected ||
    session.currency !== "pln" ||
    session.livemode !== (mode() === "live")
  )
    throw new HttpError(
      409,
      "The Stripe payment does not match this booking balance.",
    );
  const intent =
    typeof session.payment_intent === "string"
      ? await getStorefrontStripeClient().paymentIntents.retrieve(session.payment_intent, { expand: ["latest_charge.balance_transaction"] })
      : session.payment_intent;
  const charge =
    intent && typeof intent.latest_charge === "object"
      ? intent.latest_charge
      : null;
  if (session.payment_status === "paid") {
    if (
      !intent ||
      intent.status !== "succeeded" ||
      intent.livemode !== (mode() === "live") ||
      intent.amount_received !== expected ||
      intent.currency !== "pln" ||
      intent.metadata.bookingBalanceId !== row.id ||
      !charge ||
      !charge.paid ||
      !charge.captured ||
      charge.currency !== "pln" ||
      charge.amount !== expected ||
      charge.amount_captured !== expected ||
      idOf(charge.payment_intent) !== intent.id ||
      charge.livemode !== (mode() === "live")
    )
      throw new HttpError(
        409,
        "Stripe has not yet verified the full card payment.",
      );
    const refunded = charge.amount_refunded > 0;
    await sequelize.transaction(async (transaction) => {
      const booking = await Booking.findByPk(Number(row.booking_id), {
        transaction,
        lock: transaction.LOCK.UPDATE,
      });
      if (!booking) throw new HttpError(404, "Booking not found.");
      const [current] = await query<BalanceCollection>(
        "SELECT * FROM booking_balance_collections WHERE id=:id FOR UPDATE",
        { id: row.id },
        transaction,
      );
      const changed =
        current.snapshot.fingerprint !== balanceFingerprint(booking);
      const receipt = {
        paymentIntentId: intent.id,
        chargeId: charge.id,
        amount: money(expected),
        refundedAmount: money(charge.amount_refunded),
        processingFee: typeof charge.balance_transaction === "object" && charge.balance_transaction ? money(charge.balance_transaction.fee) : null,
        processingFeeCurrency: typeof charge.balance_transaction === "object" && charge.balance_transaction ? charge.balance_transaction.currency.toUpperCase() : null,
        brand: charge.payment_method_details?.card?.brand ?? null,
        last4: charge.payment_method_details?.card?.last4 ?? null,
        paidAt: new Date(charge.created * 1000).toISOString(),
      };
      await query(
        `UPDATE booking_balance_collections SET status=:status,checkout_session_id=:session,payment_intent_id=:intent,charge_id=:charge,snapshot=CAST(:snapshot AS jsonb),paid_at=COALESCE(paid_at,:paid),last_verified_at=now(),updated_at=now(),failure_reason=:error WHERE id=:id RETURNING id`,
        {
          id: row.id,
          status: refunded ? "refunded" : "paid",
          session: session.id,
          intent: intent.id,
          charge: charge.id,
          snapshot: JSON.stringify({
            ...current.snapshot,
            receipt,
            reconciliationRequired: changed,
          }),
          paid: receipt.paidAt,
          error: changed
            ? "The booking amount or guest quantity changed after this payment was prepared. Review the receipt before collecting more."
            : null,
        },
        transaction,
      );
      await markPayment(booking, transaction);
      if ((current.status !== "paid" && !refunded) || (refunded && current.status !== "refunded"))
        await AuditLog.create(
          {
            actorId: null,
            action: refunded ? "booking.balance.card.refunded" : "booking.balance.card.verified",
            entity: "booking",
            entityId: String(booking.id),
            metaJson: {
              collectionId: row.id,
              amount: Number(row.amount),
              fee: Number(row.fee_amount),
              paymentIntentId: intent.id,
            },
          },
          { transaction },
        );
    });
  } else {
    await query(
      `UPDATE booking_balance_collections SET status=CASE WHEN :expired THEN 'expired' ELSE 'pending' END,last_verified_at=now(),updated_at=now() WHERE id=:id AND status IN('creating','pending','unknown') RETURNING id`,
      {
        id: row.id,
        expired:
          session.status === "expired" &&
          (!intent || intent.status === "canceled"),
      },
    );
  }
}

export async function refreshBookingBalance(
  bookingId: number,
  input: BalanceInput,
) {
  for (const row of await balanceRows(bookingId))
    if (row.kind === "linked_booking") {
      await (await import("./bookingMergeService.js")).verifyLinkedBookingPayment(row);
    } else if (
      row.kind === "card" &&
      ["creating", "pending", "unknown", "paid", "refunded"].includes(row.status)
    ) {
      if (!row.checkout_session_id)
        await createCheckout(row, await balancePolicy());
      await verifyBookingBalancePayment(row.id);
    }
  return output(bookingId, input);
}
export async function cancelBookingBalanceCard(
  bookingId: number,
  input: BalanceInput,
  actorId: number | null = null,
) {
  await balancePolicy();
  for (const row of await balanceRows(bookingId))
    if (
      row.kind === "card" &&
      ["creating", "pending", "unknown"].includes(row.status)
    ) {
      if (!row.checkout_session_id)
        await createCheckout(row, await balancePolicy());
      const [current] = await query<BalanceCollection>(
        "SELECT * FROM booking_balance_collections WHERE id=:id",
        { id: row.id },
      );
      let session =
        await getStorefrontStripeClient().checkout.sessions.retrieve(
          current.checkout_session_id!,
        );
      if (session.payment_status === "paid") {
        await verifyBookingBalancePayment(row.id);
        throw new HttpError(
          409,
          "This card payment has already been received. Refresh before collecting cash.",
        );
      }
      if (session.status === "open")
        session = await getStorefrontStripeClient().checkout.sessions.expire(
          session.id,
        );
      if (session.status !== "expired")
        throw new HttpError(
          409,
          "Stripe is still processing this payment. Wait and refresh before collecting cash.",
        );
      const intentId = idOf(session.payment_intent);
      if (intentId) {
        let intent =
          await getStorefrontStripeClient().paymentIntents.retrieve(intentId);
        if (
          [
            "requires_payment_method",
            "requires_confirmation",
            "requires_action",
          ].includes(intent.status)
        )
          intent =
            await getStorefrontStripeClient().paymentIntents.cancel(intentId);
        if (intent.status !== "canceled")
          throw new HttpError(
            409,
            "Stripe has not confirmed cancellation. Refresh before collecting cash.",
          );
      }
      const cancelled = await query(
        "UPDATE booking_balance_collections SET status='cancelled',last_verified_at=now(),updated_at=now() WHERE id=:id AND status IN('creating','pending','unknown','expired') RETURNING id",
        { id: row.id },
      );
      if (cancelled.length) await AuditLog.create({ actorId, action: "booking.balance.card.cancelled", entity: "booking", entityId: String(bookingId), metaJson: {collectionId: row.id} });
    }
  return output(bookingId, input);
}
export async function assertBookingBalanceAttendance(
  booking: Booking,
  target: number,
  transaction?: Transaction,
): Promise<"paid" | "partial" | "unpaid" | undefined> {
  if (!["xperiencepoland", "omnilodge"].includes(booking.platform)) return;
  const merged = await query<{ primary_booking_id: string }>(
    "SELECT primary_booking_id FROM booking_merges WHERE source_booking_id=:id",
    { id: Number(booking.id) }, transaction,
  );
  if (merged.length) throw new HttpError(409, `Use the merged booking #${merged[0].primary_booking_id}.`);
  if (booking.platform !== "xperiencepoland") return;
  const rows = await balanceRows(Number(booking.id), transaction);
  if (!rows.length) return;
  const paid = coverage(rows);
  if (target > Number(booking.attendedTotal ?? 0)) {
    if (rows.some(r => r.status === "refunded" || r.snapshot.reconciliationRequired === true ||
      (r.status === "paid" && r.snapshot.fingerprint !== balanceFingerprint(booking))))
      throw new HttpError(409, "Review the changed booking or refunded payment before checking in more guests.");
    if (paid.guests < target) throw new HttpError(409,
      "Verify the outstanding booking payment before checking these guests in.");
  }
  return paid.guests >= Number(booking.partySizeTotal) && paid.amount >= minor(booking.baseAmount ?? booking.priceNet)
    ? "paid" : paid.amount > 0 ? "partial" : "unpaid";
}
export async function balanceResult(reference: string) {
  const [row] = await query<BalanceCollection>(
    "SELECT * FROM booking_balance_collections WHERE id=:id",
    { id: uuid(reference) },
  );
  return {
    paid: row?.status === "paid",
    processing: row && ["creating", "pending", "unknown"].includes(row.status),
  };
}
export async function handleBookingBalanceStripeEvent(
  event: Stripe.Event,
): Promise<boolean> {
  const value = object(event.data.object),
    metadata = object(value.metadata),
    metadataId = metadata.bookingBalanceId;
  let row: BalanceCollection | undefined;
  if (
    typeof metadataId === "string" &&
    /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(metadataId)
  ) {
    [row] = await query<BalanceCollection>(
      "SELECT * FROM booking_balance_collections WHERE id=:id AND kind IN('card','linked_booking')",
      { id: metadataId },
    );
  }
  if (!row) {
    const intent =
      value.object === "payment_intent"
        ? idOf(value)
        : idOf(value.payment_intent);
    if (intent)
      [row] = await query<BalanceCollection>(
        "SELECT * FROM booking_balance_collections WHERE payment_intent_id=:intent AND kind IN('card','linked_booking')",
        { intent },
      );
  }
  if (!row) return false;
  if (row.kind === "linked_booking") {
    await (await import("./bookingMergeService.js")).verifyLinkedBookingPayment(row);
    return true;
  }
  await verifyBookingBalancePayment(
    row.id,
    value.object === "checkout.session"
      ? (idOf(value) ?? undefined)
      : undefined,
  );
  return true;
}
export async function reconcileBookingBalancePayments() {
  if (process.env.DISABLE_BACKGROUND_JOBS === "true")
    return { checked: 0, errors: 0 };
  await refreshConfigCacheKeys([
    "BOOKING_BALANCE_SYNC_BATCH_SIZE",
    "BOOKING_BALANCE_RECEIPT_REFRESH_HOURS",
  ]);
  const rows = await query<BalanceCollection>(
    `SELECT * FROM booking_balance_collections WHERE kind IN('card','linked_booking') AND (status IN('creating','pending','unknown') OR (status='paid' AND (last_verified_at IS NULL OR last_verified_at<now()-make_interval(hours=>:hours)))) ORDER BY last_verified_at NULLS FIRST,created_at,id LIMIT :limit`,
    {
      hours: Number(getConfigValue("BOOKING_BALANCE_RECEIPT_REFRESH_HOURS")),
      limit: Number(getConfigValue("BOOKING_BALANCE_SYNC_BATCH_SIZE")),
    },
  );
  const policy = await balancePolicy();
  let checked = 0,
    errors = 0;
  for (const row of rows) {
    try {
      if (row.kind === "linked_booking") {
        await (await import("./bookingMergeService.js")).verifyLinkedBookingPayment(row);
      } else {
        if (!row.checkout_session_id) await createCheckout(row, policy);
        await verifyBookingBalancePayment(row.id);
      }
      checked++;
    } catch (e) {
      errors++;
      await query(
        `UPDATE booking_balance_collections SET last_verified_at=now(),failure_reason=:error,updated_at=now() WHERE id=:id RETURNING id`,
        {
          id: row.id,
          error:
            e instanceof HttpError
              ? e.message
              : "Stripe verification was unavailable. Refresh before collecting another payment.",
        },
      );
    }
  }
  return { checked, errors };
}
