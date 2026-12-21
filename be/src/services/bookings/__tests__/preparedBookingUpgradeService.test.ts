jest.mock('../../../config/database.js', () => ({ __esModule: true, default: { query: jest.fn(), transaction: jest.fn() } }));
jest.mock('../../../models/Booking.js', () => ({ __esModule: true, default: { findByPk: jest.fn(), findAll: jest.fn() } }));
jest.mock('../../../models/BookingAddon.js', () => ({ __esModule: true, default: { findAll: jest.fn(), create: jest.fn(), destroy: jest.fn() } }));
jest.mock('../../../models/BookingEvent.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../../models/AuditLog.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../../models/StorefrontOrder.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../../models/StorefrontSavedCart.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../localBookingActionPolicy.js', () => ({ assertBookingManagementAccess: jest.fn() }));
jest.mock('../../productScopeService.js', () => ({ requireProductAccess: jest.fn() }));
jest.mock('../../../finance/services/stripeClient.js', () => ({ getStorefrontStripeClient: jest.fn() }));

import database from '../../../config/database';
import Booking from '../../../models/Booking';
import BookingAddon from '../../../models/BookingAddon';
import BookingEvent from '../../../models/BookingEvent';
import StorefrontOrder from '../../../models/StorefrontOrder';
import StorefrontSavedCart from '../../../models/StorefrontSavedCart';
import AuditLog from '../../../models/AuditLog';
import { getStorefrontStripeClient } from '../../../finance/services/stripeClient';
import { assertBookingManagementAccess } from '../../localBookingActionPolicy';
import { bookingUpgradeFingerprint } from '../bookingUpgradePolicy';
import { acceptPreparedUpgradeReview, assertPreparedUpgradeRefundSource, disablePreparedBookingUpgrade,
  previewPreparedBookingUpgrade, quotePreparedBookingUpgrade, recordPreparedUpgradeStripeFee,
  settlePreparedBookingUpgrade, suppressPreparedUpgradeProviderReplay } from '../preparedBookingUpgradeService';

const tx = { LOCK: { UPDATE: 'UPDATE' } };
const record = (values: Record<string, any>): any => {
  const row: any = { ...values };
  row.toJSON = () => Object.fromEntries(Object.entries(row).filter(([, value]) => typeof value !== 'function'));
  row.get = (key: string) => row[key];
  row.update = jest.fn(async value => { Object.assign(row, value); return row; });
  return row;
};
let original: any, replacement: any, order: any, saved: any, requestRow: any, originalAddons: any[], aliases: any[];
const retrieve = jest.fn(), cancel = jest.fn();
const quote: any = { currency: 'PLN', subtotal: 500, addonTotal: 0, discountTotal: 0, total: 500,
  items: [{ productId: 32, quantity: 2, total: 500 }] };
const req = { authContext: { id: 7 } };

