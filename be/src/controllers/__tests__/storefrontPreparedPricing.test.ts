jest.mock('../../config/database.js', () => ({ __esModule: true, default: {
  transaction: jest.fn(async run => run({ LOCK: { UPDATE: 'UPDATE' } })),
} }));
jest.mock('../../models/StorefrontSavedCart.js', () => ({ __esModule: true, default: { create: jest.fn(), findAll: jest.fn(), findOne: jest.fn(), update: jest.fn() } }));
jest.mock('../../models/Product.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), findAll: jest.fn() } }));
jest.mock('../../models/StorefrontOrder.js', () => ({ __esModule: true, default: {} }));
jest.mock('../../models/AuditLog.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../services/storefrontCommerceService.js', () => ({ quoteStorefrontCart: jest.fn() }));
jest.mock('../../services/configService.js',()=>({...jest.requireActual('../../services/configService'),getConfigValue:jest.fn(()=>null),refreshConfigCacheKeys:jest.fn()}));
jest.mock('../../services/storefrontSavedCartService.js', () => ({
  ...jest.requireActual('../../services/storefrontSavedCartService'), getUsableSavedCart: jest.fn(),
}));
import StorefrontSavedCart from '../../models/StorefrontSavedCart';
import AuditLog from '../../models/AuditLog';
import Product from '../../models/Product';
import { quoteStorefrontCart } from '../../services/storefrontCommerceService';
import { getUsableSavedCart } from '../../services/storefrontSavedCartService';
import {jsonDigest} from '../../utils/canonicalJson';
import { createSavedCart, getPublicSavedCart, listSavedCarts, previewSavedCart } from '../storefrontSavedCartController';

const quote = { currency: 'PLN', subtotal: 500, addonTotal: 0, calculatedAmountBeforeDiscount: 600,
  amountBeforeDiscountOverride: 500, discountTotal: 50, total: 450, discountCode: 'TEN', discountCodes: ['TEN'],
  promotionId: 7, discounts: [], items: [{ productId: 28, productName: 'Pub Crawl', quantity: 5,
    experienceDate: '2030-12-28', experienceTime: '21:00', addons: [], options: {}, total: 500 }] };
const request = () => ({ body: { name: 'Private group', cart: { items: [] }, amountBeforeDiscountOverride: 500 },
  params: { publicId: '12345678-1234-4123-8123-123456789abc' }, authContext: { id: 7 } });
const response = () => ({ status: jest.fn().mockReturnThis(), json: jest.fn() });
beforeEach(() => {
  jest.clearAllMocks();
  (quoteStorefrontCart as jest.Mock).mockResolvedValue(quote);
  (StorefrontSavedCart.create as jest.Mock).mockImplementation(async values => ({
    ...values, id: 42, publicId: '12345678-1234-4123-8123-123456789abc',
  }));
});

it('refuses a manual price on products outside the creator’s assigned product types', async () => {
  (Product.findByPk as jest.Mock).mockResolvedValue({ id: 28, productTypeId: 1 });
  const res = response(), next = jest.fn();
  await createSavedCart({ ...request(), productTypeScope: [3] } as never, res as never, next);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({ status: 403 }));
  expect(StorefrontSavedCart.create).not.toHaveBeenCalled();
  expect(AuditLog.create).not.toHaveBeenCalled();
});

it('lists only prepared carts entirely within the viewer’s product scope', async () => {
  (Product.findAll as jest.Mock).mockResolvedValue([{ id: 28 }]);
  (StorefrontSavedCart.findAll as jest.Mock).mockResolvedValue([28, 32].map(id => ({
    id, name: `Product ${id}`, status: 'active', cart: { items: [{ productId: id }] },
    expiresAt: new Date('2030-12-31'), metadata: {}, total: 100, orderId: null,
  })));
  const res = response(), next = jest.fn();
  await listSavedCarts({ ...request(), productTypeScope: [3] } as never, res as never, next);
  expect(next).not.toHaveBeenCalled();
  expect(res.json).toHaveBeenCalledWith({ data: [expect.objectContaining({ name: 'Product 28' })] });
});

it('previews the staff price before the existing coupon calculation', async () => {
  const res = response(), next = jest.fn();
  await previewSavedCart(request() as never, res as never, next);
  expect(next).not.toHaveBeenCalled();
  expect(quoteStorefrontCart).toHaveBeenCalledWith({ items: [] }, undefined,
    expect.objectContaining({ amountBeforeDiscountOverride: 500 }));
  expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ quote: expect.objectContaining({ total: 450 }) }));
});

it('saves the negotiated price, calculated price and actor in the same audited transaction', async () => {
  const res = response(), next = jest.fn();
  await createSavedCart(request() as never, res as never, next);
  expect(next).not.toHaveBeenCalled();
  expect(StorefrontSavedCart.create).toHaveBeenCalledWith(expect.objectContaining({
    total: 450, isLocked: true, metadata: expect.objectContaining({ manualPricing: {
      amountBeforeDiscount: 500, calculatedAmountBeforeDiscount: 600, currency: 'PLN',
      createdByUserId: 7, createdAt: expect.any(String),
    } }),
  }), expect.objectContaining({ transaction: expect.anything() }));
  expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ actorId: 7,
    entityId: '42', action: 'storefront.prepared_cart.manual_price' }), expect.anything());
});

it('retains the saved price when a customer opens the prepared link', async () => {
  const saved = { cart: { items: [] }, currency: 'PLN', metadata: {
    manualPricing: { currency: 'PLN', amountBeforeDiscount: 500 },
  }, status: 'active', expiresAt: new Date('2030-12-28'), update: jest.fn() };
  (getUsableSavedCart as jest.Mock).mockResolvedValue(saved);
  const res = response(), next = jest.fn();
  await getPublicSavedCart(request() as never, res as never, next);
  expect(next).not.toHaveBeenCalled();
  expect(quoteStorefrontCart).toHaveBeenCalledWith(saved.cart, undefined,
    expect.objectContaining({ amountBeforeDiscountOverride: 500 }));
  expect(res.json).toHaveBeenCalledWith({ preparedCart: expect.objectContaining({
    locked: true, quote: expect.objectContaining({ subtotal: 500, discountTotal: 50, total: 450 }),
  }) });
});

it('does not create a payment link when the approved price or contents changed',async()=>{
  const res=response(),next=jest.fn();
  await createSavedCart({...request(),body:{...request().body,expectedQuoteFingerprint:jsonDigest({...quote,total:400})}} as never,res as never,next);
  expect(next).toHaveBeenCalledWith(expect.objectContaining({status:409}));expect(StorefrontSavedCart.create).not.toHaveBeenCalled();
});

it('accepts an exact approved quote without changing existing pricing or audit behaviour',async()=>{
  const res=response(),next=jest.fn();
  await createSavedCart({...request(),body:{...request().body,expectedQuoteFingerprint:jsonDigest(quote)}} as never,res as never,next);
  expect(next).not.toHaveBeenCalled();expect(StorefrontSavedCart.create).toHaveBeenCalledTimes(1);
});
