import { createHash } from 'node:crypto';
import { Op } from 'sequelize';
import sequelize from '../../config/database';
import Booking from '../../models/Booking';
import Product from '../../models/Product';
import StorefrontOrder from '../../models/StorefrontOrder';
import { getStorefrontStripeClient } from '../../finance/services/stripeClient';
import * as barcodes from '../../services/bookingBarcodeService';
import { buildCustomerStorefrontEmail, normalizeProductDetails } from '../../services/storefrontOrderEmailService';
import { sendMessage } from '../../services/bookings/gmailClient';
import { readProductGroups } from '../../services/productGroupsService';
import { resolveConfirmationDiscount } from '../../services/confirmationDiscount';
import { confirmCheckout, getOrder, recordConfirmationChoice } from '../storefrontCommerceController';

// Exercise the real confirmation and email serializers without a database,
// checkout provider, customer notification or downstream booking side effects.
jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn(), query: jest.fn() } }));
jest.mock('../../services/messageCenter/policy.js', () => ({
  ...jest.requireActual('../../services/messageCenter/policy.js'), contactKey: () => 'synthetic-key',
}));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findAll: jest.fn() } }));
jest.mock('../../models/BookingEvent.js', () => ({}));
jest.mock('../../models/AuditLog.js', () => ({}));
jest.mock('../../models/StorefrontOrder.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../models/StorefrontOrderItem.js', () => ({}));
jest.mock('../../models/StorefrontOngoingCart.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../../models/StorefrontSavedCart.js', () => ({}));
jest.mock('../../finance/services/stripeClient.js', () => ({ getStorefrontStripeClient: jest.fn() }));
jest.mock('../../services/storefrontCommerceService.js', () => ({}));
jest.mock('../../services/productGroupsService.js', () => ({ readProductGroups: jest.fn() }));
jest.mock('../../services/confirmationDiscount.js', () => ({ resolveConfirmationDiscount: jest.fn() }));
jest.mock('../../services/storefrontOngoingCartService.js', () => ({}));
jest.mock('../../services/storefrontJourneyService.js', () => ({}));
jest.mock('../../services/bookings/gmailClient.js', () => ({ sendMessage: jest.fn() }));
jest.mock('../../services/configService.js', () => ({ getConfigValue: jest.fn() }));
jest.mock('../../services/storefrontOrderPersistenceService.js', () => ({}));
jest.mock('../../services/storefrontOrderProjectionService.js', () => ({}));
jest.mock('../../services/storefrontOrderResourceReservationService.js', () => ({}));
jest.mock('../../services/bookings/tshirtSizeEmailAutomationService.js', () => ({ maybeSendTshirtSizeSelectionEmail: jest.fn() }));
jest.mock('../../services/storefrontPublicConfigService.js', () => ({ getStorefrontCancellationPolicy: () => null }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { info: jest.fn(), error: jest.fn(), warn: jest.fn() } }));

