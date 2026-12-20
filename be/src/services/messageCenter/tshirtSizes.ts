import { randomUUID } from 'node:crypto';
import type { Transaction } from 'sequelize';
import database from '../../config/database.js';
import Booking from '../../models/Booking.js';
import BookingAddon from '../../models/BookingAddon.js';
import BookingEvent from '../../models/BookingEvent.js';
import WhatsAppTemplate from '../../models/WhatsAppTemplate.js';
import HttpError from '../../errors/HttpError.js';
import { getConfigValue, getConfigValueActor, refreshConfigCacheKeys } from '../configService.js';
import { rows } from './store.js';
import { contactKey, normalizeAddress, payloadHash, seal } from './policy.js';
import { assertMessageAccess, requestForActor } from './access.js';
import { whatsappAccount } from './whatsapp.js';
import { TSHIRT_SIZES, parseSizeReply, selectedSizeVariants, sizeReplyPayload, type TshirtSize } from './tshirtSizePolicy.js';
import type { DispatchPayload } from './types.js';
import type { NormalizedWhatsAppMessageEvent } from '../../types/whatsapp.js';

type SizeRequest = { id: string; booking_id: number; addon_id: number; quantity: number; selected_sizes: TshirtSize[];
  nonce: string; status: string; account_key: string | null; contact_key: string | null; campaign_id: string | null; created_at: string };
const KEYS = ['GYG_TSHIRT_SIZE_FOLLOWUP_ENABLED', 'GYG_TSHIRT_SIZE_TEMPLATE_NAME', 'GYG_TSHIRT_SIZE_TEMPLATE_LANGUAGE', 'MESSAGE_CENTER_ENABLED', 'WHATSAPP_WABA_ID', 'WHATSAPP_PHONE_NUMBER_ID'];
const object = (v: unknown): Record<string, unknown> => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : {};

/** Enqueued inside the canonical live API booking transaction, never by scanning historical bookings. */
export async function registerTshirtSizeRequests(booking: Booking, addonIds: number[], transaction: Transaction) {
  const addons = Array.isArray(booking.addonsSnapshot?.addons) ? booking.addonsSnapshot.addons as Record<string, unknown>[] : [];
  for (const addonId of addonIds) {
    const addon = addons.find(a => a.addonId === addonId && !a.requiresReview);
    const quantity = Number(addon?.quantity ?? 0);
    if (!Number.isSafeInteger(quantity) || quantity <= 0) continue;
    await rows(`INSERT INTO booking_tshirt_size_requests(id,booking_id,addon_id,quantity,nonce)
      VALUES(:id,:booking,:addon,:quantity,:nonce) ON CONFLICT(booking_id,addon_id) DO NOTHING RETURNING id`,
    { id: randomUUID(), booking: booking.id, addon: addonId, quantity, nonce: randomUUID() }, transaction);
    const [existing] = await rows<SizeRequest>('SELECT * FROM booking_tshirt_size_requests WHERE booking_id=:booking AND addon_id=:addon FOR UPDATE', { booking: booking.id, addon: addonId }, transaction);
    if (existing && existing.quantity !== quantity) {
      await rows("UPDATE booking_tshirt_size_requests SET quantity=:quantity,selected_sizes=CAST(:selected AS jsonb),nonce=:nonce,status='pending',campaign_id=NULL,last_error=NULL,updated_at=now() WHERE id=:id RETURNING id",
        { id: existing.id, quantity, selected: JSON.stringify(existing.selected_sizes.slice(0, quantity)), nonce: randomUUID() }, transaction);
    }
    const selected = existing?.selected_sizes.slice(0, quantity) ?? [];
    if (selected.length) {
      const variants = selectedSizeVariants(selected);
      booking.addonsSnapshot = { ...booking.addonsSnapshot, addons: addons.map(a => a.addonId === addonId ? { ...a, variants, sizeSelectionSource: 'whatsapp', sizeSelectionComplete: selected.length === quantity } : a) };
      await booking.save({ fields: ['addonsSnapshot'], transaction });
      addons.splice(0, addons.length, ...(booking.addonsSnapshot.addons as Record<string, unknown>[]));
      const ledger = await BookingAddon.findAll({ where: { bookingId: booking.id, addonId }, transaction, lock: true });
      for (const row of ledger) if (row.metadata?.source === 'getyourguide-api') await row.update({ metadata: { ...row.metadata, variants, sizeSelectionSource: 'whatsapp' } }, { transaction });
    }
  }
}