beforeEach(() => {
  jest.resetAllMocks();
  original = record({ id: 10, platform: 'viator', platformBookingId: 'BR-SYNTHETIC-1', platformOrderId: 'BR-0000000000', productId: 32, productName: 'NYE Pub Crawl',
    experienceDate: '2026-12-31', experienceStartAt: '2026-12-31T20:00:00.000Z', partySizeTotal: 2, partySizeAdults: 2,
    status: 'confirmed', paymentStatus: 'paid', currency: 'PLN', priceGross: '213', priceNet: '213', baseAmount: '213',
    refundedAmount: null, attendedTotal: 0, commissionAmount: null, processingFee: null, notes: '',
    addonsSnapshot: { addons: [{ name: 'Cocktails', quantity: 2 }] } });
  replacement = record({ ...original.toJSON(), id: 20, platform: 'omnilodge', platformBookingId: 'upgrade-order-1', platformOrderId: 'upgrade-order',
    experienceStartAt: '2026-12-31T18:30:00.000Z', priceGross: '500', priceNet: '500', baseAmount: '500', addonsAmount: '0',
    commissionAmount: '0', addonsSnapshot: { addons: [] }, discountAmount: '0', discountCode: null });
  originalAddons = [record({ id: 55, bookingId: 10, platformAddonName: 'Cocktails', quantity: 2 })];
  const snapshot = { booking: original.toJSON(), addons: originalAddons.map(row => row.toJSON()) };
  requestRow = { id: '17', original_booking_id: '10', saved_cart_id: '5', order_id: '9', status: 'active', principal_choice: 'existing',
    prior_payment_amount: '300', prior_commission_amount: '87', original_fingerprint: bookingUpgradeFingerprint(snapshot.booking, snapshot.addons),
    original_snapshot: snapshot, original_processing_fee: '0', original_fee_currency: 'PLN',
    additional_processing_fee: null, additional_fee_currency: null, principal_booking_id: null, created_by: 7,
    reason: 'Gross customer payment 300 verified against provider receipt; upgrade 19:30 without Cocktails.', settled_at: '2026-12-21T10:00:00Z' };
  order = record({ id: 9, publicId: 'upgrade-order', status: 'confirmed', paymentStatus: 'paid', total: '200', currency: 'PLN', stripePaymentIntentId: 'pi_Upgrade',
    metadata: { bookingUpgradeRequestId: '17', totalBeforeCredit: 500, priorPaymentCredit: 300, stripeMode: 'live' } });
  saved = record({ id: 5, publicId: 'prepared', currency: 'PLN', status: 'active', orderId: 9,
    metadata: { bookingUpgradeRequestId: '17' }, cart: { items: [] } });
  aliases = [];
  (Booking.findByPk as jest.Mock).mockImplementation(async id => Number(id) === 10 ? original : Number(id) === 20 ? replacement : null);
  (Booking.findAll as jest.Mock).mockResolvedValue([replacement]);
  (BookingAddon.findAll as jest.Mock).mockImplementation(async options => Number(options.where.bookingId) === 10 ? originalAddons : []);
  (BookingAddon.destroy as jest.Mock).mockImplementation(async () => { originalAddons = []; });
  (StorefrontOrder.findByPk as jest.Mock).mockResolvedValue(order);
  (StorefrontSavedCart.findByPk as jest.Mock).mockResolvedValue(saved);
  (database.transaction as jest.Mock).mockImplementation(run => run(tx));
  (getStorefrontStripeClient as jest.Mock).mockReturnValue({ paymentIntents: { retrieve, cancel } });
  retrieve.mockResolvedValue({ id: 'pi_Upgrade', status: 'succeeded', livemode: true, currency: 'pln', amount: 20000, amount_received: 20000,
    metadata: { orderPublicId: 'upgrade-order', orderId: '9' },
    latest_charge: { id: 'ch_Upgrade', payment_intent: 'pi_Upgrade', paid: true, captured: true, amount: 20000, amount_captured: 20000,
      currency: 'pln', livemode: true, amount_refunded: 0 } });
  (database.query as jest.Mock).mockImplementation(async (sql: string, options: any) => {
    const p = options.replacements;
    if (sql.startsWith('SELECT 1 FROM booking_merges')) return aliases.filter(row => Number(row.source) === Number(p.id));
    if (sql.startsWith('SELECT 1 FROM booking_balance')) return [];
    if (sql.startsWith('SELECT * FROM booking_upgrade_requests')) return [requestRow];
    if (sql.startsWith('SELECT settled_at')) return [{ settled_at: requestRow.settled_at }];
    if (sql.startsWith('INSERT INTO booking_merges')) { aliases.push({ ...p }); return [{ source_booking_id: p.source }]; }
    if (sql.startsWith('DELETE FROM booking_merges')) { aliases = aliases.filter(row => Number(row.source) !== Number(p.source)); return []; }
    if (sql.startsWith('UPDATE booking_upgrade_requests r SET additional_processing_fee')) {
      requestRow.additional_processing_fee = String(p.fee); requestRow.additional_fee_currency = p.currency; return [requestRow];
    }
    if (sql.startsWith('UPDATE booking_upgrade_requests SET original_processing_fee')) return [];
    if (sql.startsWith('WITH RECURSIVE chain')) return [{ id: String(requestRow.principal_booking_id) }];
    if (sql.startsWith('UPDATE booking_upgrade_requests')) {
      if (sql.includes("status='needs_review'")) requestRow.status = 'needs_review';
      if (sql.includes("status='settled'")) { requestRow.status = 'settled'; requestRow.principal_booking_id = String(p.principal); }
      if (sql.includes("status='disabled'")) requestRow.status = 'disabled';
      if (sql.includes("status='active'")) { requestRow.status = 'active'; requestRow.original_fingerprint = p.fingerprint; requestRow.reason = p.reason; }
      return [requestRow];
    }
    return [];
  });
});

