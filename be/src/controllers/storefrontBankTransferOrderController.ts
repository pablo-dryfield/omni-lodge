import type { NextFunction, Response } from 'express';
import HttpError from '../errors/HttpError.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { getAllowedProductTypeIds } from '../services/productScopeService.js';
import { loadStorefrontProducts } from './storefrontController.js';
import { getVerifiedMcpWriteContext } from '../services/mcp/delegation.js';
import {
  cancelBankTransferOrder,
  createBankTransferOrder,
  listBankTransferAccounts,
  listBankTransferOrders,
  previewBankTransferOrder,
  receiveBankTransferOrder,
  resendBankTransferCancellation,
  resendBankTransferInstructions,
  retryBankTransferConfirmation,
  serializeBankTransferOrder,
} from '../services/storefrontBankTransferOrderService.js';

const actorId = (request: AuthenticatedRequest): number => {
  const id = Number(request.authContext?.id);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(401, 'Unauthorized.');
  return id;
};

export const listStorefrontBankTransferCatalog = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    response.set('Cache-Control', 'private, no-store');
    const [products, bankTransferAccounts] = await Promise.all([
      loadStorefrontProducts(await getAllowedProductTypeIds(request)),
      listBankTransferAccounts(),
    ]);
    response.json({
      version: 4,
      products,
      bankTransferAccounts,
    });
  } catch (error) {
    next(error);
  }
};

export const listStorefrontBankTransferOrders = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    response.set('Cache-Control', 'private, no-store');
    const data = await listBankTransferOrders(
      await getAllowedProductTypeIds(request),
      { includeCancelled: request.query.includeCancelled === 'true' },
    );
    response.json({ data });
  } catch (error) {
    next(error);
  }
};

export const createStorefrontBankTransferOrder = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const mcpContext = getVerifiedMcpWriteContext(request, 'bank_transfer.create');
    const result = await createBankTransferOrder({
      actorId: actorId(request),
      allowedProductTypeIds: await getAllowedProductTypeIds(request),
      clientRequestId: mcpContext?.operationId ?? request.body?.clientRequestId,
      customer: request.body?.customer,
      cart: request.body?.cart,
      currencyCode: request.body?.currencyCode,
      amountBeforeDiscountOverride: request.body?.amountBeforeDiscountOverride,
      bankTransferAccountId: request.body?.bankTransferAccountId,
      notifications: request.body?.notifications,
      allowPastExperienceDates: request.body?.allowPastExperienceDates,
      ...(mcpContext ? { mcpReview: { context: mcpContext, expectedQuoteFingerprint: request.body?.expectedQuoteFingerprint, reason: request.body?.reason } } : {}),
    });
    if ('mcpOutcome' in result && result.mcpOutcome) {
      response.status(result.mcpOutcome.status).json(result.mcpOutcome.data);
      return;
    }
    response.status(result.created ? 201 : 200).json({
      data: await serializeBankTransferOrder(result.order),
      ...(result.emailError ? { warning: result.emailError } : {}),
    });
  } catch (error) {
    next(error);
  }
};

export const previewStorefrontBankTransferOrder = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    response.set('Cache-Control', 'private, no-store');
    response.json(await previewBankTransferOrder({
      allowedProductTypeIds: await getAllowedProductTypeIds(request),
      cart: request.body?.cart,
      currencyCode: request.body?.currencyCode,
      amountBeforeDiscountOverride: request.body?.amountBeforeDiscountOverride,
      bankTransferAccountId: request.body?.bankTransferAccountId,
      allowPastExperienceDates: request.body?.allowPastExperienceDates,
      customer: request.body?.customer,
    }));
  } catch (error) {
    next(error);
  }
};

export const markStorefrontBankTransferPaymentReceived = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const order = await receiveBankTransferOrder({
      actorId: actorId(request),
      allowedProductTypeIds: await getAllowedProductTypeIds(request),
      publicId: request.params.publicId,
      paymentReference: request.body?.paymentReference,
      note: request.body?.note,
      clientRequestId: request.body?.clientRequestId,
      notifications: request.body?.notifications,
    });
    response.json({ data: await serializeBankTransferOrder(order) });
  } catch (error) {
    next(error);
  }
};

export const resendStorefrontBankTransferInstructions = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const order = await resendBankTransferInstructions(
      request.params.publicId,
      actorId(request),
      await getAllowedProductTypeIds(request),
    );
    response.json({ data: await serializeBankTransferOrder(order) });
  } catch (error) {
    next(error);
  }
};

export const retryStorefrontBankTransferConfirmation = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const order = await retryBankTransferConfirmation(
      request.params.publicId,
      actorId(request),
      await getAllowedProductTypeIds(request),
    );
    response.json({ data: await serializeBankTransferOrder(order) });
  } catch (error) {
    next(error);
  }
};

export const cancelStorefrontBankTransferOrder = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const result = await cancelBankTransferOrder({
      actorId: actorId(request),
      allowedProductTypeIds: await getAllowedProductTypeIds(request),
      publicId: request.params.publicId,
      note: request.body?.note,
    });
    response.json({
      data: await serializeBankTransferOrder(result.order),
      ...(result.emailError ? { warning: result.emailError } : {}),
    });
  } catch (error) {
    next(error);
  }
};

export const resendStorefrontBankTransferCancellation = async (
  request: AuthenticatedRequest,
  response: Response,
  next: NextFunction,
): Promise<void> => {
  try {
    const order = await resendBankTransferCancellation(
      request.params.publicId,
      actorId(request),
      await getAllowedProductTypeIds(request),
    );
    response.json({ data: await serializeBankTransferOrder(order) });
  } catch (error) {
    next(error);
  }
};