async function configuration() {
  await refreshConfigCacheKeys(KEYS);
  if (getConfigValue('GYG_TSHIRT_SIZE_FOLLOWUP_ENABLED') !== true || getConfigValue('MESSAGE_CENTER_ENABLED') !== true)
    throw new HttpError(409, 'Automatic T-shirt size requests are paused.');
  const actor = getConfigValueActor('GYG_TSHIRT_SIZE_FOLLOWUP_ENABLED');
  if (!actor) throw new HttpError(409, 'An administrator must enable T-shirt size requests in Control Panel.');
  await assertMessageAccess(await requestForActor(actor), 'create');
  return actor;
}

async function currentBooking(item: SizeRequest, transaction?: Transaction) {
  const booking = await Booking.findByPk(item.booking_id, { transaction, ...(transaction ? { lock: true } : {}) });
  if (!booking || booking.platform !== 'getyourguide' || booking.status === 'cancelled'
      || !['paid', 'partial', 'deposit'].includes(String(booking.paymentStatus))) throw new HttpError(409, 'The GetYourGuide booking is no longer eligible.');
  if ((await rows('SELECT 1 FROM booking_merges WHERE source_booking_id=:id LIMIT 1', { id: booking.id }, transaction)).length)
    throw new HttpError(409, 'This booking was merged. Staff must collect sizes on the surviving booking.');
  const addons = Array.isArray(booking.addonsSnapshot?.addons) ? booking.addonsSnapshot.addons as Record<string, unknown>[] : [];
  const addon = addons.find(a => a.addonId === item.addon_id && !a.requiresReview);
  if (Number(addon?.quantity) !== item.quantity) throw new HttpError(409, 'The T-shirt order quantity changed. Staff must review the size request.');
  return booking;
}

async function render(item: SizeRequest): Promise<{ address: string; account: string; payload: DispatchPayload }> {
  const booking = await currentBooking(item);
  const address = normalizeAddress('whatsapp', booking.guestPhone);
  if (!address) throw new HttpError(409, 'Save the customer phone number with its + country code, or request sizes by email.');
  const account = whatsappAccount(), key = contactKey('whatsapp', address);
  if (item.account_key && (item.account_key !== account || item.contact_key !== key)) throw new HttpError(409, 'The WhatsApp account or customer phone changed. Staff must review the request.');
  const prefix: DispatchPayload = { text: '', subject: '', mode: 'new', consentConfirmed: true, bookingConsentOnly: true, whatsappBookingId: booking.id, tshirtSizeDeliveryId: item.id, tshirtSizeNonce: item.nonce };
  if (item.selected_sizes.length === 0) {
    const template = await WhatsAppTemplate.findOne({ where: { wabaId: String(getConfigValue('WHATSAPP_WABA_ID')), name: String(getConfigValue('GYG_TSHIRT_SIZE_TEMPLATE_NAME')), language: String(getConfigValue('GYG_TSHIRT_SIZE_TEMPLATE_LANGUAGE')), status: 'APPROVED' } });
    const buttons = template?.components.find(c => String(c.type).toUpperCase() === 'BUTTONS')?.buttons;
    if (!template || !Array.isArray(buttons) || buttons.length !== TSHIRT_SIZES.length || buttons.some((b, i) => object(b).type !== 'QUICK_REPLY' || object(b).text !== TSHIRT_SIZES[i]))
      throw new HttpError(409, 'The T-shirt size template must be approved and contain S, M, L, XL and XXL quick replies in that order.');
    return { address, account, payload: { ...prefix, templateId: template.metaTemplateId,
      templateDelivery: { components: TSHIRT_SIZES.map((size, index) => ({ type: 'button', sub_type: 'quick_reply', index: String(index), parameters: [{ type: 'payload', payload: sizeReplyPayload(item.id, item.nonce, size) }] })) } } };
  }
  const summary = selectedSizeVariants(item.selected_sizes).map(v => `${v.value} × ${v.quantity}`).join(', ');
  const complete = item.selected_sizes.length === item.quantity;
  const text = complete ? `Thank you! Your preferred T-shirt sizes for booking ${booking.id}: ${summary}. Our team will arrange fulfilment. If you need a change, reply here.`
    : `Booking ${booking.id} · T-shirt ${item.selected_sizes.length + 1} of ${item.quantity}\nSaved: ${summary}\nChoose the size for the next T-shirt.`;
  return { address, account, payload: { ...prefix, text, whatsapp: complete ? { type: 'text', content: { body: text } }
    : { type: 'interactive', content: { type: 'list', body: { text }, action: { button: 'Choose size', sections: [{ title: 'T-shirt sizes', rows: TSHIRT_SIZES.map(size => ({ id: sizeReplyPayload(item.id, item.nonce, size), title: size })) }] } } } } };
}

