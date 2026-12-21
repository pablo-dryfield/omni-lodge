import sequelize from '../../config/database';
import { getUsableOngoingCart } from '../../services/storefrontOngoingCartService';
import { quoteStorefrontCart } from '../../services/storefrontCommerceService';
import { recoveryCampaignMetadata, tagRecoveryEmailUrl } from '../../services/storefrontRecoveryAttribution';
import { recoverOngoingCart } from '../storefrontOngoingCartController';

jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn() } }));
jest.mock('../../models/StorefrontOngoingCart.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/StorefrontOrder.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/StorefrontPromotion.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../services/configService.js', () => ({ getConfigValue: jest.fn() }));
jest.mock('../../services/storefrontOngoingCartService.js', () => ({
  getUsableOngoingCart: jest.fn(), ongoingCartFingerprint: cart => JSON.stringify(cart),
  serializeOngoingCart: row => ({ publicId: row.publicId, attribution: row.attribution, cartVersion: JSON.stringify(row.cart) }),
}));
jest.mock('../../services/storefrontCommerceService.js', () => ({ quoteStorefrontCart: jest.fn() }));
jest.mock('../../services/storefrontCartRecoveryEmailService.js', () => ({}));
jest.mock('../../services/storefrontOngoingCartListService.js', () => ({}));
jest.mock('../../services/storefrontJourneyService.js', () => ({}));

const token = 'f2ce385d-b2d7-40d4-8156-ec9681753af1';
const id = '25ae7a5a-1dc8-4ef0-a404-5b0e1bf6af8d';
const transaction = { LOCK: { UPDATE: 'update' } };
const quote = quoteStorefrontCart as jest.Mock;
const getCart = getUsableOngoingCart as jest.Mock;
beforeEach(() => {
  jest.resetAllMocks();
  let locked = false;
  (sequelize.transaction as jest.Mock).mockImplementation(async fn => {
    locked = true;
    try { return await fn(transaction); } finally { locked = false; }
  });
  quote.mockImplementation(async cart => {
    expect(locked).toBe(false);
    const quantity = cart.items[0]?.quantity ?? 1;
    const discounts = cart.discountCode === 'LOCAL' ? [{ promotionId: 81 }] : [];
    return { total: quantity * 100 - discounts.length * 20, currency: 'PLN', discounts };
  });
});

it.each(['first', 'followup'] as const)('records %s email separately under a cart lock without overwriting concurrent metadata', async stage => {
  const rt = stage === 'first' ? token : `${token}.${'a'.repeat(64)}`;
  const url = tagRecoveryEmailUrl(`https://example.invalid/cart?recover=${id}&rt=${rt}`, stage);
  const attribution = { utm_source: 'Google Ads', utm_medium: 'cpc', gclid: 'click' };
  const stale = { publicId: id, recoveryToken: token, firstRecoverySentAt: new Date(), cart: { items: [] }, attribution };
  const current: any = { ...stale, metadata: { ...recoveryCampaignMetadata(null, url, stage), concurrentNote: 'Keep this' },
    update: jest.fn(async patch => Object.assign(current, patch)) };
  (getUsableOngoingCart as jest.Mock).mockResolvedValueOnce(stale).mockResolvedValueOnce(current);
  const json = jest.fn(), next = jest.fn();
  await recoverOngoingCart({ params: { publicId: id }, query: Object.fromEntries(new URL(url).searchParams) } as never, { json } as never, next);
  expect(next).not.toHaveBeenCalled();
  expect(getUsableOngoingCart).toHaveBeenLastCalledWith(id, transaction, true);
  expect(quote).toHaveBeenCalledTimes(1);
  expect(current.metadata).toMatchObject({ concurrentNote: 'Keep this', recoveryAcquisitionAttribution: attribution,
    recoveryEmailTouch: { stage, utm_medium: 'email' } });
  expect(current.attribution).toEqual(attribution);
  expect(json).toHaveBeenCalledWith({ ongoingCart: expect.objectContaining({ attribution,
    recoveryEmailAttribution: expect.objectContaining({ stage }) }) });
});

it('does not credit a fabricated UTM request without the sent cart token', async () => {
  const url = tagRecoveryEmailUrl(`https://example.invalid/cart?recover=${id}&rt=${token}`, 'first');
  const current: any = { publicId: id, recoveryToken: token, cart: { items: [] },
    metadata: recoveryCampaignMetadata(null, url, 'first'), update: jest.fn(async patch => Object.assign(current, patch)) };
  (getUsableOngoingCart as jest.Mock).mockResolvedValue(current);
  const json = jest.fn(), next = jest.fn();
  await recoverOngoingCart({ params: { publicId: id }, query: { ...Object.fromEntries(new URL(url).searchParams), rt: 'wrong' } } as never, { json } as never, next);
  expect(next).not.toHaveBeenCalled();
  expect(current.metadata.recoveryEmailTouch).toBeUndefined();
  expect(current.metadata.recoveryAcquisitionAttribution).toBeUndefined();
  expect(json.mock.calls[0][0].ongoingCart.recoveryEmailAttribution).toBeUndefined();
});

