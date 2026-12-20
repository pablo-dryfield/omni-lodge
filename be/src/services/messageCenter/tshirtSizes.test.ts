jest.mock('../../config/database.js', () => ({ __esModule: true, default: { transaction: jest.fn(async fn => fn({})) } }));
jest.mock('../../models/Booking.js', () => ({ __esModule: true, default: { findByPk: jest.fn() } }));
jest.mock('../../models/BookingAddon.js', () => ({ __esModule: true, default: { findAll: jest.fn(async () => []) } }));
jest.mock('../../models/BookingEvent.js', () => ({ __esModule: true, default: { create: jest.fn() } }));
jest.mock('../../models/WhatsAppTemplate.js', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../configService.js', () => ({ getConfigValue: jest.fn(key => key === 'WHATSAPP_PHONE_NUMBER_ID' ? '123' : true), getConfigValueActor: jest.fn(() => 1), refreshConfigCacheKeys: jest.fn() }));
jest.mock('./store.js', () => ({ rows: jest.fn() }));
jest.mock('./access.js', () => ({ assertMessageAccess: jest.fn(), requestForActor: jest.fn() }));
jest.mock('./whatsapp.js', () => ({ whatsappAccount: () => 'account' }));
jest.mock('./policy.js', () => ({ contactKey: (_: string, phone: string) => phone, normalizeAddress: (_: string, phone: string) => /^\+\d+$/.test(phone) ? phone : null, seal: JSON.stringify, payloadHash: JSON.stringify }));
import Booking from '../../models/Booking.js';
import BookingEvent from '../../models/BookingEvent.js';
import WhatsAppTemplate from '../../models/WhatsAppTemplate.js';
import { rows } from './store.js';
import { acceptTshirtSizeReply, guardTshirtSizeDispatch } from './tshirtSizes.js';
import type { NormalizedWhatsAppMessageEvent } from '../../types/whatsapp.js';
const id = 'a29960ad-3333-490e-ac2f-380da993cd37', nonce = 'b29960ad-3333-490e-ac2f-380da993cd37';
let item: Record<string, any>, booking: Record<string, any>;
const event = (size = 'M', patch = {}): NormalizedWhatsAppMessageEvent => ({ kind: 'message', source: 'messages', direction: 'inbound', action: 'create', phoneNumberId: '123', wabaId: '1', timestamp: new Date(), senderWaId: '48123456789', recipientWaId: null, contactName: null, text: size, messageType: 'button', messageId: 'wamid.reply', targetMessageId: null, contextMessageId: 'wamid.prompt', content: { payload: `ktk-shirt:${id}:${nonce}:${size}` }, ...patch });
beforeEach(() => {
  jest.clearAllMocks();
  item = { id, booking_id: 42, addon_id: 2, quantity: 2, selected_sizes: [], nonce, status: 'waiting', account_key: 'account', contact_key: '+48123456789', created_at: new Date(Date.now() - 60000).toISOString() };
  booking = { id: 42, platform: 'getyourguide', status: 'confirmed', paymentStatus: 'paid', guestPhone: '+48123456789', priceGross: '360.00', partySizeTotal: 2,
    addonsSnapshot: { addons: [{ addonId: 2, name: 'T-Shirts', quantity: 2, totalPrice: 120 }] }, update: jest.fn(async function (this: any, patch: any) { Object.assign(this, patch); }) };
  (Booking.findByPk as jest.Mock).mockImplementation(async () => booking);
  (rows as jest.Mock).mockImplementation(async (sql: string, values: any) => {
    if (sql.startsWith('SELECT * FROM booking_tshirt_size_requests')) return [item];
    if (sql.startsWith('UPDATE booking_tshirt_size_requests SET selected_sizes')) Object.assign(item, { selected_sizes: JSON.parse(values.selected), nonce: values.nonce, status: 'pending' });
    return [];
  });
});
it('saves preferred sizes without changing money, guests or attended stock', async () => {
  await acceptTshirtSizeReply(event());
  expect(booking.addonsSnapshot.addons[0]).toMatchObject({ quantity: 2, totalPrice: 120, variants: [{ value: 'M', quantity: 1 }], sizeSelectionComplete: false });
  expect(booking.priceGross).toBe('360.00'); expect(booking.partySizeTotal).toBe(2);
  expect(booking.update.mock.calls[0][0]).toEqual({ addonsSnapshot: expect.any(Object) });
  expect(BookingEvent.create).toHaveBeenCalledTimes(1);
  await acceptTshirtSizeReply(event());
  expect(BookingEvent.create).toHaveBeenCalledTimes(1);
});
it('accepts mixed sizes on the next prompt and finishes the exact purchased quantity', async () => {
  item.selected_sizes = ['M'];
  await acceptTshirtSizeReply(event('XL'));
  expect(booking.addonsSnapshot.addons[0]).toMatchObject({ variants: [{ value: 'M', quantity: 1 }, { value: 'XL', quantity: 1 }], sizeSelectionComplete: true });
});
it.each([
  { senderWaId: '48999999999' }, { phoneNumberId: 'other' }, { source: 'history' }, { direction: 'outbound' },
  { action: 'edit' }, { content: { payload: 'M' } }, { timestamp: new Date(0) },
])('ignores a wrong recipient, history or untrusted callback: %j', async patch => {
  await acceptTshirtSizeReply(event('M', patch)); expect(BookingEvent.create).not.toHaveBeenCalled();
});
it.each(['cancelled', 'completed'])('ignores an already closed size request: %s', async status => {
  item.status = status; await acceptTshirtSizeReply(event()); expect(booking.update).not.toHaveBeenCalled();
});
it('keeps cancelled bookings in the chat without applying the callback', async () => {
  booking.status = 'cancelled'; await acceptTshirtSizeReply(event()); expect(booking.update).not.toHaveBeenCalled();
});
it('creates five distinct send-time button payloads only for the current approved prompt', async () => {
  item.status = 'queued';
  (WhatsAppTemplate.findOne as jest.Mock).mockResolvedValue({ metaTemplateId: '3062009100802260', components: [{ type: 'BUTTONS', buttons: ['S','M','L','XL','XXL'].map(text => ({ type: 'QUICK_REPLY', text })) }] });
  const payload = await guardTshirtSizeDispatch(id, nonce, '+48123456789', 1);
  expect(payload).toMatchObject({ templateId: '3062009100802260', bookingConsentOnly: true, whatsappBookingId: 42 });
  expect((payload.templateDelivery?.components as unknown[])).toHaveLength(5);
  expect(JSON.stringify(payload.templateDelivery)).toContain(`ktk-shirt:${id}:${nonce}:XXL`);
  await expect(guardTshirtSizeDispatch(id, 'old-prompt', '+48123456789', 1)).rejects.toThrow('replaced');
});
