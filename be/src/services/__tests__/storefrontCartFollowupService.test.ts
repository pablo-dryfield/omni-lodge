import sequelize from '../../config/database';
import StorefrontOngoingCart from '../../models/StorefrontOngoingCart';
import StorefrontPromotion from '../../models/StorefrontPromotion';
import { DEFAULT_CART_FOLLOWUP } from '../../config/storefrontCartFollowupConfig';
import { previewCartFollowup, runCartFollowups, sendCartFollowup } from '../storefrontCartFollowupService';
import { getConfigValue } from '../configService';
import { deliverStorefrontCartRecoveryEmail } from '../storefrontCartRecoveryEmailService';
import { findPaidCartMatch } from '../storefrontCartBookingMatchService';
import { assertCartPaymentsEditable } from '../storefrontCartPaymentGuardService';
import { quoteStorefrontCart } from '../storefrontCommerceService';

jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn(), query: jest.fn() } }));
jest.mock('../../models/StorefrontOngoingCart.js', () => ({ __esModule: true, default: { findOne: jest.fn(), findByPk: jest.fn(), findAll: jest.fn(), update: jest.fn() } }));
jest.mock('../../models/StorefrontPromotion.js', () => ({ __esModule: true, default: { findOne: jest.fn(), findByPk: jest.fn(), update: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(), getConfigValueActor: () => 1, refreshConfigCacheKeys: jest.fn() }));
jest.mock('../messageCenter/policy.js', () => ({ normalizeAddress: (_: string, value: string) => value, contactKey: (_: string, value: string) => value, seal: JSON.stringify }));
jest.mock('../messageCenter/access.js', () => ({ assertMessageAccess: jest.fn(), requestForActor: jest.fn() }));
jest.mock('../storefrontCartBookingMatchService.js', () => ({ findPaidCartMatch: jest.fn() }));
jest.mock('../storefrontCartPaymentGuardService.js', () => ({ assertCartPaymentsEditable: jest.fn() }));
jest.mock('../storefrontOngoingCartService.js', () => ({ ongoingCartFingerprint: JSON.stringify, parseStorefrontUuid: (value: string) => value }));
jest.mock('../storefrontRecoveryOfferService.js', () => ({ evaluateRecoveryOffer: jest.fn() }));
jest.mock('../storefrontCartRecoveryEmailService.js', () => ({
  loadStorefrontCartRecoveryProducts: jest.fn(async () => new Map()),
  buildStorefrontCartRecoveryEmail: jest.fn((cart, _products, offer) => ({ subject: offer.code, htmlBody: `<a href="/cart?rt=${cart.recoveryToken}">${offer.code}</a>`, textBody: offer.code,
    recoveryUrl: `https://storefront.example/cart?rt=${cart.recoveryToken}&utm_source=omnilodge&utm_medium=email&utm_campaign=cart_recovery&utm_content=personal_discount_followup` })),
  deliverStorefrontCartRecoveryEmail: jest.fn(),
}));
jest.mock('../storefrontCommerceService.js', () => ({ quoteStorefrontCart: jest.fn(async cart => {
  const total = cart.items.reduce((sum: number, item: { total: number }) => sum + item.total, 0);
  const amount = cart.discountCode ? total * .1 : 0;
  return { currency: 'PLN', subtotal: total, addonTotal: 0, total: total - amount, discountTotal: amount,
    discountCode: cart.discountCode, discountCodes: cart.discountCodes ?? [], discounts: [], items: cart.items };
}) }));
jest.mock('../../utils/logger.js', () => ({ __esModule: true, default: { error: jest.fn() } }));

let cart: any; let config: any; let delivery: any; let blocked: boolean; let occupied: Set<string>; let queued: Promise<unknown>;
const originalDisable = process.env.DISABLE_OUTBOUND_EMAIL;
beforeEach(() => {
  jest.clearAllMocks(); jest.useFakeTimers().setSystemTime(new Date('2026-12-21T12:00:00Z'));
  delete process.env.DISABLE_OUTBOUND_EMAIL;
  config = { ...structuredClone(DEFAULT_CART_FOLLOWUP), enabled: true, startsAt: '2026-12-20T00:00:00Z' };
  delivery = null; blocked = false; occupied = new Set(); queued = Promise.resolve();
  const items = [{ productId: 32, productName: 'NYE Pub Crawl', experienceDate: '2026-12-31', experienceTime: '19:30', quantity: 4,
    baseTotal: 1000, total: 1000, addons: [], options: { email: 'pablo@example.test' } }];
  cart = { id: 1, publicId: '00000000-0000-4000-8000-000000000001', currency: 'PLN', status: 'recovery_sent',
    firstRecoverySentAt: new Date('2026-12-20T12:00:00Z'), cart: { items }, quoteSnapshot: { items }, recoveryToken: 'token',
    customer: { fullName: 'Pablo Camposeco', email: 'pablo@example.test' }, metadata: {}, recoveryCount: 1,
    update: jest.fn(async patch => { Object.assign(cart, patch); return cart; }), reload: jest.fn(async () => cart) };
  (getConfigValue as jest.Mock).mockImplementation(key => key === 'STOREFRONT_CART_FOLLOWUP_RULES' ? config : key === 'STOREFRONT_ABANDONED_CART_EMAIL_ENABLED' ? true : false);
  (StorefrontOngoingCart.findOne as jest.Mock).mockImplementation(async () => cart);
  (StorefrontOngoingCart.findByPk as jest.Mock).mockImplementation(async () => cart);
  (StorefrontOngoingCart.update as jest.Mock).mockImplementation(async patch => { Object.assign(cart, patch); return [1]; });
  (StorefrontPromotion.findOne as jest.Mock).mockImplementation(async ({ where }) => occupied.has(where.code) ? { id: 9 } : null);
  (StorefrontPromotion.update as jest.Mock).mockResolvedValue([1]);
  (findPaidCartMatch as jest.Mock).mockResolvedValue(null);
  (assertCartPaymentsEditable as jest.Mock).mockResolvedValue(undefined);
  (deliverStorefrontCartRecoveryEmail as jest.Mock).mockResolvedValue({ messageId: 'gmail-1' });
  (sequelize.transaction as jest.Mock).mockImplementation(fn => {
    const result = queued.then(() => fn({ LOCK: { UPDATE: 'update' } })); queued = result.catch(() => undefined); return result;
  });
  (sequelize.query as jest.Mock).mockImplementation(async (sql: string, options: any) => {
    const r = options.replacements;
    if (sql.includes('message_center_contact_preferences')) return blocked ? [{ id: 1 }] : [];
    if (sql.includes("status <> 'failed'")) return delivery && delivery.status !== 'failed' ? [delivery] : [];
    if (sql.includes('SELECT id,cart_id,status,promotion_id')) return delivery ? [delivery] : [];
    if (sql.includes('INSERT INTO storefront_promotions')) { if (occupied.has(r.code)) return []; occupied.add(r.code); return [{ id: 10 }]; }
    if (sql.includes('INSERT INTO storefront_cart_followup_deliveries')) { delivery = { id: r.id, cart_id: '1', status: 'sending', promotion_id: 10 }; return [delivery]; }
    if (sql.includes("SET status='sent'")) { delivery.status = 'sent'; return [delivery]; }
    if (sql.includes('SET status=:status')) { delivery.status = r.status; return [delivery]; }
    return [];
  });
});
afterEach(() => { jest.useRealTimers(); if (originalDisable === undefined) delete process.env.DISABLE_OUTBOUND_EMAIL; else process.env.DISABLE_OUTBOUND_EMAIL = originalDisable; });

it('previews without issuing a coupon, changing the cart, or sending mail', async () => {
  const preview = await previewCartFollowup(cart.publicId);
  expect(preview).toMatchObject({ code: 'PABLO-DISCOUNT', discount: 100, total: 900, expiresAt: '2026-12-31T18:30:00.000Z' });
  expect(cart.update).not.toHaveBeenCalled(); expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled();
  expect((sequelize.query as jest.Mock).mock.calls.some(([sql]) => /INSERT|UPDATE/.test(sql))).toBe(false);
});
it('uses the freshly quoted selected departure for expiry if an old quote snapshot differs', async () => {
  cart.cart = { items: cart.cart.items.map((item: any) => ({ ...item, experienceTime: '17:00' })) };
  expect((await previewCartFollowup(cart.publicId)).expiresAt).toBe('2026-12-31T16:00:00.000Z');
  expect(cart.quoteSnapshot.items[0].experienceTime).toBe('19:30');
});
it('allocates a distinct code for the same first name without reusing an existing coupon', async () => {
  occupied.add('PABLO-DISCOUNT');
  expect((await previewCartFollowup(cart.publicId)).code).toMatch(/^PABLO-DISCOUNT-[A-F0-9]{8}$/);
});
it('sends one reviewed offer, encrypts the snapshot, and records the auto-apply link binding', async () => {
  const preview = await previewCartFollowup(cart.publicId);
  await expect(sendCartFollowup(cart.publicId, { version: preview.previewVersion, code: preview.code })).resolves.toMatchObject({ status: 'sent' });
  expect(delivery.status).toBe('sent'); expect(deliverStorefrontCartRecoveryEmail).toHaveBeenCalledTimes(1);
  expect(cart.metadata.recoveryOfferSent).toMatchObject({ promotionId: 10, code: preview.code, applyAutomatically: true, previewVersion: preview.previewVersion });
  expect(cart.metadata.events[0]).toMatchObject({ type: 'recovery_email_sent', details: { followupDeliveryId: delivery.id } });
  expect(cart.recoveryCount).toBe(2);
  await expect(sendCartFollowup(cart.publicId)).rejects.toThrow('already sent');
  expect(occupied.size).toBe(1);
});
it('deduplicates concurrent workers/manual requests', async () => {
  const results = await Promise.allSettled([sendCartFollowup(cart.publicId), sendCartFollowup(cart.publicId)]);
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  expect(deliverStorefrontCartRecoveryEmail).toHaveBeenCalledTimes(1);
});
it('blocks repeat delivery when provider acknowledgement is uncertain', async () => {
  (deliverStorefrontCartRecoveryEmail as jest.Mock).mockRejectedValueOnce(new Error('Provider timeout'));
  await expect(sendCartFollowup(cart.publicId)).rejects.toThrow('Provider timeout');
  expect(delivery.status).toBe('unknown'); expect(cart.status).toBe('recovery_sent');
  await expect(sendCartFollowup(cart.publicId)).rejects.toThrow('already unknown');
  expect(deliverStorefrontCartRecoveryEmail).toHaveBeenCalledTimes(1);
  expect(StorefrontPromotion.update).not.toHaveBeenCalled();
});
it('rechecks the customer after claiming, disabling an unused coupon if the address changes', async () => {
  cart.reload.mockImplementationOnce(async () => { cart.customer = { ...cart.customer, email: 'changed@example.test' }; return cart; });
  await expect(sendCartFollowup(cart.publicId)).rejects.toThrow('customer changed');
  expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled();
  expect(delivery.status).toBe('failed');
  expect(StorefrontPromotion.update).toHaveBeenCalledWith({ isActive: false }, { where: { id: 10 } });
});
it('rejects a coupon-name race without reusing another customer’s code', async () => {
  const preview = await previewCartFollowup(cart.publicId);
  occupied.add(preview.code);
  await expect(sendCartFollowup(cart.publicId, { version: preview.previewVersion, code: preview.code })).rejects.toThrow('another cart');
  expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled();
});
it('checks delivery history for every merged cart before issuing another offer', async () => {
  cart.metadata.mergedCartIds = [7]; delivery = { id: 'existing', cart_id: '7', status: 'sent' };
  await expect(sendCartFollowup(cart.publicId)).rejects.toThrow('already sent');
  expect(sequelize.query).toHaveBeenCalledWith(expect.stringContaining('cart_id IN (:ids)'), expect.objectContaining({ replacements: { ids: [1, 7] } }));
  expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled();
});
it.each(['optout', 'paid', 'processing', 'stale-preview', 'disabled'])('does not send for %s', async reason => {
  const preview = await previewCartFollowup(cart.publicId);
  if (reason === 'optout') blocked = true;
  if (reason === 'paid') (findPaidCartMatch as jest.Mock).mockResolvedValue({ id: 9 });
  if (reason === 'processing') (assertCartPaymentsEditable as jest.Mock).mockRejectedValue(new Error('Processing'));
  if (reason === 'stale-preview') cart.cart = { ...cart.cart, another: 'change' };
  if (reason === 'disabled') config.enabled = false;
  await expect(sendCartFollowup(cart.publicId, { version: preview.previewVersion, code: preview.code })).rejects.toThrow();
  expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled(); expect(occupied.size).toBe(0);
});
it('never runs or sends when development email isolation is enabled', async () => {
  process.env.DISABLE_OUTBOUND_EMAIL = 'true';
  expect(await runCartFollowups()).toBe(0);
  await expect(sendCartFollowup(cart.publicId)).rejects.toMatchObject({ status: 503 });
  expect(sequelize.transaction).not.toHaveBeenCalled(); expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled();
  expect((await previewCartFollowup(cart.publicId)).deliveryAvailable).toBe(false);
});
it('refreshes the configured batch size and creates no historical rows for ineligible carts', async () => {
  (getConfigValue as jest.Mock).mockImplementation(key => key === 'STOREFRONT_CART_FOLLOWUP_RULES' ? config
    : key === 'STOREFRONT_CART_FOLLOWUP_BATCH_SIZE' ? 3 : key === 'STOREFRONT_ABANDONED_CART_EMAIL_ENABLED' ? true : false);
  (StorefrontOngoingCart.findAll as jest.Mock).mockResolvedValue([{ ...cart, firstRecoverySentAt: new Date('2025-01-01') }]);
  expect(await runCartFollowups()).toBe(0);
  expect(StorefrontOngoingCart.findAll).toHaveBeenCalledWith(expect.objectContaining({ limit: 3 }));
  expect((sequelize.query as jest.Mock).mock.calls.some(([sql]) => sql.includes('INSERT INTO'))).toBe(false);
  expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled();
});
it('still releases stale claims while the follow-up is paused, without scanning or sending', async () => {
  config.enabled = false;
  expect(await runCartFollowups()).toBe(0);
  expect(sequelize.query).toHaveBeenCalledWith(expect.stringContaining("SET status='unknown'"), expect.anything());
  expect(StorefrontOngoingCart.findAll).not.toHaveBeenCalled();
  expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled();
});

it('uses a reusable group coupon for eight guests without allocating or disabling a personal coupon', async () => {
  config.productIds = [32];
  const groupRule = { ...structuredClone(DEFAULT_CART_FOLLOWUP), id: 'pub-group', name: 'Pub Crawl groups', enabled: true,
    startsAt: config.startsAt, productIds: [28], minGuests: 8,
    discount: { ...DEFAULT_CART_FOLLOWUP.discount, source: 'existing', promotionId: 55 } };
  config.additionalRules = [groupRule];
  cart.cart.items = [{ ...cart.cart.items[0], productId: 28, quantity: 8, total: 960, baseTotal: 960 }];
  cart.quoteSnapshot.items = cart.cart.items;
  (StorefrontPromotion.findByPk as jest.Mock).mockResolvedValue({ id: 55, code: 'GROUP-DISCOUNT-25', name: 'Group offer', isActive: true, metadata: { productIds: [28], minGuests: 8 } });
  (quoteStorefrontCart as jest.Mock).mockImplementation(async input => ({ currency: 'PLN', subtotal: 960, addonTotal: 0,
    total: input.discountCode ? 760 : 960, discountTotal: input.discountCode ? 200 : 0, items: cart.cart.items,
    discounts: input.discountCode ? [{ promotionId: 55, amount: 200, type: 'fixed', value: 25, applicationBasis: 'person' }] : [] }));
  const preview = await previewCartFollowup(cart.publicId);
  expect(preview).toMatchObject({ code: 'GROUP-DISCOUNT-25', discount: 200, total: 760 });
  await expect(sendCartFollowup(cart.publicId, { version: preview.previewVersion, code: preview.code })).resolves.toMatchObject({ status: 'sent' });
  expect(cart.metadata.recoveryOfferSent).toMatchObject({ promotionId: 55, code: 'GROUP-DISCOUNT-25', ruleId: 'pub-group' });
  expect((sequelize.query as jest.Mock).mock.calls.some(([sql]) => sql.includes('INSERT INTO storefront_promotions'))).toBe(false);
  expect(StorefrontPromotion.update).not.toHaveBeenCalled();
  await expect(sendCartFollowup(cart.publicId)).rejects.toThrow('already sent');
});

it('never falls through from an invalid selected reusable coupon to a generated code', async () => {
  config.discount = { ...config.discount, source: 'existing', promotionId: 55 };
  (StorefrontPromotion.findByPk as jest.Mock).mockResolvedValue(null);
  await expect(sendCartFollowup(cart.publicId)).rejects.toThrow('active reusable');
  expect(occupied.size).toBe(0);
  expect(deliverStorefrontCartRecoveryEmail).not.toHaveBeenCalled();
});