describe('concurrent changes during recovery pricing', () => {
  const version = 'a'.repeat(64);
  const url = tagRecoveryEmailUrl(`https://example.invalid/cart?recover=${id}&rt=${token}.${version}`, 'followup');
  const open = async () => {
    const json = jest.fn(), next = jest.fn();
    await recoverOngoingCart({ params: { publicId: id }, query: Object.fromEntries(new URL(url).searchParams) } as never,
      { json } as never, next);
    return { json, next, result: json.mock.calls[0]?.[0].ongoingCart };
  };
  const row = (quantity: number) => ({
    publicId: id, recoveryToken: token, firstRecoverySentAt: new Date('2026-12-19'),
    cart: { items: [{ productId: 28, quantity }] }, customer: { email: 'test@example.invalid' },
    attribution: { gclid: 'original' }, metadata: recoveryCampaignMetadata(null, url, 'followup'), update: jest.fn(),
  });
  const offer = (quantity: number) => ({
    code: 'LOCAL', promotionId: 81, previewVersion: version, applyAutomatically: true,
    cartFingerprint: JSON.stringify(row(quantity).cart),
  });

  it('discards the previous quote and coupon and returns the actual new selection with its own version', async () => {
    const old = { ...row(2), metadata: { ...row(2).metadata, recoveryOfferSent: offer(2) } };
    const changed = { ...old, cart: row(6).cart, update: jest.fn() };
    const saved = { ...changed, metadata: { ...changed.metadata, concurrentEvent: true,
      recoveryAcquisitionAttribution: { utm_source: 'first-campaign' } }, update: jest.fn() };
    getCart.mockResolvedValueOnce(old).mockResolvedValueOnce(changed).mockResolvedValueOnce(saved);
    const { result, next } = await open();
    expect(next).not.toHaveBeenCalled();
    expect(result).toMatchObject({ cartVersion: JSON.stringify(saved.cart), cart: saved.cart, currency: 'PLN', total: 600,
      quote: { total: 600, discounts: [] }, recoveryEmailAttribution: { stage: 'followup' } });
    expect(result.cart.discountCode).toBeUndefined();
    expect(quote.mock.calls.map(([cart]) => cart.items[0].quantity)).toEqual([2, 2, 6]);
    expect(changed.update).not.toHaveBeenCalled();
    expect(saved.update).toHaveBeenCalledTimes(1);
    expect(saved.update.mock.calls[0][0]).toMatchObject({ metadata: { concurrentEvent: true,
      recoveryAcquisitionAttribution: { utm_source: 'first-campaign' }, recoveryEmailTouch: { stage: 'followup' } } });
    expect(saved.update.mock.calls[0][0]).not.toHaveProperty('cart');
  });

  it('recomputes a newly sent historical offer without writing the preview into the saved selection', async () => {
    const initial = row(3);
    const current = { ...row(3), metadata: { ...initial.metadata, events: [
      { type: 'recovery_email_sent', details: { previewVersion: version, offer: offer(3) } },
    ] } };
    getCart.mockResolvedValueOnce(initial).mockResolvedValue(current);
    const { result, next } = await open();
    expect(next).not.toHaveBeenCalled();
    expect(result).toMatchObject({ cartVersion: JSON.stringify(current.cart), cart: { discountCode: 'LOCAL' },
      quote: { total: 280, discounts: [{ promotionId: 81 }] }, total: 280 });
    expect(current.update).toHaveBeenCalledTimes(1);
    expect(current.cart).not.toHaveProperty('discountCode');
    expect(current.update.mock.calls[0][0]).not.toHaveProperty('cart');
  });

  it('does not credit the old link or its offer after the recovery token is replaced', async () => {
    const initial = { ...row(2), metadata: { ...row(2).metadata, recoveryOfferSent: offer(2) } };
    const current = { ...initial, recoveryToken: id };
    getCart.mockResolvedValueOnce(initial).mockResolvedValue(current);
    const { result, next } = await open();
    expect(next).not.toHaveBeenCalled();
    expect(result.total).toBe(200);
    expect(result.cart.discountCode).toBeUndefined();
    expect(result.recoveryEmailAttribution).toBeUndefined();
    expect(current.update).toHaveBeenCalledWith({ openedAt: expect.any(Date) }, { transaction });
  });

  it('rejects repeated changes without emitting any stale cart or recording a touch', async () => {
    const first = row(1), second = row(2), third = row(3);
    getCart.mockResolvedValueOnce(first).mockResolvedValueOnce(second).mockResolvedValueOnce(third);
    const { json, next } = await open();
    expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 409 }));
    expect(json).not.toHaveBeenCalled();
    expect(quote).toHaveBeenCalledTimes(2);
    for (const cart of [first, second, third]) expect(cart.update).not.toHaveBeenCalled();
  });

  it('never records an open on a failed second quote', async () => {
    const changed = row(7);
    getCart.mockResolvedValueOnce(row(2)).mockResolvedValueOnce(changed);
    const failure = new Error('Sold out');
    quote.mockResolvedValueOnce({ currency: 'PLN', total: 200 }).mockRejectedValueOnce(failure);
    const { json, next } = await open();
    expect(next).toHaveBeenCalledWith(failure);
    expect(json).not.toHaveBeenCalled();
    expect(changed.update).not.toHaveBeenCalled();
  });
});
