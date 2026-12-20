import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import pg from 'pg';
import dotenv from 'dotenv';
import http from 'node:http';
import { randomBytes } from 'node:crypto';

test('real PostgreSQL GetYourGuide holds, retries, amendments, email ownership and availability queue', { timeout: 180000 }, async () => {
  const file = process.env.GYG_TEST_ENV_FILE || '.env.dev';
  const local = fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {};
  const env = { ...local, ...process.env };
  const adminOptions = env.WORKSPACE_TEST_ADMIN_URL ? { connectionString: env.WORKSPACE_TEST_ADMIN_URL }
    : { host: env.DB_HOST, port: Number(env.DB_PORT || 5432), database: env.DB_NAME || 'postgres', user: env.DB_USER, password: env.DB_PASSWORD };
  const host = adminOptions.connectionString ? new URL(adminOptions.connectionString).hostname : adminOptions.host;
  assert.ok(['127.0.0.1', 'localhost', '::1', '[::1]'].includes(host), 'Local test PostgreSQL only');
  const name = `omnilodge_gyg_test_${process.pid}`;
  assert.match(name, /^omnilodge_gyg_test_\d+$/);
  const admin = new pg.Client(adminOptions); await admin.connect();
  let database;
  try {
    await admin.query(`CREATE DATABASE "${name}"`);
    const url = adminOptions.connectionString ? new URL(adminOptions.connectionString) : null;
    Object.assign(process.env, { NODE_ENV: 'test', DB_HOST: host.replace(/^\[|\]$/g, ''), DB_PORT: url?.port || String(adminOptions.port), DB_NAME: name,
      DB_USER: url ? decodeURIComponent(url.username) : adminOptions.user, DB_PASSWORD: url ? decodeURIComponent(url.password) : adminOptions.password,
      DISABLE_OUTBOUND_EMAIL: 'true', DISABLE_BACKGROUND_JOBS: 'true', SEED_ACCESS_CONTROL: 'false' });
    process.env.CONFIG_ENCRYPTION_KEY = randomBytes(32).toString('base64');
    database = (await import('../src/config/database.ts')).default;
    await database.authenticate();
    const { default: Product } = await import('../src/models/Product.ts');
    const { default: Booking } = await import('../src/models/Booking.ts');
    const { default: BookingEvent } = await import('../src/models/BookingEvent.ts');
    const { default: Channel } = await import('../src/models/Channel.ts');
    const { default: ConfigValue } = await import('../src/models/ConfigValue.ts');
    const { default: Reservation } = await import('../src/models/GetYourGuideReservation.ts');
    const { default: Addon } = await import('../src/models/Addon.ts');
    const { default: ProductAddon } = await import('../src/models/ProductAddon.ts');
    const { default: AddonInventoryMapping } = await import('../src/models/AddonInventoryMapping.ts');
    const { default: BookingAddon } = await import('../src/models/BookingAddon.ts');
    const q = database.getQueryInterface();
    // Synthetic tables use the actual model columns. Strip unrelated foreign keys;
    // the new migration's booking/product references and indexes are tested intact.
    for (const model of [Product, Booking, BookingEvent, Channel, ConfigValue, Addon, ProductAddon, AddonInventoryMapping, BookingAddon]) {
      const attributes = Object.fromEntries(Object.values(model.getAttributes()).map(attribute => {
        const copy = { ...attribute }; delete copy.references;
        return [attribute.field, copy];
      }));
      await q.createTable(model.getTableName(), attributes);
    }
    const migration = await import('../src/migrations/202612190003-getyourguide-reservations.ts');
    await migration.up({ context: q });
    const notificationMigration = await import('../src/migrations/202612200001-getyourguide-notifications.ts');
    await notificationMigration.up({ context: q });
    const sizeMigration = await import('../src/migrations/202612200004-tshirt-size-followups.ts');
    await sizeMigration.up({ context: q });
    await database.query('CREATE TABLE booking_merges(source_booking_id integer)');
    const product = await Product.create({ name: 'Contract test', price: 120, productTypeId: 1, createdBy: 1, status: true,
      storefrontConfig: { content: { meetingPoint: { name: 'Synthetic meeting point' } } } });
    await Channel.create({ name: 'GetYourGuide', description: 'Synthetic', apiKey: '', apiSecret: '', createdBy: 1, paymentMethodId: 1 });
    const mapping = { externalProductId: 'contract-adult', productId: product.id, categories: ['ADULT'], startTimes: ['21:00'], capacity: 10, maxParticipants: 10, priceMode: 'manual' };
    await ConfigValue.create({ key: 'GYG_API_PRODUCT_MAPPINGS', value: JSON.stringify([mapping]) });
    const { ingestGetYourGuidePayload: ingest, getGetYourGuideAvailabilities: availability } = await import('../src/services/getYourGuideIntegrationService.ts');
    const input = (reference, count = 3) => ({ data: { productId: 'contract-adult', dateTime: '2099-01-04T21:00:00+01:00', gygBookingReference: reference,
      bookingItems: [{ category: 'ADULT', count, retailPrice: 12000 }], currency: 'PLN', comment: '\n',
      travelers: [{ firstName: 'Synthetic', lastName: 'Customer', email: 'synthetic@example.invalid', phoneNumber: '+48123456789' }] } });
    const a = input('GYGRACE_A', 7), b = input('GYGRACE_B', 7);
    const raced = await Promise.allSettled([ingest(a, { operation: 'reserve' }), ingest(b, { operation: 'reserve' })]);
    assert.equal(raced.filter(r => r.status === 'fulfilled').length, 1, 'Concurrent holds cannot oversell the configured capacity');
    assert.equal(raced.find(r => r.status === 'rejected').reason.details.errorCode, 'NO_AVAILABILITY');
    assert.equal(await Booking.count(), 0, 'Reservations are not bookings');
    await Reservation.destroy({ where: {} });
    const data = input('GYGCONTRACT');
    const held = await Promise.all([ingest(data, { operation: 'reserve' }), ingest(data, { operation: 'reserve' })]);
    assert.equal(held[0].reservationReference, held[1].reservationReference);
    assert.equal(await Reservation.count(), 1);
    data.data.reservationReference = held[0].reservationReference;
    const booked = await Promise.all([ingest(data), ingest(data)]);
    assert.equal(booked[0].bookingReference, booked[1].bookingReference);
    assert.equal(await Booking.count(), 1); assert.equal(await BookingEvent.count(), 1);
    assert.equal(booked[0].booking.partySizeTotal, 3);
    assert.equal(booked[0].booking.priceGross, '360.00');
    assert.equal(booked[0].booking.experienceStartAt.toISOString(), '2099-01-04T20:00:00.000Z');
    assert.equal(booked[0].booking.pickupLocation, 'Synthetic meeting point');
    const next = input('GYGCONTRACT', 2), heldNext = await ingest(next, { operation: 'reserve' });
    next.data.reservationReference = heldNext.reservationReference;
    const amended = await ingest(next);
    assert.notEqual(amended.bookingReference, booked[0].bookingReference);
    await ingest({ data: { productId: 'contract-adult', gygBookingReference: 'GYGCONTRACT', bookingReference: booked[0].bookingReference } }, { operation: 'cancel' });
    assert.equal((await Booking.findByPk(amended.booking.id)).status, 'amended');
    const { applyParsedEvent } = await import('../src/services/bookings/bookingIngestionService.ts');
    await applyParsedEvent({ id: 1, messageId: 'contract-email', receivedAt: new Date() }, { platform: 'getyourguide', platformBookingId: 'GYGCONTRACT', status: 'cancelled', eventType: 'cancelled', bookingFields: { partySizeTotal: 9 } });
    const afterEmail = await Booking.findByPk(amended.booking.id);
    assert.equal(afterEmail.status, 'amended'); assert.equal(afterEmail.partySizeTotal, 2);
    const emailEvent = await BookingEvent.findOne({ where: { emailMessageId: 'contract-email' } });
    assert.equal(emailEvent.eventPayload.skipReason, 'getyourguide_api_authoritative');
    const slots = await availability({ productId: 'contract-adult', fromDateTime: '2099-01-04T00:00:00+01:00', toDateTime: '2099-01-04T23:59:59+01:00' });
    assert.equal(slots.availabilities[0].vacancies, 8);
    const [queued] = await database.query("SELECT * FROM getyourguide_availability_queue WHERE scope_date='2099-01-04'");
    assert.equal(queued.length, 1); assert.ok(Number(queued[0].revision) > 1, 'Source edits are captured transactionally');
    const before = await Booking.count(), broken = input('GYGROLLBACK');
    const pending = await ingest(broken, { operation: 'reserve' }); broken.data.reservationReference = pending.reservationReference;
    const originalCreate = BookingEvent.create;
    BookingEvent.create = async () => { throw new Error('Synthetic persistence failure'); };
    try { await assert.rejects(ingest(broken), /Synthetic persistence failure/); }
    finally { BookingEvent.create = originalCreate; }
    assert.equal(await Booking.count(), before, 'Booking, event and hold confirmation roll back together');
    assert.equal((await Reservation.findOne({ where: { reservationReference: pending.reservationReference } })).status, 'held');
    // Exercise the real queue lease SQL and HTTP sender against an isolated loopback provider.
    // No requests from this test may reach GetYourGuide or send customer messages.
    const requests = [];
    let status = 202, received, release;
    const server = http.createServer(async (req, res) => {
      let body = ''; for await (const chunk of req) body += chunk;
      requests.push(JSON.parse(body));
      if (received) { received(); await new Promise(resolve => { release = resolve; }); }
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: { message: 'Synthetic response' } }));
    });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const { encryptSecret } = await import('../src/services/configEncryptionService.ts');
      for (const [key, value] of Object.entries({ GYG_API_AVAILABILITY_PUSH_ENABLED: 'true', GYG_API_AVAILABILITY_PUSH_BATCH: '1',
        GYG_SUPPLIER_API_BASE_URL_PROD: `http://127.0.0.1:${server.address().port}/1`,
        GYG_OUTBOUND_SUPPLIER_API_USERNAME_PROD: 'synthetic-only', GYG_OUTBOUND_SUPPLIER_API_PASSWORD_PROD: 'synthetic-only' })) {
        if (key.includes('PASSWORD')) {
          const secret = encryptSecret(value);
          await ConfigValue.create({ key, encryptedValue: secret.encryptedValue, encryptionIv: secret.iv, encryptionTag: secret.tag });
        } else await ConfigValue.create({ key, value });
      }
      await database.query('DELETE FROM getyourguide_availability_queue');
      await database.query("UPDATE getyourguide_reservations SET expires_at=now()-interval '1 minute' WHERE reservation_reference=:ref", { replacements: { ref: pending.reservationReference } });
      process.env.DISABLE_BACKGROUND_JOBS = 'false';
      const { processGygAvailabilityChanges } = await import('../src/services/getYourGuideAvailabilitySyncService.ts');
      const arrival = new Promise(resolve => { received = resolve; });
      const sending = processGygAvailabilityChanges();
      await Promise.race([arrival, sending.then(() => { throw new Error('Expected the loopback provider to receive a request'); })]);
      await database.query("UPDATE bookings SET party_size_total=3 WHERE id=:id", { replacements: { id: amended.booking.id } });
      release(); received = null;
      assert.equal(await sending, 1);
      const [inFlight] = await database.query("SELECT * FROM getyourguide_availability_queue WHERE scope_date='2099-01-04'");
      assert.ok(Number(inFlight[0].revision) > Number(inFlight[0].processed_revision), 'In-flight source changes remain pending');
      assert.equal((await Reservation.findOne({ where: { reservationReference: pending.reservationReference } })).status, 'cancelled', 'Expired holds are released and queued');
      assert.equal(requests[0].data.availabilities[0].vacancies, 8);
      assert.equal(await processGygAvailabilityChanges(), 1);
      assert.equal(requests[1].data.availabilities[0].vacancies, 7);
      await database.query("UPDATE bookings SET party_size_total=4 WHERE id=:id", { replacements: { id: amended.booking.id } });
      status = 503;
      assert.equal(await processGygAvailabilityChanges(), 0);
      const [failed] = await database.query("SELECT * FROM getyourguide_availability_queue WHERE scope_date='2099-01-04'");
      assert.equal(failed[0].attempts, 1); assert.match(failed[0].last_error, /HTTP 503/);
      assert.ok(Number(failed[0].revision) > Number(failed[0].processed_revision));
      const count = requests.length;
      assert.equal(await processGygAvailabilityChanges(), 0);
      assert.equal(requests.length, count, 'Backoff prevents an immediate retry storm');
    } finally { process.env.DISABLE_BACKGROUND_JOBS = 'true'; await new Promise(resolve => server.close(resolve)); }
    const express = (await import('express')).default;
    const router = (await import('../src/routes/getYourGuideRoutes.ts')).default;
    const { encryptSecret } = await import('../src/services/configEncryptionService.ts');
    for (const [key, value] of Object.entries({ GYG_API_TEST_PRODUCT_MAPPINGS: JSON.stringify([mapping]),
      GYG_TEST_SUPPLIER_API_USERNAME: 'contract-sandbox', GYG_TEST_SUPPLIER_API_PASSWORD: 'contract-sandbox-only',
      GYG_PROD_SUPPLIER_API_USERNAME: 'contract-live', GYG_PROD_SUPPLIER_API_PASSWORD: 'contract-live-only' })) {
      const secret = key.includes('PASSWORD') ? encryptSecret(value) : null;
      await ConfigValue.create(secret ? { key, encryptedValue: secret.encryptedValue, encryptionIv: secret.iv, encryptionTag: secret.tag } : { key, value });
    }
    const app = express(); app.use(express.json()); app.use('/api/gyg', router);
    const api = app.listen(0, '127.0.0.1'); await new Promise(resolve => api.once('listening', resolve));
    try {
      const count = await Booking.count(), uri = `http://127.0.0.1:${api.address().port}/api/gyg/1`;
      const headers = { 'Content-Type': 'application/json', Authorization: 'Basic '+Buffer.from('contract-sandbox:contract-sandbox-only').toString('base64') };
      const body = input('GYGHTTPTEST');
      const reserved = await fetch(uri+'/reserve/', { method: 'POST', headers, body: JSON.stringify(body) }).then(r => r.json());
      assert.ok(reserved.data.reservationReference); body.data.reservationReference = reserved.data.reservationReference;
      const confirmed = await fetch(uri+'/book/', { method: 'POST', headers, body: JSON.stringify(body) }).then(r => r.json());
      assert.equal(confirmed.data.tickets[0].ticketCode, 'GYGHTTPTEST');
      assert.equal(await Booking.count(), count, 'Real sandbox HTTP requests cannot create production bookings');
      const cancelled = await fetch(uri+'/cancel-booking/', { method: 'POST', headers, body: JSON.stringify({ data: {
        productId: 'contract-adult', gygBookingReference: 'GYGHTTPTEST', bookingReference: confirmed.data.bookingReference,
      } }) }).then(r => r.json());
      assert.deepEqual(cancelled, { data: {} });
      // Optional feature contracts use the same authentication and the real database.
      for (const [key, value] of Object.entries({ GYG_API_SUPPLIER_ID: 'contract-supplier', GYG_API_SUPPLIER_NAME: 'Synthetic supplier', GYG_API_DESTINATION_CITY: 'Krakow', GYG_API_DESTINATION_COUNTRY: 'POL' })) {
        await ConfigValue.create({ key, value });
      }
      const get = path => fetch(uri+path, { headers }).then(r => r.json());
      assert.deepEqual((await get('/suppliers/contract-supplier/products/')).data.products, [{ productId: 'contract-adult', productTitle: 'Contract test' }]);
      assert.equal((await get('/suppliers/not-our-supplier/products/')).errorCode, 'INVALID_SUPPLIER');
      assert.deepEqual((await get('/products/contract-adult/')).data.destinationLocation, { city: 'Krakow', country: 'POL' });
      assert.equal((await get('/products/invalid/pricing-categories/')).errorCode, 'INVALID_PRODUCT');
      assert.equal((await get('/products/contract-adult/pricing-categories/')).data.pricingCategories[0].category, 'ADULT');
      const notification = { data: { notificationType: 'PRODUCT_DEACTIVATION', description: 'Synthetic certification', dateTime: '2026-12-20T01:00:00Z', productDetails: { productId: 'contract-adult', gygTourOptionId: 'synthetic-only' }, notificationDetails: { errorType: 'no_availability' } } };
      for (let i=0; i<2; i++) assert.deepEqual(await fetch(uri+'/notify/', { method: 'POST', headers, body: JSON.stringify(notification) }).then(r => r.json()), { data: {} });
      const [notifications] = await database.query('SELECT * FROM getyourguide_notifications');
      assert.equal(notifications.length, 1, 'Duplicate notification delivery creates one durable alert');
      assert.equal(notifications[0].mode, 'test'); assert.equal((await Product.findByPk(product.id)).status, true);
      const addon = await Addon.create({ name: 'Synthetic photo', basePrice: 20, isActive: true });
      await ProductAddon.create({ productId: product.id, addonId: addon.id, priceOverride: 15 });
      const extraMapping = { ...mapping, availabilityMode: 'byCategory', addons: [{ addonId: addon.id, addonType: 'OTHERS', addonDescription: 'Synthetic photo' }], addonCurrency: 'PLN' };
      await ConfigValue.update({ value: JSON.stringify([extraMapping]) }, { where: { key: 'GYG_API_TEST_PRODUCT_MAPPINGS' } });
      assert.deepEqual((await get('/products/contract-adult/addons/')).data.addons, [{ addonType: 'OTHERS', addonDescription: 'Synthetic photo', retailPrice: 1500, currency: 'PLN' }]);
      // The native add-on test requires a non-empty list. Test stock-backed merchandise
      // through an expiring read-only namespace, without exposing it in live catalogs.
      await AddonInventoryMapping.create({ addonId: addon.id, inventoryItemId: 1, variant: 'M', quantityPerAddon: '1', isActive: true });
      const fixtureUri = uri.replace('/gyg/1', '/gyg/certification/1');
      const liveHeaders = { ...headers, Authorization: 'Basic '+Buffer.from('contract-live:contract-live-only').toString('base64') };
      const fixture = () => fetch(fixtureUri+'/products/contract-adult/addons/', { method: 'POST', headers: liveHeaders }).then(r => r.json());
      assert.match((await fixture()).errorMessage, /disabled or expired/);
      await ConfigValue.create({ key: 'GYG_API_ADDON_CERTIFICATION_UNTIL', value: new Date(Date.now()+600000).toISOString() });
      const fixtureBookingCount = await Booking.count(), fixtureEventCount = await BookingEvent.count();
      assert.deepEqual((await fixture()).data.addons, [{ addonType: 'OTHERS', addonDescription: 'Synthetic photo', retailPrice: 1500, currency: 'PLN' }]);
      assert.match((await get('/products/contract-adult/addons/')).errorMessage, /stock capacity/);
      for (const operation of ['reserve', 'book', 'cancel-booking', 'notify']) {
        assert.equal((await fetch(fixtureUri+'/'+operation+'/', { method: 'POST', headers: liveHeaders, body: JSON.stringify(input('GYGCERTNOCANONICAL')) })).status, 404);
      }
      assert.equal(await Booking.count(), fixtureBookingCount); assert.equal(await BookingEvent.count(), fixtureEventCount);
      assert.equal(await AddonInventoryMapping.count(), 1, 'Certification does not remove stock/size mappings');
      await ConfigValue.update({ value: new Date(Date.now()-1000).toISOString() }, { where: { key: 'GYG_API_ADDON_CERTIFICATION_UNTIL' } });
      assert.match((await fixture()).errorMessage, /disabled or expired/);
      await AddonInventoryMapping.destroy({ where: { addonId: addon.id } });
      const categorySlots = await get('/get-availabilities/?productId=contract-adult&fromDateTime=2099-01-05T00:00:00Z&toDateTime=2099-01-06T00:00:00Z');
      assert.ok(categorySlots.data.availabilities.length); assert.ok(categorySlots.data.availabilities.every(slot => slot.vacanciesByCategory && !('vacancies' in slot)));
      // Confirm one synthetic live booking locally to verify real add-on ledger projection.
      await ConfigValue.update({ value: JSON.stringify([extraMapping]) }, { where: { key: 'GYG_API_PRODUCT_MAPPINGS' } });
      const extraInput = input('GYGADDONLOCAL', 1); extraInput.data.dateTime = '2099-01-05T21:00:00+01:00';
      extraInput.data.addonItems = [{ addonType: 'OTHERS', addonDescription: 'Synthetic photo', count: 2, retailPrice: 1700 }];
      const extraHold = await ingest(extraInput, { operation: 'reserve' }); extraInput.data.reservationReference = extraHold.reservationReference;
      const extraBooking = await ingest(extraInput);
      assert.equal(extraBooking.booking.partySizeTotal, 1); assert.equal(extraBooking.booking.priceGross, '154.00');
      assert.equal(extraBooking.booking.baseAmount, '120.00'); assert.equal(extraBooking.booking.addonsAmount, '34.00');
      assert.equal(extraBooking.booking.addonsSnapshot.addons[0].addonId, addon.id);
      assert.equal(await BookingAddon.count({ where: { bookingId: extraBooking.booking.id } }), 1);
      await ingest(extraInput); assert.equal(await BookingAddon.count({ where: { bookingId: extraBooking.booking.id } }), 1, 'Delivery retries do not duplicate extras');
      // Real local transactions for size entitlements. No provider message is sent.
      const shirt = await Addon.create({ name: 'Contract T-Shirts', basePrice: 44, isActive: true });
      await ProductAddon.create({ productId: product.id, addonId: shirt.id });
      await AddonInventoryMapping.create({ addonId: shirt.id, inventoryItemId: 1, variant: 'M', quantityPerAddon: '1', isActive: true });
      const shirtMapping = { ...mapping, addonCurrency: 'PLN', addons: [{ addonId: shirt.id, addonType: 'OTHERS', addonDescription: 'Pub Crawl T-shirt', fulfillment: 'size-follow-up', retailPrice: 6000 }] };
      await ConfigValue.update({ value: JSON.stringify([shirtMapping]) }, { where: { key: 'GYG_API_PRODUCT_MAPPINGS' } });
      const shirtInput = input('GYGSHIRTS', 1); shirtInput.data.dateTime = '2099-01-05T21:00:00+01:00';
      shirtInput.data.addonItems = [{ addonType: 'OTHERS', addonDescription: 'Pub Crawl T-shirt', count: 2, retailPrice: 6000 }];
      const shirtHold = await ingest(shirtInput, { operation: 'reserve' }); shirtInput.data.reservationReference = shirtHold.reservationReference;
      const shirtBooking = await ingest(shirtInput);
      assert.equal(shirtBooking.booking.priceGross, '240.00');
      const [requests] = await database.query('SELECT * FROM booking_tshirt_size_requests');
      assert.equal(requests.length, 1);
      await ConfigValue.create({ key: 'WHATSAPP_PHONE_NUMBER_ID', value: '123' });
      const { refreshConfigCacheKeys } = await import('../src/services/configService.ts');
      await refreshConfigCacheKeys(['WHATSAPP_PHONE_NUMBER_ID']);
      const { whatsappAccount } = await import('../src/services/messageCenter/whatsapp.ts');
      const { contactKey } = await import('../src/services/messageCenter/policy.ts');
      const { acceptTshirtSizeReply } = await import('../src/services/messageCenter/tshirtSizes.ts');
      await database.query("UPDATE booking_tshirt_size_requests SET status='waiting',account_key=:account,contact_key=:key", { replacements: { account: whatsappAccount(), key: contactKey('whatsapp', '+48123456789') } });
      const reply = (nonce, size) => ({ kind: 'message', source: 'messages', direction: 'inbound', action: 'create', phoneNumberId: '123', wabaId: '1', timestamp: new Date(), senderWaId: '48123456789', recipientWaId: null, contactName: null, text: size, messageType: 'button', messageId: 'wamid.synthetic.'+size, targetMessageId: null, contextMessageId: null, content: { payload: `ktk-shirt:${requests[0].id}:${nonce}:${size}` } });
      await Promise.all([acceptTshirtSizeReply(reply(requests[0].nonce, 'M')), acceptTshirtSizeReply(reply(requests[0].nonce, 'M'))]);
      const [state] = await database.query('SELECT * FROM booking_tshirt_size_requests');
      assert.deepEqual(state[0].selected_sizes, ['M'], 'Concurrent replay stores one selected shirt');
      await database.query("UPDATE booking_tshirt_size_requests SET status='waiting'");
      await acceptTshirtSizeReply(reply(state[0].nonce, 'XL'));
      const chosen = await Booking.findByPk(shirtBooking.booking.id);
      assert.deepEqual(chosen.addonsSnapshot.addons[0].variants, [{ value: 'M', quantity: 1 }, { value: 'XL', quantity: 1 }]);
      assert.equal(chosen.priceGross, '240.00'); assert.equal(chosen.partySizeTotal, 1); assert.equal(chosen.attendedTshirtSizes, null);
      const shirtLedger = await BookingAddon.findOne({ where: { bookingId: chosen.id } });
      assert.deepEqual(shirtLedger.metadata.variants, chosen.addonsSnapshot.addons[0].variants);
      await assert.rejects(sizeMigration.down({ context: q }), /rollback is blocked/);
      await ConfigValue.update({ value: JSON.stringify([extraMapping]) }, { where: { key: 'GYG_API_PRODUCT_MAPPINGS' } });
      const changed = input('GYGADDONLOCAL', 2); changed.data.dateTime = extraInput.data.dateTime;
      const changedHold = await ingest(changed, { operation: 'reserve' }); changed.data.reservationReference = changedHold.reservationReference;
      const changedBooking = await ingest(changed);
      assert.equal(changedBooking.booking.addonsAmount, '0.00'); assert.equal(await BookingAddon.count({ where: { bookingId: extraBooking.booking.id } }), 0, 'Amendment removes prior API extras');
      const badMoney = input('GYGBADADDONLOCAL', 1); badMoney.data.dateTime = '2099-01-06T21:00:00+01:00';
      badMoney.data.addonItems = [{ addonType: 'OTHERS', addonDescription: 'Malformed provider item', count: 1, retailPrice: Number.MAX_SAFE_INTEGER },
        { addonType: 'OTHERS', addonDescription: 'Malformed provider quantity', count: Number.MAX_SAFE_INTEGER, retailPrice: 100 }];
      const badHold = await ingest(badMoney, { operation: 'reserve' }); badMoney.data.reservationReference = badHold.reservationReference;
      const savedBadMoney = await ingest(badMoney);
      assert.equal(savedBadMoney.booking.paymentStatus, 'paid'); assert.equal(savedBadMoney.booking.baseAmount, '120.00');
      assert.equal(savedBadMoney.booking.addonsAmount, null); assert.equal(savedBadMoney.booking.priceGross, null);
      const badLedger = await BookingAddon.findOne({ where: { bookingId: savedBadMoney.booking.id } });
      assert.equal(badLedger.unitPrice, null); assert.equal(badLedger.metadata.requiresReview, true);
      assert.equal(await BookingAddon.count({ where: { bookingId: savedBadMoney.booking.id } }), 2);
    } finally { await new Promise(resolve => api.close(resolve)); }
    await notificationMigration.down({ context: q });
    await migration.down({ context: q });
    assert.ok(await Reservation.count(), 'Rollback retains confirmation identities and audit data');
  } finally {
    if (database) await database.close();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
