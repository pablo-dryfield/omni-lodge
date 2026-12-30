import type { Transaction } from 'sequelize';
import Booking from '../../models/Booking.js';
import Guest from '../../models/Guest.js';
import Product from '../../models/Product.js';
import HttpError from '../../errors/HttpError.js';
import { jsonDigest } from '../../utils/canonicalJson.js';

/** Use the same contact fallback as the inbox. Reviewed sends additionally lock
 * the booking/contact/product source until the queue transaction commits. */
export async function bookingEmailSourceSnapshot(bookingId: number, transaction?: Transaction) {
  const options = transaction ? { transaction, lock: transaction.LOCK.UPDATE } : {};
  const booking = await Booking.findByPk(bookingId, options);
  if (!booking) throw new HttpError(404, 'Booking not found.');
  const guest = booking.guestId ? await Guest.findByPk(booking.guestId, options) : null;
  const product = booking.productId ? await Product.findByPk(booking.productId, options) : null;
  const contact = { email: String(booking.guestEmail ?? '').trim() || guest?.email || null,
    phone: String(booking.guestPhone ?? '').trim() || guest?.phoneNumber || null };
  const plain = (value: { toJSON(): unknown } | null) => value ? JSON.parse(JSON.stringify(value.toJSON())) : null;
  return { contact, sourceDigest: jsonDigest({ booking: plain(booking), guest: plain(guest), product: plain(product) }) };
}
