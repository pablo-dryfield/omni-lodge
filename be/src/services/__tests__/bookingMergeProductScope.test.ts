jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/Counter.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/NightReport.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/UserTypeProductType.js', () => ({ __esModule: true, default: {} }));
jest.mock('../bookings/bookingMergeAliases.js', () => ({ mergedBookingSearchIds: jest.fn() }));

import type { Response } from 'express';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest';
import Booking from '../../models/Booking';
import Product from '../../models/Product';
import { mergedBookingSearchIds } from '../bookings/bookingMergeAliases';
import { requireBookingProductScope } from '../productScopeService';

beforeEach(() => {
  jest.resetAllMocks();
  (mergedBookingSearchIds as jest.Mock).mockResolvedValue([20]);
  (Booking.findByPk as jest.Mock).mockImplementation(async id => ({ id, productId: Number(id) === 10 ? 28 : 32,
    notes: '[Booking upgrade #17]' }));
  (Product.findByPk as jest.Mock).mockResolvedValue({ productTypeId: 2 });
});

const run = async (method: string, scope: number[] | null) => {
  const req = { method, params: { bookingId: '10' }, productTypeScope: scope } as unknown as AuthenticatedRequest;
  const res = { status: jest.fn().mockReturnThis(), json: jest.fn() } as unknown as Response;
  const next = jest.fn();
  await requireBookingProductScope(req, res, next);
  return { req, res, next };
};

it('opens an old ticket alias only after checking access to its principal experience', async () => {
  const { req, next } = await run('GET', [2]);
  expect(req.params.bookingId).toBe('20');
  expect(Product.findByPk).toHaveBeenCalledWith(32);
  expect(next).toHaveBeenCalledTimes(1);
});

it('does not expose the new principal to a user scoped only to the old experience', async () => {
  const { req, res, next } = await run('GET', [1]);
  expect(res.status).toHaveBeenCalledWith(403);
  expect(req.params.bookingId).toBe('10');
  expect(next).not.toHaveBeenCalled();
});

it.each(['POST', 'PATCH', 'DELETE'])('requires opening the principal before a %s mutation', async method => {
  const { res, next } = await run(method, null);
  expect(res.status).toHaveBeenCalledWith(409);
  expect(next).not.toHaveBeenCalled();
});

it('leaves an ordinary booking route unchanged', async () => {
  (Booking.findByPk as jest.Mock).mockResolvedValue({ id: 10, productId: 28, notes: '' });
  const { req, next } = await run('POST', null);
  expect(req.params.bookingId).toBe('10');
  expect(mergedBookingSearchIds).not.toHaveBeenCalled();
  expect(next).toHaveBeenCalledTimes(1);
});
