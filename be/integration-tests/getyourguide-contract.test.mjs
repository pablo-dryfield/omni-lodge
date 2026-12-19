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
    const q = database.getQueryInterface();
    // Synthetic tables use the actual model columns. Strip unrelated foreign keys;
    // the new migration's booking/product references and indexes are tested intact.
    for (const model of [Product, Booking, BookingEvent, Channel, ConfigValue]) {
      const attributes = Object.fromEntries(Object.values(model.getAttributes()).map(attribute => {
        const copy = { ...attribute }; delete copy.references;
        return [attribute.field, copy];
      }));
      await q.createTable(model.getTableName(), attributes);
    }
    const migration = await import('../src/migrations/202612190003-getyourguide-reservations.ts');
    await migration.up({ context: q });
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
    } finally { await new Promise(resolve => api.close(resolve)); }
    await migration.down({ context: q });
    assert.ok(await Reservation.count(), 'Rollback retains confirmation identities and audit data');
  } finally {
    if (database) await database.close();
    await admin.query(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`);
    await admin.end();
  }
});