it('keeps the original Viator identity, moves its experience and removes old Cocktails while preserving both payment legs', async () => {
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  expect(original).toMatchObject({ id: 10, platform: 'viator', experienceStartAt: '2026-12-31T18:30:00.000Z', priceGross: '500', priceNet: '500',
    paymentStatus: 'paid', commissionAmount: '87', partySizeTotal: 2, addonsSnapshot: { addons: [] } });
  expect(originalAddons).toHaveLength(0);
  expect(aliases).toMatchObject([{ source: 20, primary: 10 }]);
  expect(JSON.parse(aliases[0].snapshot)).toMatchObject({ original: { addons: [{ quantity: 2 }] }, priorPaymentAmount: 300, additionalPayment: 200 });
  expect(order.metadata.bookingUpgradePrincipalId).toBe(10);
  expect(order.total).toBe('200');
  expect(retrieve).not.toHaveBeenCalled();
});

it('keeps the new OmniLodge booking as principal and excludes the old booking and add-ons without deleting their history', async () => {
  requestRow.principal_choice = 'new';
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  expect(replacement).toMatchObject({ id: 20, platform: 'omnilodge', partySizeTotal: 2, priceGross: '500', commissionAmount: '87', addonsSnapshot: { addons: [] } });
  expect(aliases).toMatchObject([{ source: 10, primary: 20 }]);
  expect(BookingAddon.destroy).not.toHaveBeenCalled();
  expect(originalAddons).toHaveLength(1);
  expect(order.metadata.bookingUpgradePrincipalId).toBe(20);
});

it('is idempotent after settlement and preserves later staff amendments', async () => {
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  original.experienceStartAt = '2027-01-01T20:00:00.000Z';
  const count = (BookingEvent.create as jest.Mock).mock.calls.length;
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  expect(original.experienceStartAt).toBe('2027-01-01T20:00:00.000Z');
  expect(aliases).toHaveLength(1);
  expect((BookingEvent.create as jest.Mock).mock.calls).toHaveLength(count);
});

it('holds a paid upgrade for review if the original changed and never makes a second active visit', async () => {
  original.partySizeTotal = 3;
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  expect(original.partySizeTotal).toBe(3);
  expect(BookingAddon.destroy).not.toHaveBeenCalled();
  expect(aliases).toMatchObject([{ source: 20, primary: 10 }]);
  expect(order).toMatchObject({ status: 'requires_review', paymentStatus: 'paid', metadata: { bookingUpgradeNeedsReview: true } });
  expect(requestRow.status).toBe('needs_review');
  order.status = 'confirmed'; // A repeated generic paid-order callback starts here.
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  expect(order.status).toBe('requires_review');
  expect(aliases).toHaveLength(1);
});

it('rejects a changed original before checkout without accessing Stripe or altering the booking', async () => {
  original.partySizeTotal = 3;
  await expect(quotePreparedBookingUpgrade(saved, quote)).rejects.toMatchObject({ status: 409 });
  expect(original.update).not.toHaveBeenCalled();
  expect(getStorefrontStripeClient).not.toHaveBeenCalled();
});

it.each(['channelId', 'platformOrderId', 'paymentMethod'])('rejects a changed original payment identity before checkout: %s', async field => {
  original[field] = field === 'channelId' ? 99 : 'changed';
  await expect(quotePreparedBookingUpgrade(saved, quote)).rejects.toMatchObject({ status: 409 });
  expect(getStorefrontStripeClient).not.toHaveBeenCalled();
});

