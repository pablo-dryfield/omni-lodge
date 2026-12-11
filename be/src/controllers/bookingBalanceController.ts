import type { NextFunction, Response } from "express";
import type { AuthenticatedRequest } from "../types/AuthenticatedRequest.js";
import HttpError from "../errors/HttpError.js";
import { bookingMergeHistory, previewBookingMerge, mergeBookings } from '../services/bookings/bookingMergeService.js';
import {
  bookingBalanceQuote,
  collectBookingCash,
  createBookingCardPayment,
  refreshBookingBalance,
  cancelBookingBalanceCard,
  bookingBalanceHistory,
  type BalanceInput,
} from "../services/bookings/bookingBalanceService.js";
const idOf = (req: AuthenticatedRequest) => {
  const id = Number(req.params.bookingId);
  if (!Number.isSafeInteger(id) || id < 1)
    throw new HttpError(400, "A valid booking is required.");
  return id;
};
const inputOf = (req: AuthenticatedRequest): BalanceInput => {
  const raw = req.body ?? {},
    counterId = typeof raw.counterId === "number" ? raw.counterId : NaN,
    targetGuests = typeof raw.targetGuests === "number" ? raw.targetGuests : NaN;
  if (
    !Number.isSafeInteger(counterId) ||
    counterId < 1 ||
    !Number.isSafeInteger(targetGuests) ||
    targetGuests < 1
  )
    throw new HttpError(400, "Choose a counter and a valid check-in quantity.");
  return {
    counterId,
    targetGuests,
    requestId: raw.requestId,
    quoteHash: raw.quoteHash,
    ...(raw.priorCash ? { priorCash: raw.priorCash } : {}),
  };
};
type Handler = (
  req: AuthenticatedRequest,
  res: Response,
  next: NextFunction,
) => void;
const action =
  (fn: (req: AuthenticatedRequest) => Promise<unknown>): Handler =>
  (req, res, next) => {
    res.setHeader("Cache-Control", "private, no-store");
    void fn(req)
      .then((data) => res.json(data))
      .catch(next);
  };
export const quoteBookingBalance = action((req) =>
  bookingBalanceQuote(idOf(req), inputOf(req)),
);
export const receiveBookingCash = action((req) =>
  collectBookingCash(idOf(req), inputOf(req), req.authContext!.id),
);
export const startBookingCardPayment = action((req) =>
  createBookingCardPayment(idOf(req), inputOf(req), req.authContext!.id),
);
export const checkBookingBalance = action((req) =>
  refreshBookingBalance(idOf(req), inputOf(req)),
);
export const cancelBookingCardPayment = action((req) =>
  cancelBookingBalanceCard(idOf(req), inputOf(req), req.authContext!.id),
);
export const listBookingBalanceHistory = action((req) =>
  bookingBalanceHistory(idOf(req)),
);
const sourceId = (req: AuthenticatedRequest) => {
  const value = req.body?.sourceBookingId;
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 1) throw new HttpError(400, 'Enter a valid replacement booking ID.');
  return value;
};
export const previewMerge = action(req => previewBookingMerge(idOf(req), sourceId(req)));
export const applyMerge = action(req => mergeBookings(idOf(req), sourceId(req), req.body.fingerprint,
  req.body.reason, req.body.identityConfirmed, req.authContext!.id));
export const mergeHistory = action(req => bookingMergeHistory(idOf(req)));