export async function guardTshirtSizeDispatch(id: string, nonce: string, expectedKey: string, actor: number): Promise<DispatchPayload> {
  if (await configuration() !== actor) throw new HttpError(409, 'The T-shirt size sender changed.');
  const [item] = await rows<SizeRequest>('SELECT * FROM booking_tshirt_size_requests WHERE id=:id', { id });
  if (!item || item.nonce !== nonce || item.status !== 'queued') throw new HttpError(409, 'This T-shirt size prompt has been replaced.');
  const rendered = await render(item);
  if (contactKey('whatsapp', rendered.address) !== expectedKey) throw new HttpError(409, 'The T-shirt recipient changed.');
  return rendered.payload;
}

export async function processTshirtSizeRequests() {
  if (process.env.DISABLE_BACKGROUND_JOBS === 'true' || process.env.DISABLE_OUTBOUND_MESSAGES === 'true') return;
  await refreshConfigCacheKeys(KEYS);
  if (getConfigValue('GYG_TSHIRT_SIZE_FOLLOWUP_ENABLED') !== true) return;
  const actor = await configuration();
  await rows(`UPDATE booking_tshirt_size_requests s SET status=CASE WHEN jsonb_array_length(s.selected_sizes)=s.quantity THEN 'completed' ELSE 'waiting' END,updated_at=now()
    FROM message_center_recipients r WHERE r.campaign_id=s.campaign_id AND s.status='queued' AND r.status IN('sent','delivered','read') RETURNING s.id`);
  await rows(`UPDATE booking_tshirt_size_requests s SET status='blocked',last_error=COALESCE(r.last_error,'Delivery needs staff review'),updated_at=now()
    FROM message_center_recipients r WHERE r.campaign_id=s.campaign_id AND s.status='queued' AND r.status IN('failed','unknown','skipped','cancelled') RETURNING s.id`);
  const pending = await rows<SizeRequest>("SELECT * FROM booking_tshirt_size_requests WHERE status='pending' OR (status='blocked' AND campaign_id IS NULL AND updated_at<now()-interval '1 minute') ORDER BY updated_at LIMIT 10");
  for (const candidate of pending) await database.transaction(async transaction => {
    const [item] = await rows<SizeRequest>("SELECT * FROM booking_tshirt_size_requests WHERE id=:id AND (status='pending' OR (status='blocked' AND campaign_id IS NULL)) FOR UPDATE SKIP LOCKED", { id: candidate.id }, transaction);
    if (!item) return;
    let rendered: Awaited<ReturnType<typeof render>>;
    try { rendered = await render(item); }
    catch (error) {
      if (!(error instanceof HttpError)) throw error;
      await rows("UPDATE booking_tshirt_size_requests SET status='blocked',last_error=:error,updated_at=now() WHERE id=:id RETURNING id", { id: item.id, error: error.message.slice(0, 500) }, transaction); return;
    }
    const campaign = randomUUID(), key = contactKey('whatsapp', rendered.address);
    await rows(`INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,criteria,payload_encrypted,request_hash,status,created_by)
      VALUES(:id,'T-shirt size selection','whatsapp',:account,'individual','{}',CAST(:payload AS jsonb),:hash,'queued',:actor) RETURNING id`,
    { id: campaign, account: rendered.account, payload: seal({ tshirtSizeDeliveryId: item.id, tshirtSizeNonce: item.nonce, text: '', subject: '', mode: 'new' }), hash: payloadHash({ id: item.id, nonce: item.nonce }), actor }, transaction);
    await rows(`INSERT INTO message_center_recipients(id,campaign_id,contact_key,address_encrypted,display_name,booking_ids,status)
      VALUES(:id,:campaign,:key,CAST(:address AS jsonb),'T-shirt sizes',ARRAY[:booking]::integer[],'queued') RETURNING id`,
    { id: randomUUID(), campaign, key, address: seal(rendered.address), booking: item.booking_id }, transaction);
    await rows("UPDATE booking_tshirt_size_requests SET status='queued',campaign_id=:campaign,account_key=:account,contact_key=:key,last_error=NULL,updated_at=now() WHERE id=:id RETURNING id", { id: item.id, campaign, account: rendered.account, key }, transaction);
  });
}