it('keeps integrated partner orders in the partner amendment workflow that owns their ledger', async () => {
  original.platformOrderId = '11111111-2222-4333-8444-555555555555';
  const base = (database.query as jest.Mock).getMockImplementation()!;
  (database.query as jest.Mock).mockImplementation((sql, options) => sql.startsWith('SELECT 1 FROM storefront_orders')
    ? Promise.resolve([{ '?column?': 1 }]) : base(sql, options));
  await expect(quotePreparedBookingUpgrade(saved, quote)).rejects.toThrow('partner amendment workflow');
  expect(getStorefrontStripeClient).not.toHaveBeenCalled();
});

it('holds mismatched payment totals and refuses review approval instead of confirming an underpaid upgrade', async () => {
  order.total = '100';
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  expect(order.status).toBe('requires_review');
  expect(original.priceGross).toBe('213');
  const expected = bookingUpgradeFingerprint(original.toJSON(), originalAddons.map(row => row.toJSON()));
  await expect(acceptPreparedUpgradeReview(req as never, saved, expected, 'Reviewed payment sources.')).rejects.toThrow('financial reconciliation');
  expect(getStorefrontStripeClient).not.toHaveBeenCalled();
});

it('does not approve a held upgrade when its additional Stripe receipt was refunded', async () => {
  original.partySizeTotal = 3;
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  const expected = bookingUpgradeFingerprint(original.toJSON(), originalAddons.map(row => row.toJSON()));
  const receipt = await retrieve();
  retrieve.mockResolvedValue({ ...receipt, latest_charge: { ...receipt.latest_charge, amount_refunded: 100 } });
  await expect(acceptPreparedUpgradeReview(req as never, saved, expected, 'Reviewed the payment.')).rejects.toMatchObject({ status: 409 });
  expect(requestRow.status).toBe('needs_review');
  expect(original.priceGross).toBe('213');
});

it('does not expose original booking details without management access', async () => {
  (assertBookingManagementAccess as jest.Mock).mockRejectedValue(Object.assign(new Error('Forbidden'), { status: 403 }));
  await expect(previewPreparedBookingUpgrade(req as never, { bookingId: 10, principal: 'existing', priorPaymentAmount: 300, priorCommissionAmount: 87, reason: 'Verified gross payment' }, quote)).rejects.toMatchObject({ status: 403 });
  expect(getStorefrontStripeClient).not.toHaveBeenCalled();
});

it('retains the pledged credit when cancelling an uncertain payment fails', async () => {
  order.paymentStatus = 'unpaid';
  retrieve.mockResolvedValue({ id: 'pi_Upgrade', status: 'requires_payment_method' });
  cancel.mockRejectedValue(new Error('Network outcome unknown'));
  await expect(disablePreparedBookingUpgrade(saved, 7)).rejects.toThrow('unknown');
  expect(requestRow.status).toBe('active');
  expect(saved.update).not.toHaveBeenCalled();
});

it('disables the prepared upgrade only after its unpaid Stripe intent is cancelled', async () => {
  order.paymentStatus = 'unpaid';
  retrieve.mockResolvedValue({ id: 'pi_Upgrade', status: 'requires_payment_method' });
  cancel.mockResolvedValue({ id: 'pi_Upgrade', status: 'canceled' });
  await disablePreparedBookingUpgrade(saved, 7);
  expect(requestRow.status).toBe('disabled');
  expect(saved.status).toBe('disabled');
  expect(order.status).toBe('cancelled');
  expect(cancel.mock.invocationCallOrder[0]).toBeLessThan((database.transaction as jest.Mock).mock.invocationCallOrder[0]);
});

it('requires receipt-level reconciliation for automatic refunds of composite payments', () => {
  expect(() => assertPreparedUpgradeRefundSource({ notes: '[Booking upgrade #17]' } as never)).toThrow('not one Stripe charge');
  expect(() => assertPreparedUpgradeRefundSource(original)).not.toThrow();
});

