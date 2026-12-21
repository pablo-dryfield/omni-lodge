/** Synthetic, disposable loopback database only. Never contacts Stripe or sends messages. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { before, after, beforeEach, test } from 'node:test';
import dotenv from 'dotenv';
import pg from 'pg';
import { QueryTypes } from 'sequelize';

const supplied = process.env.WORKSPACE_TEST_ADMIN_URL;
const file = process.env.PREPARED_UPGRADE_TEST_ENV_FILE || '.env.dev';
const local = !supplied && fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {};
const url = supplied ? new URL(supplied) : null;
const connection = url ? { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 5432), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }
  : { host: local.DB_HOST, port: Number(local.DB_PORT || 5432), user: local.DB_USER, password: local.DB_PASSWORD };
const name = `omni_upgrade_test_${randomBytes(8).toString('hex')}`;
let admin, db, created = false, Booking, Addon, Order, Saved, service, policy, aliases, migration;
let original, order, saved, requestId;
const select = (sql, replacements = {}) => db.query(sql, { replacements, type: QueryTypes.SELECT });
const fullQuote = { currency: 'PLN', subtotal: 500, addonTotal: 0, discountTotal: 0, total: 500, items: [] };

before(async () => {
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(connection.host), 'Upgrade tests refuse missing or non-loopback database configuration');
  admin = new pg.Client({ ...connection, database: 'postgres', connectionTimeoutMillis: 10000 });
  await admin.connect();
  assert.match(name, /^omni_upgrade_test_[a-f0-9]{16}$/);
  await admin.query(`CREATE DATABASE "${name}"`); created = true;
  Object.assign(process.env, { DB_HOST: connection.host, DB_PORT: String(connection.port), DB_USER: connection.user, DB_PASSWORD: connection.password, DB_NAME: name,
    OMNILODGE_WORKSPACE_WORKER: 'true', DISABLE_OUTBOUND_MESSAGES: 'true', DISABLE_OUTBOUND_EMAIL: 'true', DISABLE_BACKGROUND_JOBS: 'true', CONFIG_ENCRYPTION_KEY: randomBytes(32).toString('hex') });
  db = (await import('../src/config/database.ts')).default;
  await db.authenticate();
  (await import('../src/models/defineAssociations.ts')).defineAssociations();
  await db.query(`CREATE TABLE users(id integer PRIMARY KEY); INSERT INTO users VALUES(1);
    CREATE TABLE products(id integer PRIMARY KEY,storefront_config jsonb); INSERT INTO products VALUES(32,'{}');
    CREATE TABLE channels(id integer PRIMARY KEY); INSERT INTO channels VALUES(5),(6);
    CREATE TABLE guests(id integer PRIMARY KEY);
    CREATE TABLE addons(id integer PRIMARY KEY);
    CREATE TABLE finance_accounts(id bigint PRIMARY KEY);
    CREATE TABLE booking_emails(id bigint PRIMARY KEY);
    CREATE TABLE counters(id integer PRIMARY KEY);
    CREATE TABLE task_automation_queue(kind text NOT NULL,entity_id bigint NOT NULL,revision bigint NOT NULL DEFAULT 1,
      attempts integer NOT NULL DEFAULT 0,error text,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(kind,entity_id));`);
  Booking = (await import('../src/models/Booking.ts')).default;
  Addon = (await import('../src/models/BookingAddon.ts')).default;
  Order = (await import('../src/models/StorefrontOrder.ts')).default;
  Saved = (await import('../src/models/StorefrontSavedCart.ts')).default;
  for (const model of [Booking, (await import('../src/models/BookingEvent.ts')).default, Addon,
    (await import('../src/models/AuditLog.ts')).default, Order, Saved]) await model.sync();
  for (const path of ['202611300002-booking-counter-reconciliation', '202612110003-booking-balance-payments', '202612210007-prepared-booking-upgrades']) {
    const current = await import(`../src/migrations/${path}.ts`);
    await current.up({ context: db.getQueryInterface() });
    if (path === '202612210007-prepared-booking-upgrades') migration = current;
  }
  service = await import('../src/services/bookings/preparedBookingUpgradeService.ts');
  policy = await import('../src/services/bookings/bookingUpgradePolicy.ts');
  aliases = await import('../src/services/bookings/bookingMergeAliases.ts');
});

after(async () => {
  if (db) await db.close();
  if (created) { assert.match(name, /^omni_upgrade_test_[a-f0-9]{16}$/); await admin.query(`DROP DATABASE "${name}"`); }
  if (admin) await admin.end();
});

beforeEach(async () => {
  await db.query('TRUNCATE booking_upgrade_requests,booking_merges,booking_balance_collections,storefront_saved_carts,storefront_orders,booking_addons,booking_events,audit_logs,bookings,booking_counter_sync_queue,task_automation_queue RESTART IDENTITY CASCADE');
  original = await Booking.create({ platform: 'viator', platformBookingId: 'BR-SYNTHETIC-1', platformOrderId: 'BR-1273282763', channelId: 5, productId: 32, productName: 'Synthetic NYE',
    experienceDate: '2030-12-31', experienceStartAt: new Date('2030-12-31T20:00:00Z'), partySizeTotal: 2, partySizeAdults: 2,
    guestFirstName: 'Synthetic', guestLastName: 'Guest', status: 'confirmed', paymentStatus: 'paid', currency: 'PLN',
    priceGross: '213', priceNet: '213', baseAmount: '213', attendedTotal: 0, pickupLocation: 'Synthetic meeting point',
    addonsSnapshot: { addons: [{ name: 'Cocktails', quantity: 2 }] }, createdBy: 1 });
  await Addon.create({ bookingId: original.id, platformAddonName: 'Cocktails', quantity: 2 });
  await db.query("UPDATE booking_counter_sync_queue SET processed_revision=revision,baseline_bookings='{}'");
  order = await Order.create({ status: 'confirmed', paymentStatus: 'paid', paymentMethod: 'stripe', total: 200, subtotal: 500,
    customerFirstName: 'Synthetic', customerLastName: 'Guest', customerEmail: 'synthetic@example.invalid', createdByUserId: 1,
    stripePaymentIntentId: 'pi_SyntheticNoProviderCall', metadata: { totalBeforeCredit: 500, priorPaymentCredit: 300, stripeMode: 'test' } });
  saved = await Saved.create({ name: 'Synthetic upgrade', cart: { items: [] }, quoteSnapshot: fullQuote, total: 200, currency: 'PLN', orderId: order.id,
    expiresAt: new Date('2030-12-31'), createdByUserId: 1 });
  const addons = (await Addon.findAll({ where: { bookingId: original.id }, order: [['id', 'ASC']] })).map(row => row.toJSON());
  const snap = { booking: original.toJSON(), addons };
  const [request] = await select(`INSERT INTO booking_upgrade_requests(original_booking_id,saved_cart_id,order_id,principal_choice,currency,
    prior_payment_amount,prior_commission_amount,original_processing_fee,original_fee_currency,original_fingerprint,original_snapshot,reason,created_by)
    VALUES(:original,:cart,:order,'existing','PLN',300,87,0,'PLN',:fingerprint,CAST(:snapshot AS jsonb),'Synthetic verified receipt and upgrade',1) RETURNING id`,
  { original: original.id, cart: saved.id, order: order.id, fingerprint: policy.bookingUpgradeFingerprint(snap.booking, addons), snapshot: JSON.stringify(snap) });
  requestId = request.id;
  await order.update({ metadata: { ...order.metadata, bookingUpgradeRequestId: requestId } });
  await saved.update({ metadata: { bookingUpgradeRequestId: requestId } });
});

async function settle(principal = 'existing', rollback = false) {
  await db.query('UPDATE booking_upgrade_requests SET principal_choice=:principal WHERE id=:id', { replacements: { principal, id: requestId } });
  return db.transaction(async transaction => {
    const replacement = await Booking.create({ platform: 'omnilodge', platformBookingId: `${order.publicId}-1`, platformOrderId: order.publicId,
      channelId: 6, productId: 32, productName: 'Synthetic NYE', experienceDate: '2030-12-31', experienceStartAt: new Date('2030-12-31T18:30:00Z'),
      partySizeTotal: 2, partySizeAdults: 2, guestFirstName: 'Synthetic', guestLastName: 'Guest', status: 'confirmed', paymentStatus: 'paid',
      currency: 'PLN', priceGross: '500', priceNet: '500', baseAmount: '500', addonsAmount: '0', addonsSnapshot: { addons: [] },
      pickupLocation: 'Synthetic final meeting point', createdBy: 1 }, { transaction });
    await service.settlePreparedBookingUpgrade(order, [replacement], transaction);
    if (rollback) throw new Error('Synthetic rollback');
    return replacement;
  });
}
const canonical = () => select(`SELECT b.id,b.platform,b.channel_id,b.party_size_total,b.price_gross,b.commission_amount,
  (SELECT coalesce(sum(a.quantity),0) FROM booking_addons a WHERE a.booking_id=b.id) AS addons
  FROM bookings b WHERE NOT EXISTS(SELECT 1 FROM booking_merges m WHERE m.source_booking_id=b.id)`);

test('a Viator BR order reference can be revalidated and credited without UUID conversion', async () => {
  const quote = await service.quotePreparedBookingUpgrade(saved, {
    ...fullQuote, items: [{ productId: 32, quantity: 2, total: 500 }],
  });
  assert.equal(quote.totalBeforeCredit, 500);
  assert.equal(quote.priorPaymentCredit, 300);
  assert.equal(quote.total, 200);
  await original.reload();
  assert.equal(original.platformOrderId, 'BR-1273282763');
  assert.equal((await Booking.findAll()).length, 1);
});

test('native UUID partner orders still require the partner amendment workflow', async () => {
  await original.update({ platform: 'omnilodge', platformOrderId: order.publicId });
  await order.update({ metadata: { ...order.metadata, partnerId: 7 } });
  await assert.rejects(() => service.quotePreparedBookingUpgrade(saved, {
    ...fullQuote, items: [{ productId: 32, quantity: 2, total: 500 }],
  }), /partner amendment workflow/);
});

test('external order references remain valid when recording each receipt fee', async () => {
  const replacement = await settle();
  await db.transaction(transaction => service.recordPreparedUpgradeStripeFee(original, '0', 'PLN', transaction));
  await db.transaction(transaction => service.recordPreparedUpgradeStripeFee(replacement, '6.20', 'PLN', transaction));
  await original.reload();
  assert.equal(Number(original.processingFee), 6.2);
  assert.equal(original.processingFeeCurrency, 'PLN');
  assert.equal(original.platformOrderId, 'BR-1273282763');
});

test('existing principal retains Viator, two guests, full500 value,87 commission, and no removed Cocktails', async () => {
  const replacement = await settle();
  const rows = await canonical();
  assert.equal(rows.length, 1); assert.equal(Number(rows[0].id), Number(original.id));
  assert.equal(rows[0].platform, 'viator'); assert.equal(rows[0].channel_id, 5);
  assert.equal(Number(rows[0].party_size_total), 2); assert.equal(Number(rows[0].price_gross), 500);
  assert.equal(Number(rows[0].commission_amount), 87); assert.equal(Number(rows[0].addons), 0);
  const [request] = await select('SELECT * FROM booking_upgrade_requests WHERE id=:id', { id: requestId });
  assert.equal(request.status, 'settled'); assert.equal(Number(request.prior_payment_amount), 300);
  assert.equal(request.original_snapshot.addons[0].quantity, 2);
  assert.deepEqual((await aliases.mergedBookingSearchIds(String(replacement.id))).map(Number), [Number(original.id)]);
  const [queue] = await select('SELECT * FROM booking_counter_sync_queue');
  assert.ok(Number(queue.revision) > Number(queue.processed_revision));
  assert.equal(queue.baseline_bookings[String(replacement.id)], null);
  assert.equal(queue.baseline_bookings[String(original.id)].partySizeTotal, 2);
  assert.equal((await select('SELECT * FROM task_automation_queue')).length, 2);
});

test('new principal retains OmniLodge and both old ticket references resolve to the one final visit', async () => {
  const replacement = await settle('new');
  const rows = await canonical();
  assert.equal(rows.length, 1); assert.equal(Number(rows[0].id), Number(replacement.id));
  assert.equal(rows[0].platform, 'omnilodge'); assert.equal(rows[0].channel_id, 6);
  assert.equal(Number(rows[0].addons), 0); assert.equal(Number(rows[0].price_gross), 500);
  assert.deepEqual(await aliases.mergedBookingSearchIds('BR-SYNTHETIC-1'), [Number(replacement.id)]);
  assert.deepEqual((await aliases.mergedBookingMemberIds(Number(replacement.id))).sort(), [Number(original.id), Number(replacement.id)].sort());
  assert.equal((await Addon.findAll({ where: { bookingId: original.id } })).length, 1);
  await db.transaction(transaction => service.settlePreparedBookingUpgrade(order, [replacement], transaction));
  assert.equal((await select('SELECT * FROM booking_merges')).length, 1);
});

test('a later original change keeps the received payment and creates one visible visit awaiting explicit review', async () => {
  await original.update({ partySizeTotal: 3 });
  await settle('new');
  const rows = await canonical();
  assert.equal(rows.length, 1); assert.equal(Number(rows[0].id), Number(original.id));
  assert.equal(Number(rows[0].party_size_total), 3);
  await order.reload(); assert.equal(order.status, 'requires_review'); assert.equal(order.paymentStatus, 'paid');
  assert.equal(order.metadata.bookingUpgradeNeedsReview, true);
});

test('booking replacement, add-on removal, aliases, ledger and queue changes roll back together', async () => {
  const before = await select('SELECT * FROM booking_counter_sync_queue');
  await assert.rejects(() => settle('existing', true), /Synthetic rollback/);
  await original.reload(); assert.equal(Number(original.priceGross), 213);
  assert.equal((await Booking.findAll()).length, 1); assert.equal((await Addon.findAll()).length, 1);
  assert.equal((await select('SELECT * FROM booking_merges')).length, 0);
  assert.deepEqual(await select('SELECT * FROM booking_counter_sync_queue'), before);
  assert.equal((await select('SELECT status FROM booking_upgrade_requests'))[0].status, 'active');
});

test('PostgreSQL permits only one concurrent active pledge of the same original payment', async () => {
  await db.query('DELETE FROM booking_upgrade_requests');
  const carts = await Promise.all([1, 2].map(value => Saved.create({ name: `Synthetic race ${value}`, cart: { items: [] }, quoteSnapshot: fullQuote,
    total: 200, expiresAt: new Date('2030-12-31'), createdByUserId: 1 })));
  const results = await Promise.allSettled(carts.map(cart => db.query(`INSERT INTO booking_upgrade_requests(original_booking_id,saved_cart_id,
    principal_choice,currency,prior_payment_amount,prior_commission_amount,original_fingerprint,original_snapshot,reason,created_by)
    VALUES(:original,:cart,'existing','PLN',300,87,:hash,'{}','Synthetic verified payment race',1)`,
  { replacements: { original: original.id, cart: cart.id, hash: 'a'.repeat(64) } })));
  assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
  assert.equal((await select('SELECT * FROM booking_upgrade_requests')).length, 1);
});

test('migration rollback refuses to remove saved financial history', async () => {
  await assert.rejects(() => migration.down({ context: db.getQueryInterface() }), /must be retained/);
  assert.equal((await select('SELECT * FROM booking_upgrade_requests')).length, 1);
});