const token = 'local-confirmation';
const item = {
  id: 501, productId: 28, productName: 'Pub Crawl', quantity: 3, unitPrice: 120, total: 360,
  baseTotal: 360, addonTotal: 0, addons: [], options: {}, experienceDate: '2030-01-02', experienceTime: '21:00',
};
const order = {
  id: 7, publicId: '799dd50e-12d7-4c81-b202-e68186480ed6', currency: 'PLN',
  status: 'confirmed', paymentStatus: 'paid', total: 720, subtotal: 720, addonTotal: 0, discountTotal: 0,
  customerFirstName: 'Alex', customerEmail: 'booking@example.invalid',
  metadata: { confirmationTokenHash: createHash('sha256').update(token).digest('hex') },
  items: [item, { ...item, id: 502, productId: 48, productName: 'Food Tour' }],
};
const point = {
  name: 'Monument', address: 'Main Square', instructions: 'Look for the pink umbrella',
  mapUrl: 'https://maps.example.org/point', photoUrl: 'https://images.example.org/point.jpg', photoAlt: 'Pink umbrella',
};
const products = [
  { id: 48, storefrontConfig: { content: { meetingPoint: { name: 'Market', mapUrl: 'javascript:alert(0)', photoUrl: 'data:text/plain,no' } } } },
  { id: 28, storefrontConfig: { content: { meetingPoint: { ...point, address: '  Main Square ', internal: 'private' } } } },
];
const call = async (overrides = {}, statusOnly = false, statusToken = token) => {
  const request = {
    params: { publicId: order.publicId }, body: { confirmationToken: token, ...overrides }, get: () => statusToken,
  };
  const response = { status: jest.fn().mockReturnThis(), json: jest.fn(), set: jest.fn() };
  const next = jest.fn();
  await (statusOnly ? getOrder : confirmCheckout)(request as never, response as never, next);
  if (!statusOnly) expect(response.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
  return { ...response, next, body: response.json.mock.calls[0]?.[0] };
};

beforeEach(() => {
  jest.resetAllMocks();
  // Both persistence and email delivery are behind transactions. Never enter their callbacks.
  (sequelize.transaction as jest.Mock).mockResolvedValue(order);
  (StorefrontOrder.findOne as jest.Mock).mockResolvedValue(order);
  (Booking.findAll as jest.Mock).mockResolvedValue([
    { id: 41002, platformBookingId: order.publicId + '-502' },
    { id: 41001, platformBookingId: order.publicId + '-501' },
  ]);
  (Product.findAll as jest.Mock).mockResolvedValue(products);
});
afterEach(() => {
  expect(sendMessage).not.toHaveBeenCalled();
  jest.restoreAllMocks();
});

describe('one-booking email choice', () => {
  const pending = {
    ...order, status: 'pending_payment', paymentStatus: 'unpaid', orderSource: 'storefront',
    paymentMethod: 'stripe', stripePaymentIntentId: 'pi_local_choice',
  };
  const choiceId = 'c3010171-b0a2-4da7-a041-3dfdd0caf9f9';
  const withdraw = { confirmationToken: token, action: 'withdraw', choiceId };
  const request = () => ({ ...withdraw, action: 'request', source: 'custom-email',
    version: 'ktk-confirmation-picks-v1', decidedAt: Date.now() - 10_000 });
  const transaction = { LOCK: { UPDATE: 'UPDATE' } };
  const query = sequelize.query as jest.Mock;
  const record = async (body: object, publicId = order.publicId) => {
    const response = { json: jest.fn(), set: jest.fn() };
    const next = jest.fn();
    await recordConfirmationChoice({ params: { publicId }, body } as never, response as never, next);
    expect(response.set).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
    expect(getStorefrontStripeClient).not.toHaveBeenCalled();
    return { ...response, error: next.mock.calls[0]?.[0] };
  };
  beforeEach(() => {
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValue(pending);
    (sequelize.transaction as jest.Mock).mockImplementation(callback => callback(transaction));
    query.mockResolvedValue([{}]);
  });

  it.each(['all-with-email', 'custom-email'])('authenticates and locks a matching checkout for %s', async source => {
    const input = { ...request(), source };
    const result = await record(input);
    expect(result.error).toBeUndefined();
    expect(result.json).toHaveBeenCalledWith({ ok: true });
    expect(StorefrontOrder.findOne).toHaveBeenCalledWith(expect.objectContaining({
      where: { publicId: order.publicId, orderSource: 'storefront' }, transaction, lock: 'UPDATE',
    }));
    expect(query).toHaveBeenCalledTimes(2);
    const [sql, options] = query.mock.calls[0];
    expect(sql).toContain('ON CONFLICT DO NOTHING');
    expect(options).toMatchObject({ transaction, bind: {
      choice: createHash('sha256').update(choiceId).digest('hex'), orderId: order.id,
      version: input.version, source, decided: new Date(input.decidedAt), recipient: 'synthetic-key',
      attempt: expect.stringMatching(/^[a-f0-9]{64}$/), withdraw: false,
    } });
    const serialized = JSON.stringify([query.mock.calls, result.json.mock.calls]);
    for (const raw of [token, choiceId, order.customerEmail, order.metadata.confirmationTokenHash, pending.stripePaymentIntentId]) {
      expect(serialized).not.toContain(raw);
    }
  });

  it('refuses malformed identifiers and unrelated or missing orders before recording a decision', async () => {
    expect((await record(request(), 'invalid')).error.status).toBe(400);
    expect(sequelize.transaction).not.toHaveBeenCalled();
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValueOnce(null);
    expect((await record(request())).error.status).toBe(403);
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValueOnce({ ...pending, metadata: { confirmationTokenHash: 'f'.repeat(64) } });
    expect((await record(request())).error.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    { confirmationToken: 'wrong-token' }, { confirmationToken: '' }, { action: true },
    { version: 'wrong-version' }, { source: 'accept-all' }, { source: 'measurement' },
    { decidedAt: Date.now() + 2_000_000 }, { decidedAt: Date.now() - 1_800_001 }, { decidedAt: '2026-01-01' },
    { choiceId: 'not-a-uuid' }, { choiceId: 'c3010171-b0a2-1da7-a041-3dfdd0caf9f9' },
    { recipient: 'wrong@example.test' }, { consent: true },
  ])('refuses bad evidence %j without a write', async patch => {
    const result = await record({ ...request(), ...patch });
    expect([400, 403]).toContain(result.error?.status);
    expect(result.json).not.toHaveBeenCalled();
    expect(query).not.toHaveBeenCalled();
  });

  it.each([
    { orderSource: 'partner' }, { paymentMethod: 'bank_transfer' }, { stripePaymentIntentId: null },
    { total: 0 }, { status: 'confirmed', paymentStatus: 'paid' }, { status: 'cancelled' },
    { metadata: { ...order.metadata, savedCartPublicId: order.publicId } }, { customerEmail: 'malformed' },
  ])('withholds choice for an ineligible order %j', async patch => {
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValue({ ...pending, ...patch });
    expect((await record(request())).error.status).toBe(409);
    expect(query).not.toHaveBeenCalled();
  });

  it('only accepts direct, linked carts and rejects a recovered cart', async () => {
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValue({
      ...pending, metadata: { ...order.metadata, ongoingCartPublicId: order.publicId },
    });
    query.mockResolvedValueOnce([]);
    expect((await record(request())).error.status).toBe(409);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query.mock.calls[0][0]).toMatch(/opened_at IS NULL AND recovery_opened_at IS NULL AND recovered_at IS NULL/);
    expect((await record(request())).error).toBeUndefined();
  });

  it('requires the same confirmation credential on withdrawal and supports revoke-first and settled-but-unsent', async () => {
    expect((await record({ ...withdraw, confirmationToken: 'unrelated' })).error.status).toBe(403);
    expect(query).not.toHaveBeenCalled();
    expect((await record(withdraw)).error).toBeUndefined();
    expect(query.mock.calls[0][1].bind).toMatchObject({ withdraw: true, version: null, source: null, decided: null });
    expect(query.mock.calls[1][0]).toContain('COALESCE(withdrawn_at, clock_timestamp())');
    const paid = { ...pending, status: 'confirmed', paymentStatus: 'paid' };
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValue(paid);
    expect((await record(withdraw)).error).toBeUndefined();
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValue({ ...paid, customerEmailSentAt: new Date() });
    expect((await record(withdraw)).error.status).toBe(409);
  });

  it('fails closed on a conflicting grant or unavailable persistence and never leaks original errors', async () => {
    query.mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    expect((await record(request())).error.status).toBe(409);
    query.mockRejectedValueOnce(new Error('secret: ' + token));
    const failed = await record(request());
    expect(failed.error.status).toBe(503);
    expect(failed.error.message).not.toContain(token);
    expect(failed.json).not.toHaveBeenCalled();
  });
});

describe('receipt-only activity discount', () => {
  const paid = { ...order, orderSource: 'storefront' };
  beforeEach(() => {
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValue(paid);
    jest.mocked(readProductGroups).mockResolvedValue({
      version: 3, defaultGroupKey: 'small', successPromotionId: 31, emailPromotionId: 47,
      successRules: [{ minGuests: 5, maxGuests: null, groupKey: 'large' }],
      groups: [
        { key: 'small', name: 'Small group', enabled: true, productIds: [28, 34, 48, 30] },
        { key: 'large', name: 'Large group', enabled: true, productIds: [50] },
      ],
      emailDefaultGroupKey: 'large', emailRules: [],
    });
    jest.mocked(resolveConfirmationDiscount).mockResolvedValue({
      code: 'NEXT12', type: 'percentage', value: 12, applicationBasis: 'booking', discountScope: 'tour',
      coverage: 'listed', minSubtotal: 100, productIds: [34], validTo: null,
    });
  });

  it('only a verified paid receipt gets the success code for its guest tier, excluding purchases', async () => {
    const { body, next } = await call();
    expect(next).not.toHaveBeenCalled();
    // Both lines have three guests. Summing them would select the wrong group.
    expect(resolveConfirmationDiscount).toHaveBeenCalledWith(31, [34, 30]);
    expect(body.activityDiscount).toStrictEqual({
      code: 'NEXT12', headline: '12% off', storewide: false, productIds: [34], validTo: null,
      conditions: 'Minimum cart subtotal 100 zł. Add-ons excluded.',
    });
    expect(body).toMatchObject({ total: 720, discountTotal: 0 });
    expect(body.items[0].bookingBarcode).toMatch(/^data:image\/png/);
    expect(getStorefrontStripeClient).not.toHaveBeenCalled();
    expect(sequelize.query).not.toHaveBeenCalled();
  });

  it('excludes the code from status GET and refuses invalid credentials before all promotion reads', async () => {
    const status = await call({}, true);
    expect(status.body).toMatchObject({ status: 'confirmed', paymentStatus: 'paid' });
    expect(status.body).not.toHaveProperty('activityDiscount');
    expect(JSON.stringify(status.body)).not.toContain('NEXT12');
    for (const result of [await call({}, true, 'wrong'), await call({ confirmationToken: 'wrong' })]) {
      expect(result.next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
      expect(result.json).not.toHaveBeenCalled();
    }
    expect(readProductGroups).not.toHaveBeenCalled();
    expect(resolveConfirmationDiscount).not.toHaveBeenCalled();
  });

  it.each(['cancelled', 'refunded', 'pending_payment'])('never reads the code for a %s receipt', async status => {
    (StorefrontOrder.findOne as jest.Mock).mockResolvedValueOnce(paid).mockResolvedValueOnce({
      ...paid, status, paymentStatus: status === 'refunded' ? 'refunded' : 'paid',
    });
    const { body } = await call();
    expect(body).not.toHaveProperty('activityDiscount');
    expect(readProductGroups).not.toHaveBeenCalled();
    expect(resolveConfirmationDiscount).not.toHaveBeenCalled();
  });

  it('retains the barcode, booking and meeting point even if the discount lookup rejects', async () => {
    jest.mocked(resolveConfirmationDiscount).mockRejectedValueOnce(new Error('synthetic offer failure'));
    const { body, next } = await call();
    expect(next).not.toHaveBeenCalled();
    expect(resolveConfirmationDiscount).toHaveBeenCalledTimes(1);
    expect(body).not.toHaveProperty('activityDiscount');
    expect(body.items[0]).toMatchObject({
      bookingId: 41001, meetingPoint: point, bookingBarcode: expect.stringMatching(/^data:image\/png/),
    });
  });
});

it('matches the actual email PNG bytes for each booking regardless of party size or DB row order', async () => {
  const { body, next } = await call();
  expect(next).not.toHaveBeenCalled();
  const email = await buildCustomerStorefrontEmail(
    order as unknown as StorefrontOrder, new Map([[501, 41001], [502, 41002]]),
    new Map(products.map(product => [product.id, normalizeProductDetails(product.storefrontConfig.content)])),
  );
  expect(Product.findAll).toHaveBeenCalledTimes(1);
  expect(Product.findAll).toHaveBeenCalledWith(expect.objectContaining({
    where: { id: { [Op.in]: [28, 48] } }, attributes: ['id', 'storefrontConfig'],
  }));
  expect(body.items).toHaveLength(2);
  expect(email.attachments).toHaveLength(2);
  for (const [index, attachment] of email.attachments.entries()) {
    expect(body.items[index].bookingId).toBe(41001 + index);
    expect(body.items[index].bookingBarcode).toBe('data:image/png;base64,' + attachment.content.toString('base64'));
  }
  expect(body.items[0].meetingPoint).toEqual(point);
  expect(body.items[1].meetingPoint).toEqual({ name: 'Market', address: '', instructions: '', mapUrl: '', photoUrl: '', photoAlt: '' });
  expect(email.htmlBody).toContain(point.mapUrl);
  expect(email.htmlBody).toContain(point.photoUrl);
  expect(JSON.stringify(body)).not.toMatch(/javascript:|data:text|confirmationToken|internal|storefrontConfig/);
});

it('never makes the UUID into a barcode or invents a meeting point', async () => {
  (Booking.findAll as jest.Mock).mockResolvedValue([]);
  (Product.findAll as jest.Mock).mockResolvedValue([
    { id: 28, storefrontConfig: { content: { meetingPoint: { mapUrl: 'file:///invalid', photoAlt: 'Only an alt' } } } },
  ]);
  const { body } = await call();
  for (const entry of body.items) expect(entry).toMatchObject({ bookingId: null, bookingBarcode: null, meetingPoint: null });
});

it('does not access bookings, products or barcodes for a bad receipt token', async () => {
  const spy = jest.spyOn(barcodes, 'createBookingBarcodes');
  const { next, json } = await call({ confirmationToken: 'invalid' });
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
  expect(json).not.toHaveBeenCalled();
  expect(Booking.findAll).not.toHaveBeenCalled();
  expect(Product.findAll).not.toHaveBeenCalled();
  expect(spy).not.toHaveBeenCalled();
});

it.each(['cancelled', 'refunded', 'pending_payment', 'status GET'])('withholds check-in materials for %s', async mode => {
  const spy = jest.spyOn(barcodes, 'createBookingBarcodes');
  (StorefrontOrder.findOne as jest.Mock).mockResolvedValueOnce(order).mockResolvedValueOnce({
    ...order, status: mode, paymentStatus: mode === 'refunded' ? 'refunded' : 'paid',
  });
  const { body } = await call({}, mode === 'status GET');
  expect(body.items[0].bookingId).toBe(41001);
  expect(body.items[0]).not.toHaveProperty('meetingPoint');
  expect(body.items[0]).not.toHaveProperty('bookingBarcode');
  expect(Product.findAll).not.toHaveBeenCalled();
  expect(spy).not.toHaveBeenCalled();
});

it.each(['succeeded', 'processing'])('includes materials only on a settled payment intent (%s)', async status => {
  const spy = jest.spyOn(barcodes, 'createBookingBarcodes');
  (StorefrontOrder.findOne as jest.Mock).mockResolvedValueOnce({
    ...order, status: 'pending_payment', paymentStatus: 'unpaid', stripePaymentIntentId: 'pi_local',
  });
  (getStorefrontStripeClient as jest.Mock).mockReturnValue({
    paymentIntents: { retrieve: async () => ({ status, metadata: { orderPublicId: order.publicId } }) },
  });
  const result = await call({ paymentIntentId: 'pi_local' });
  expect(result.next).not.toHaveBeenCalled();
  const success = status === 'succeeded';
  expect(result.status).toHaveBeenCalledWith(success ? 200 : 202);
  expect(spy).toHaveBeenCalledTimes(success ? 1 : 0);
  expect(Product.findAll).toHaveBeenCalledTimes(success ? 1 : 0);
  expect(Boolean(result.body.items[0].bookingBarcode)).toBe(success);
});

it('still returns the confirmed receipt and meeting details when encoding fails', async () => {
  jest.spyOn(barcodes, 'createBookingBarcodes').mockRejectedValueOnce(new Error('unavailable'));
  const { body, next } = await call();
  expect(next).not.toHaveBeenCalled();
  expect(body.items[0]).toMatchObject({ bookingId: 41001, bookingBarcode: null, meetingPoint: point });
});

it('still returns the confirmed receipt and barcodes when product lookup fails', async () => {
  (Product.findAll as jest.Mock).mockRejectedValueOnce(new Error('unavailable'));
  const { body, next } = await call();
  expect(next).not.toHaveBeenCalled();
  expect(body.items[0]).toMatchObject({ bookingId: 41001, bookingBarcode: expect.stringMatching(/^data:image\/png;base64,/), meetingPoint: null });
});