it('suppresses an older provider replay and surfaces a new provider amendment for manual reconciliation', async () => {
  original.notes = '[Booking upgrade #17]';
  expect(await suppressPreparedUpgradeProviderReplay(original, new Date('2026-12-20'), tx as never)).toBe(true);
  await expect(suppressPreparedUpgradeProviderReplay(original, new Date('2026-12-22'), tx as never)).rejects.toMatchObject({ status: 409 });
});

it('adds the additional Stripe fee to the canonical booking once, without charging commission on the earlier payment twice', async () => {
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  await recordPreparedUpgradeStripeFee(replacement, '6.20', 'PLN', tx as never);
  expect(original).toMatchObject({ processingFee: '6.20', processingFeeCurrency: 'PLN', commissionAmount: '87' });
  await recordPreparedUpgradeStripeFee(replacement, '6.20', 'PLN', tx as never);
  expect(original.processingFee).toBe('6.20');
});

it('aggregates repeated upgrade receipts once each without reusing an earlier aggregate as a receipt', async () => {
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  const first = { ...requestRow, id: '16', original_processing_fee: '3.10', additional_processing_fee: '4.20',
    additional_fee_currency: 'PLN', original_snapshot: {} };
  requestRow.original_snapshot.previousUpgradeId = '16';
  requestRow.original_processing_fee = '7.30'; // Prior aggregate; the chain must use individual legs.
  const base = (database.query as jest.Mock).getMockImplementation()!;
  (database.query as jest.Mock).mockImplementation((sql, options) => sql === 'SELECT * FROM booking_upgrade_requests WHERE id=:id'
    ? Promise.resolve([first]) : base(sql, options));
  await recordPreparedUpgradeStripeFee(replacement, '6.20', 'PLN', tx as never);
  expect(original.processingFee).toBe('13.50');
  await recordPreparedUpgradeStripeFee(replacement, '6.20', 'PLN', tx as never);
  expect(original.processingFee).toBe('13.50');
});

it.each(['unknown', 'currency', 'missing', 'cycle'])('leaves aggregate fees unknown for an incomplete receipt chain: %s', async scenario => {
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  requestRow.original_snapshot.previousUpgradeId = '16';
  const earlier = { ...requestRow, id: '16', original_snapshot: scenario === 'cycle' ? { previousUpgradeId: '16' } : {},
    original_processing_fee: '3.10', additional_processing_fee: scenario === 'unknown' ? null : '4.20',
    additional_fee_currency: scenario === 'currency' ? 'EUR' : 'PLN' };
  const base = (database.query as jest.Mock).getMockImplementation()!;
  (database.query as jest.Mock).mockImplementation((sql, options) => sql === 'SELECT * FROM booking_upgrade_requests WHERE id=:id'
    ? Promise.resolve(scenario === 'missing' ? [] : [earlier]) : base(sql, options));
  await recordPreparedUpgradeStripeFee(replacement, '6.20', 'PLN', tx as never);
  expect(original).toMatchObject({ processingFee: null, processingFeeCurrency: null });
});

it('reverifies a received payment before resolving a held upgrade and can switch the provisional alias to the new principal', async () => {
  requestRow.principal_choice = 'new'; original.partySizeTotal = 3;
  await settlePreparedBookingUpgrade(order, [replacement], tx as never);
  const expected = bookingUpgradeFingerprint(original.toJSON(), originalAddons.map(row => row.toJSON()));
  await acceptPreparedUpgradeReview(req as never, saved, expected, 'Verified prior payment and customer final selection again.');
  expect(retrieve).toHaveBeenCalledWith('pi_Upgrade', { expand: ['latest_charge'] });
  expect(aliases).toMatchObject([{ source: 10, primary: 20 }]);
  expect(aliases).toHaveLength(1);
  expect(requestRow.status).toBe('settled');
  expect(order).toMatchObject({ status: 'confirmed', paymentStatus: 'paid', metadata: { bookingUpgradeNeedsReview: false, bookingUpgradePrincipalId: 20 } });
  expect(AuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'booking.upgrade.review_approved', actorId: 7 }), expect.anything());
});
