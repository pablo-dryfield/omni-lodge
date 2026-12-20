import type { Request, Response } from 'express';
import HttpError from '../errors/HttpError.js';
import { getGygProductList, getGygProductDetails, getGygPricingCategories, getGygAddons, getGygCertificationAddons, recordGygNotification } from '../services/getYourGuideFeatureService.js';
import {
  fetchGetYourGuideBooking,
  getGetYourGuideAvailabilities,
  ingestGetYourGuidePayload,
} from '../services/getYourGuideIntegrationService.js';

type BodyParams = Record<string, unknown>;
type GygBookingTicket = {
  category: 'COLLECTIVE';
  ticketCode: string;
  ticketCodeType: 'QR_CODE';
};

const normalizeParam = (value: unknown): string | null => {
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
};

const respondWithError = (res: Response, error: unknown): void => {
  const message = error instanceof HttpError ? error.message : 'Internal supplier API error';
  const details = error instanceof HttpError ? error.details : null;
  const responseBody: Record<string, unknown> = {};
  const explicitErrorCode =
    details && typeof details === 'object' && !Array.isArray(details) && typeof (details as { errorCode?: unknown }).errorCode === 'string'
      ? String((details as { errorCode?: unknown }).errorCode)
      : null;
  const lowerMessage = message.toLowerCase();
  const inferredErrorCode =
    explicitErrorCode ??
    (lowerMessage.includes('ticket category')
      ? 'INVALID_TICKET_CATEGORY'
      : lowerMessage.includes('participants')
        ? 'INVALID_PARTICIPANTS_CONFIGURATION'
        : lowerMessage.includes('product')
          ? 'INVALID_PRODUCT'
          : lowerMessage.includes('availability')
            ? 'NO_AVAILABILITY'
            : 'INTERNAL_SYSTEM_FAILURE');

  responseBody.errorCode = inferredErrorCode;
  responseBody.errorMessage = message;

  if (details && typeof details === 'object' && !Array.isArray(details)) {
    for (const key of ['ticketCategory', 'participantsConfiguration', 'groupConfiguration', 'productId']) {
      const value = (details as Record<string, unknown>)[key];
      if (value !== undefined && value !== null) {
        responseBody[key] = value;
      }
    }
  }

  res.status(200).json(responseBody);
};

const resolveRequestedPlatformBookingId = (req: Request): string | null => {
  const body = req.body as BodyParams | undefined;
  return normalizeParam(req.params.platformBookingId) ?? normalizeParam(body?.platformBookingId) ?? normalizeParam(body?.bookingReference);
};

const resolveRequestedDate = (req: Request): string | null => {
  const body = req.body as BodyParams | undefined;
  const query = req.query as BodyParams;
  return (
    normalizeParam(query.date) ??
    normalizeParam(body?.date) ??
    normalizeParam(body?.experienceDate) ??
    normalizeParam(query.experienceDate)
  );
};

const buildReservationResponse = (
  reservationReference: string,
  reservationExpiration: string,
): { data: { reservationReference: string; reservationExpiration: string } } => {
  return {
    data: {
      reservationReference,
      reservationExpiration,
    },
  };
};

const buildBookingResponse = (bookingReference: string, ticketCode: string): { data: { bookingReference: string; tickets: GygBookingTicket[] } } => {
  return {
    data: {
      bookingReference,
      tickets: [
        {
          category: 'COLLECTIVE',
          ticketCode,
          ticketCodeType: 'QR_CODE',
        },
      ],
    },
  };
};

const buildEmptySuccessResponse = (): { data: Record<string, never> } => {
  return { data: {} };
};

const ingestWithOperation = async (req: Request, res: Response, operation: 'reserve' | 'cancel' | 'cancel-reservation' | 'upsert'): Promise<void> => {
  try {
    const requestedPlatformBookingId = resolveRequestedPlatformBookingId(req);
    const result = await ingestGetYourGuidePayload(req.body, {
      operation,
      requestedPlatformBookingId,
      mode: res.locals.gygMode === 'test' ? 'test' : 'prod',
    });

    if (operation === 'reserve') {
      res.status(200).json(buildReservationResponse(result.reservationReference!, result.reservationExpiration!));
      return;
    }

    if (operation === 'upsert') {
      const data = (req.body as { data: { gygBookingReference: string } }).data;
      res.status(200).json(buildBookingResponse(result.bookingReference!, data.gygBookingReference));
      return;
    }

    res.status(200).json(buildEmptySuccessResponse());
  } catch (error) {
    respondWithError(res, error);
  }
};

export const healthCheck = async (req: Request, res: Response): Promise<void> => {
  res.status(200).json({ data: { ok: true, service: 'getyourguide' } });
};

export const ingestReservation = async (req: Request, res: Response): Promise<void> => {
  await ingestWithOperation(req, res, 'reserve');
};

export const ingestCancellation = async (req: Request, res: Response): Promise<void> => {
  await ingestWithOperation(req, res, 'cancel');
};

export const cancelReservation = async (req: Request, res: Response): Promise<void> => {
  await ingestWithOperation(req, res, 'cancel-reservation');
};

export const ingestBooking = async (req: Request, res: Response): Promise<void> => {
  await ingestWithOperation(req, res, 'upsert');
};

export const getBooking = async (req: Request, res: Response): Promise<void> => {
  try {
    const requestedPlatformBookingId = resolveRequestedPlatformBookingId(req);
    if (!requestedPlatformBookingId) {
      throw new HttpError(400, 'Missing GetYourGuide booking reference');
    }

    const booking = res.locals.gygMode === 'test' ? null : await fetchGetYourGuideBooking(requestedPlatformBookingId);
    if (!booking) {
      throw new HttpError(404, 'GetYourGuide booking not found');
    }

    res.status(200).json({
      data: {
        ok: true,
        booking,
      },
    });
  } catch (error) {
    respondWithError(res, error);
  }
};

export const getAvailability = async (req: Request, res: Response): Promise<void> => {
  try {
    const result = await getGetYourGuideAvailabilities({ ...req.query, ...(req.params.productId ? { productId: req.params.productId } : {}) }, res.locals.gygMode === 'test' ? 'test' : 'prod');
    res.status(200).json({ data: { availabilities: result.availabilities } });
  } catch (error) {
    respondWithError(res, error);
  }
};

const feature = (operation: (req: Request, mode: 'prod' | 'test') => Promise<unknown>) => async (req: Request, res: Response): Promise<void> => {
  try { res.status(200).json({ data: await operation(req, res.locals.gygMode === 'test' ? 'test' : 'prod') }); }
  catch (error) { respondWithError(res, error); }
};
export const getProductList = feature((req, mode) => getGygProductList(req.params.supplierId, mode));
export const getProductDetails = feature((req, mode) => getGygProductDetails(req.params.productId, mode));
export const getPricingCategories = feature((req, mode) => getGygPricingCategories(req.params.productId, mode));
export const getAddons = feature((req, mode) => getGygAddons(req.params.productId, mode));
export const getCertificationAddons = feature(req => getGygCertificationAddons(req.params.productId));
export const ingestNotification = feature((req, mode) => recordGygNotification(req.body, mode));
