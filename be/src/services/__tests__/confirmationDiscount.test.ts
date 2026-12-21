import type { Transaction } from 'sequelize';
import database from '../../config/database.js';
import StorefrontPromotion from '../../models/StorefrontPromotion.js';
import { getActivePromotionReservationCounts } from '../storefrontResourceReservationAvailabilityService.js';
import { makeConfirmationDiscount, resolveConfirmationDiscount } from '../confirmationDiscount.js';

jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../models/StorefrontPromotion.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../storefrontResourceReservationAvailabilityService.js', () => ({
  getActivePromotionReservationCounts: jest.fn(),
}));

const now = new Date('2027-01-03T02:00:00Z');
const promotion = {
  id: 8, name: 'Private campaign', code: 'JANUARY-20', type: 'fixed' as const, value: '20.00',
  currency: 'PLN', minSubtotal: '250.50', maxRedemptions: 7, redemptionCount: 4, isActive: true,
  validFrom: null, validTo: null,
  metadata: { applicationBasis: 'person', discountScope: 'tour', productIds: [28, 34, 48], internalNote: 'Private' },
};
const make = (patch: Record<string, unknown> = {}, products = [48, 29, 34, 48], held = 2) =>
  makeConfirmationDiscount({ ...promotion, ...patch }, products, held, now);

test('only public fields and matching group products appear, retaining their display order and minimum spend', () => {
  expect(make({ validTo: now })).toStrictEqual({
    code: 'JANUARY-20', type: 'fixed', value: 20, minSubtotal: 250.5,
    applicationBasis: 'person', discountScope: 'tour', coverage: 'selected', productIds: [48, 34], validTo: now.toISOString(),
  });
  expect(make({}, [28])).toMatchObject({ productIds: [28] });
  expect(make({}, [29])).toBeNull();
  expect(make({}, [])).toBeNull();
});

test('unrestricted percentage offers use the same basis and scope defaults as checkout', () => {
  for (const metadata of [null, {}, { productIds: [] }]) {
    expect(make({
      validFrom: now, metadata, currency: null, type: 'percentage', value: 100,
      minSubtotal: 0, maxRedemptions: null,
    }, [48, 29], 500)).toStrictEqual({
      code: 'JANUARY-20', type: 'percentage', value: 100, minSubtotal: 0,
      applicationBasis: 'booking', discountScope: 'tour_and_addons', coverage: 'store', productIds: [48, 29], validTo: null,
    });
  }
});

test('a restricted promotion never becomes storewide by matching every card or including extra IDs', () => {
  expect(make({}, [28, 34, 48])?.coverage).toBe('listed');
  expect(make({}, [28, 34])?.coverage).toBe('selected');
  expect(make({}, [28, 34, 48, 30])?.coverage).toBe('listed');
});

test.each([
  { isActive: false }, { currency: 'EUR' }, { type: 'cashback' }, { code: '' }, { code: 'ignore' },
  { code: 'X\nY' }, { code: 'A'.repeat(65) }, { value: 0 }, { type: 'percentage', value: '100.01' },
  { value: '1.005' }, { value: Infinity }, { value: '1e3' }, { value: {} }, { minSubtotal: -1 }, { minSubtotal: null },
  { validFrom: new Date(+now + 1) }, { validTo: new Date(+now - 1) }, { validTo: new Date(NaN) },
  { validFrom: now, validTo: now }, { maxRedemptions: 6 }, { redemptionCount: 7 }, { redemptionCount: -1 },
  { metadata: { applicationBasis: 'room' } }, { metadata: { discountScope: 'addons' } },
  { metadata: { productIds: '34' } }, { metadata: { productIds: [34, 0] } }, { metadata: [] },
])('omits unsupported, invalid, inactive, exhausted or expired offers %j', patch => {
  expect(make(patch)).toBeNull();
});

test('held quantities cannot be negative, fractional or ignored at the redemption cap', () => {
  for (const held of [-1, 0.1, NaN, 3]) expect(make({}, [34], held)).toBeNull();
});

test('a personal recovery code cannot leak into a group, even via old or damaged assignments', async () => {
  const available = { ...promotion, maxRedemptions: 1, redemptionCount: 0 };
  expect(makeConfirmationDiscount(available, [34], 0, now)?.code).toBe(available.code);
  for (const binding of [{ recipientHash: 'private' }, null, {}]) {
    const row = { ...available, metadata: { ...promotion.metadata, cartFollowup: binding } };
    expect(makeConfirmationDiscount(row, [34], 0, now)).toBeNull();
    find.mockResolvedValue(row);
    held.mockResolvedValue(new Map());
    await expect(resolveConfirmationDiscount(8, [34], outer)).resolves.toBeNull();
  }
});

const outer = { id: 'mail' } as unknown as Transaction;
const nested = { id: 'discount' } as unknown as Transaction;
const savepoint = database.transaction as jest.Mock;
const find = StorefrontPromotion.findByPk as jest.Mock;
const held = getActivePromotionReservationCounts as jest.Mock;
beforeEach(() => {
  jest.resetAllMocks();
  savepoint.mockImplementation((_options, run) => run(nested));
  find.mockResolvedValue(promotion);
  held.mockResolvedValue(new Map([[8, 2]]));
});

test('a missing selection or empty group does not access the database', async () => {
  for (const id of [null, undefined, 0, -1, 1.5, 2147483648]) {
    await expect(resolveConfirmationDiscount(id, [34], outer)).resolves.toBeNull();
  }
  await expect(resolveConfirmationDiscount(8, [], outer)).resolves.toBeNull();
  expect(savepoint).not.toHaveBeenCalled();
  expect(find).not.toHaveBeenCalled();
  expect(held).not.toHaveBeenCalled();
});

test('both reads share the savepoint and the active reservation total counts toward the cap', async () => {
  await expect(resolveConfirmationDiscount(8, [34], outer)).resolves.toEqual(make({}, [34]));
  expect(savepoint).toHaveBeenCalledWith({ transaction: outer }, expect.any(Function));
  expect(find).toHaveBeenCalledWith(8, { transaction: nested });
  expect(held).toHaveBeenCalledWith([8], nested, expect.any(Date));
  held.mockResolvedValue(new Map([[8, 3]]));
  await expect(resolveConfirmationDiscount(8, [34], outer)).resolves.toBeNull();
});

test('standalone reads handle unreserved and deleted promotions without a delivery transaction', async () => {
  held.mockResolvedValue(new Map());
  await expect(resolveConfirmationDiscount(8, [34])).resolves.toEqual(make({}, [34], 0));
  expect(held).toHaveBeenCalledWith([8], undefined, expect.any(Date));
  find.mockResolvedValue(null);
  await expect(resolveConfirmationDiscount(8, [34])).resolves.toBeNull();
  expect(savepoint).not.toHaveBeenCalled();
  expect(held).toHaveBeenCalledTimes(1);
});

test.each(['savepoint', 'promotion', 'reservations'])('a %s error omits the discount without an unprotected retry', async stage => {
  const failing = stage === 'savepoint' ? savepoint : stage === 'promotion' ? find : held;
  failing.mockRejectedValue(new Error('synthetic read failure'));
  await expect(resolveConfirmationDiscount(8, [34], outer)).resolves.toBeNull();
  expect(failing).toHaveBeenCalledTimes(1);
  expect(savepoint).toHaveBeenCalledTimes(1);
});