/** A signed, current incoming reply is tied to one request, one phone and one prompt nonce. */
export async function acceptTshirtSizeReply(event: NormalizedWhatsAppMessageEvent) {
  if (event.source !== 'messages' || event.direction !== 'inbound' || event.action !== 'create') return;
  const content = object(event.content), reply = parseSizeReply(content.payload ?? object(content.list_reply).id ?? object(content.button_reply).id);
  if (!reply || event.phoneNumberId !== String(getConfigValue('WHATSAPP_PHONE_NUMBER_ID'))) return;
  if (!Number.isFinite(event.timestamp.getTime()) || Math.abs(Date.now() - event.timestamp.getTime()) > 86400000) return;
  const address = normalizeAddress('whatsapp', '+' + String(event.senderWaId ?? '').replace(/^\+/, ''));
  if (!address) return;
  await database.transaction(async transaction => {
    const [candidate] = await rows<SizeRequest>('SELECT * FROM booking_tshirt_size_requests WHERE id=:id', { id: reply.requestId }, transaction);
    if (!candidate) return;
    // Match API amendment lock order: booking first, then its size request.
    await Booking.findByPk(candidate.booking_id, { transaction, lock: true });
    const [item] = await rows<SizeRequest>('SELECT * FROM booking_tshirt_size_requests WHERE id=:id FOR UPDATE', { id: reply.requestId }, transaction);
    if (!item || item.nonce !== reply.nonce || !['queued','waiting'].includes(item.status) || item.account_key !== whatsappAccount()
        || item.contact_key !== contactKey('whatsapp', address) || item.selected_sizes.length >= item.quantity) return;
    let booking: Booking;
    try { booking = await currentBooking(item, transaction); }
    catch (error) { if (error instanceof HttpError) return; throw error; }
    if (normalizeAddress('whatsapp', booking.guestPhone) !== address || event.timestamp.getTime() < new Date(item.created_at).getTime() - 60000) return;
    const selected = [...item.selected_sizes, reply.size], variants = selectedSizeVariants(selected);
    const snapshot = { ...booking.addonsSnapshot, addons: (booking.addonsSnapshot!.addons as Record<string, unknown>[]).map(a => a.addonId === item.addon_id ? { ...a, variants, sizeSelectionSource: 'whatsapp', sizeSelectionComplete: selected.length === item.quantity } : a) };
    await booking.update({ addonsSnapshot: snapshot }, { transaction });
    const ledger = await BookingAddon.findAll({ where: { bookingId: booking.id, addonId: item.addon_id }, transaction, lock: true });
    for (const row of ledger) if (row.metadata?.source === 'getyourguide-api') await row.update({ metadata: { ...row.metadata, variants, sizeSelectionSource: 'whatsapp' } }, { transaction });
    await BookingEvent.create({ bookingId: booking.id, platform: 'getyourguide', eventType: 'amended', statusAfter: booking.status,
      occurredAt: event.timestamp, processedAt: new Date(), eventPayload: { source: 'tshirt-size-whatsapp', providerMessageId: event.messageId, addonId: item.addon_id, variants, preferredSizesOnly: true } } as never, { transaction });
    await rows("UPDATE booking_tshirt_size_requests SET selected_sizes=CAST(:selected AS jsonb),nonce=:nonce,status='pending',campaign_id=NULL,updated_at=now() WHERE id=:id RETURNING id", { id: item.id, selected: JSON.stringify(selected), nonce: randomUUID() }, transaction);
  });
}
