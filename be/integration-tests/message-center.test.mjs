/** Real PostgreSQL, synthetic customers, fake transports. Never reads production. */
import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import dotenv from "dotenv";
import pg from "pg";
import { up, down } from "../src/migrations/202612100001-message-center.ts";

const supplied = process.env.WORKSPACE_TEST_ADMIN_URL;
const file = process.env.MESSAGE_CENTER_TEST_ENV_FILE || ".env.dev";
const local = {
  ...(fs.existsSync(file) ? dotenv.parse(fs.readFileSync(file)) : {}),
  ...process.env,
};
const url = supplied ? new URL(supplied) : null;
const connection = url
  ? {
      host: url.hostname,
      port: Number(url.port || 5432),
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
    }
  : {
      host: local.DB_HOST === "localhost" ? "127.0.0.1" : local.DB_HOST,
      port: Number(local.DB_PORT || 5432),
      user: local.DB_USER,
      password: local.DB_PASSWORD,
    };
const name = "omni_message_center_test_" + randomBytes(8).toString("hex");
let admin,
  db,
  store,
  dispatch,
  audience,
  access,
  policy,
  wa,
  created = false;
const req = () => ({
  authContext: { id: 1, userTypeId: 1, roleSlug: "admin" },
});
const input = (patch = {}) => ({
  id: randomUUID(),
  channel: "email",
  account: "primary",
  kind: "individual",
  criteria: {},
  address: "one@example.test",
  payload: {
    mode: "new",
    subject: "Synthetic message",
    text: "Local test only",
  },
  ...patch,
});

before(async () => {
  assert.ok(
    ["localhost", "127.0.0.1", "::1"].includes(connection.host),
    "Message Center tests require loopback PostgreSQL",
  );
  admin = new pg.Client({
    ...connection,
    database: "postgres",
    ssl: false,
    connectionTimeoutMillis: 15000,
  });
  await admin.connect();
  assert.match(name, /^omni_message_center_test_[a-f0-9]{16}$/);
  await admin.query(`CREATE DATABASE "${name}"`);
  created = true;
  Object.assign(process.env, {
    DB_HOST: connection.host,
    DB_PORT: String(connection.port),
    DB_USER: connection.user,
    DB_PASSWORD: connection.password,
    DB_NAME: name,
    CONFIG_ENCRYPTION_KEY: "synthetic-message-center-encryption",
    OMNILODGE_WORKSPACE_WORKER: "true",
    DISABLE_OUTBOUND_MESSAGES: "true",
    DISABLE_OUTBOUND_EMAIL: "true",
    DISABLE_BACKGROUND_JOBS: "true",
    WHATSAPP_PHONE_NUMBER_ID: "123456789",
    WHATSAPP_ONBOARDING_GENERATION: "synthetic-generation",
  });
  db = (await import("../src/config/database.ts")).default;
  await db.authenticate();
  (await import("../src/models/defineAssociations.ts")).defineAssociations();
  await db.query(
    'CREATE TABLE users(id integer PRIMARY KEY,"userTypeId" integer,status boolean,approved boolean); INSERT INTO users VALUES(1,1,true,true)',
  );
  for (const model of [
    "UserType",
    "Page",
    "Module",
    "Action",
    "ModuleAction",
    "RolePagePermission",
    "RoleModulePermission",
    "ProductType",
    "Addon",
    "UserTypeProductType",
    "ConfigKey",
    "ConfigValue",
    "WhatsAppSourceState",
  ]) {
    const m = (await import(`../src/models/${model}.ts`)).default;
    await m.sync();
  }
  await up({ context: db.getQueryInterface() });
  await db.query(`INSERT INTO "userTypes"(id,slug,name,"isDefault",status,"createdAt","updatedAt") VALUES(1,'admin','Administrator',false,true,now(),now());
  INSERT INTO "productTypes"(id,name,"createdBy","createdAt","updatedAt") VALUES(1,'Main product',1,now(),now()),(2,'Food tour',1,now(),now());
  INSERT INTO addons(id,name,is_active,"createdAt","updatedAt") VALUES(1,'Cocktails',true,now(),now()),(2,'Inactive extra',false,now(),now());
  CREATE TABLE products(id integer PRIMARY KEY,name text,"productTypeId" integer,status boolean,storefront_config jsonb);
  CREATE TABLE guests(id integer PRIMARY KEY,name text,email text,"phoneNumber" text);
  CREATE TABLE booking_merges(source_booking_id bigint PRIMARY KEY,primary_booking_id bigint);
  CREATE TABLE bookings(id bigint PRIMARY KEY,platform text,platform_booking_id text,guest_id integer,status text,payment_status text,experience_date date,experience_start_at timestamptz,product_id integer,product_name text,guest_first_name text,guest_last_name text,guest_email text,guest_phone text,party_size_total integer,last_email_message_id text);
  CREATE TABLE booking_addons(id serial PRIMARY KEY,booking_id bigint,addon_id integer,quantity integer);
  INSERT INTO products VALUES(28,'Pub crawl',1,true,'{"timeZone":"Europe/Warsaw"}'),(29,'Food tour',2,true,'{}');
  INSERT INTO bookings VALUES
  (1,'viator','BR-1',NULL,'confirmed','paid','2026-12-10','2026-12-10T19:30:00Z',28,'Pub crawl','Alex','One','one@example.test','+48123456789',2),
  (2,'getyourguide','GYG2',NULL,'confirmed','paid','2026-12-10','2026-12-10T19:30:00Z',28,'Pub crawl','Alex','One','ONE@example.test','+48 123 456 789',3),
  (3,'omnilodge','OL3',NULL,'confirmed','unpaid','2026-12-11','2026-12-11T13:00:00Z',29,'Food tour','Casey','Two','two@example.test','+48987654321',1),
  (4,'viator','BR-4',NULL,'cancelled','refunded','2026-12-10','2026-12-10T19:30:00Z',28,'Pub crawl','Gone','Guest','cancelled@example.test','+48111111111',1),
  (5,'viator','BR-5',NULL,'confirmed','paid','2026-12-10','2026-12-10T19:30:00Z',28,'Pub crawl','Missing','Contact',NULL,NULL,1);
  INSERT INTO booking_addons(booking_id,addon_id,quantity) VALUES(1,1,1),(1,2,1),(2,1,1),(3,2,1);`);
  for (const model of ["BookingEmail", "BookingEvent"]) {
    await (await import(`../src/models/${model}.ts`)).default.sync();
  }
  await(await import('../src/models/AuditLog.ts')).default.sync();
  await(await import('../src/migrations/202612200004-tshirt-size-followups.ts')).up({context:db.getQueryInterface()});
  await(await import('../src/migrations/202609280003-whatsapp-template-management.ts')).up({context:db.getQueryInterface()});
  await db.query(' ALTER TABLE bookings ADD COLUMN pickup_location text; ALTER TABLE bookings ADD COLUMN updated_at timestamptz NOT NULL DEFAULT now()');
  // The migration defines "today" in Warsaw, including the UTC/Warsaw midnight boundary.
  await db.query(`UPDATE products SET storefront_config='{"content":{"meetingPoint":{"name":"Migration point","address":"Main square"}}}' WHERE id=28;
    INSERT INTO bookings(id,product_id,experience_date,pickup_location) VALUES(9001,28,(now() AT TIME ZONE 'Europe/Warsaw')::date,NULL),(9002,28,'2000-01-01',NULL),(9003,28,(now() AT TIME ZONE 'Europe/Warsaw')::date,'Provider pickup'),(9004,29,(now() AT TIME ZONE 'Europe/Warsaw')::date,NULL)`);
  await(await import('../src/migrations/202612120001-whatsapp-rich-messages.ts')).up({context:db.getQueryInterface()});
  const [pickupRows]=await db.query('SELECT id,pickup_location,pickup_location_source FROM bookings WHERE id BETWEEN 9001 AND 9004 ORDER BY id');
  assert.equal(pickupRows[0].pickup_location,'Migration point — Main square');assert.equal(pickupRows[0].pickup_location_source,'product_meeting_point');
  assert.equal(pickupRows[1].pickup_location,null);assert.equal(pickupRows[2].pickup_location,'Provider pickup');assert.equal(pickupRows[3].pickup_location,null);
  const [pickupAudit]=await db.query("SELECT count(*)::integer n FROM audit_logs WHERE action='booking.pickup.defaulted' AND entity_id='9001'");assert.equal(pickupAudit[0].n,1);
  await db.query(`DELETE FROM bookings WHERE id BETWEEN 9001 AND 9004; UPDATE products SET storefront_config='{"timeZone":"Europe/Warsaw"}' WHERE id=28`);

  console.log("Message Center fixtures ready");
  store = await import("../src/services/messageCenter/store.ts");
  console.log("Message store loaded");
  dispatch = await import("../src/services/messageCenter/dispatch.ts");
  console.log("Dispatch loaded");
  audience = await import("../src/services/messageCenter/audience.ts");
  access = await import("../src/services/messageCenter/access.ts");
  policy = await import("../src/services/messageCenter/policy.ts");
  wa = await import("../src/services/messageCenter/whatsapp.ts");
  await access.ensureMessageCenterAccessControl();
});
after(async () => {
  console.log("Closing test connection");
  if (db) await db.close();
  console.log("Test database connection closed");
  if (created) {
    assert.match(name, /^omni_message_center_test_[a-f0-9]{16}$/);
    await admin.query(`DROP DATABASE "${name}"`);
  }
  if (admin) await admin.end();
  console.log("Synthetic test database removed");
});
test("loads picker options using the real product-type and add-on schemas", async () => {
  const result = await audience.options();
  assert.deepEqual(result.productTypes.map(x => x.name), ['Food tour', 'Main product']);
  assert.deepEqual(result.addons, [{id:1,name:'Cocktails'}]);
  assert.equal(result.products.length, 2);
  assert.ok(result.platforms.includes('viator'));
});

test("filters dates, products, local times, platforms and add-ons; deduplicates contacts", async () => {
  const result = await audience.audience(
    {
      startDate: "2026-12-10",
      endDate: "2026-12-10",
      productIds: [28],
      startTimes: ["20:30"],
      addonIds: [1],
    },
    "email",
  );
  assert.equal(result.bookingCount, 2);
  assert.equal(result.contactCount, 1);
  assert.deepEqual(result.recipients[0].bookingIds, [1, 2]);
  assert.equal(result.recipients[0].guestCount, 5);
  assert.equal(
    (await audience.audience({ addonIds: [1, 2], addonMatch: "all" }, "email"))
      .bookingCount,
    1,
  );
  assert.equal(
    (
      await audience.audience(
        { platforms: ["getyourguide"], paymentStatuses: ["paid"] },
        "whatsapp",
      )
    ).contactCount,
    1,
  );
  const all = await audience.audience({}, "email");
  assert.equal(all.bookingCount, 4);
  assert.equal(all.missingContact, 1);
  assert.equal(all.contactCount, 2);
  assert.equal(
    (
      await audience.audience(
        { bookingIds: [4], statuses: ["cancelled"] },
        "email",
      )
    ).contactCount,
    1,
  );
});
test("archives encrypted conversations idempotently and keeps complete content during metadata refresh", async () => {
  const v = {
    channel: "email",
    account: "primary",
    threadId: "aabbcc",
    address: "one@example.test",
    providerId: "112233",
    direction: "inbound",
    at: new Date(),
    content: { text: "Private synthetic body" },
  };
  const c = await store.archiveMessage(v);
  await store.archiveMessage({
    ...v,
    metadataOnly: true,
    content: { text: "Short snippet" },
  });
  const saved = await store.rows(
    "SELECT content_encrypted FROM message_center_messages WHERE conversation_id=:id",
    { id: c.id },
  );
  assert.equal(saved.length, 1);
  assert.ok(!JSON.stringify(saved).includes("Private synthetic body"));
  const detail = await store.conversationDetail(c.id);
  assert.equal(detail.messages[0].text, "Private synthetic body");
  assert.equal(detail.address, "one@example.test");
  await assert.rejects(down({ context: db.getQueryInterface() }), /Preserve/);
});
test("freezes audience snapshots, rejects changed audiences and does not duplicate a submission", async () => {
  const criteria = { bookingIds: [1, 2] },
    preview = await audience.audience(criteria, "email");
  const raw = input({
    kind: "broadcast",
    criteria,
    audienceHash: dispatch.audienceFingerprint(preview.recipients),
  });
  await dispatch.submitDispatch(req(), raw);
  await dispatch.submitDispatch(req(), raw);
  assert.equal(
    (
      await store.rows(
        "SELECT id FROM message_center_recipients WHERE campaign_id=:id",
        { id: raw.id },
      )
    ).length,
    1,
  );
  await assert.rejects(
    dispatch.submitDispatch(req(), {
      ...raw,
      payload: { ...raw.payload, text: "Changed" },
    }),
    (e) => e.status === 409,
  );
  await assert.rejects(
    dispatch.submitDispatch(req(), {
      ...raw,
      id: randomUUID(),
      audienceHash: "stale",
    }),
    (e) => e.status === 409,
  );
  await dispatch.changeCampaign(raw.id, "cancel");
});
test("environment isolation prevents any provider call; accepted sends and unknown sends are not replayed", async () => {
  const raw = input();
  await dispatch.submitDispatch(req(), raw);
  let sends = 0;
  const email = async () => {
    sends++;
    return { providerId: "aabbdd", conversationId: null };
  };
  await dispatch.processMessageQueue({ email });
  assert.equal(sends, 0);
  process.env.DISABLE_OUTBOUND_MESSAGES = "false";
  process.env.DISABLE_OUTBOUND_EMAIL = "false";
  process.env.DISABLE_BACKGROUND_JOBS = "false";
  try {
    await Promise.all([
      dispatch.processMessageQueue({ email }),
      dispatch.processMessageQueue({ email }),
    ]);
    assert.equal(sends, 1);
    await dispatch.processMessageQueue({ email });
    assert.equal(sends, 1);
    assert.equal(
      (await dispatch.campaignDetail(raw.id)).recipients[0].status,
      "sent",
    );
    const uncertain = input();
    await dispatch.submitDispatch(req(), uncertain);
    const ambiguous = async () => {
      sends++;
      throw new Error("Network failed after submission");
    };
    await dispatch.processMessageQueue({ email: ambiguous });
    await dispatch.processMessageQueue({ email: ambiguous });
    assert.equal(sends, 2);
    assert.equal(
      (await dispatch.campaignDetail(uncertain.id)).recipients[0].status,
      "unknown",
    );
  } finally {
    process.env.DISABLE_OUTBOUND_MESSAGES = "true";
    process.env.DISABLE_OUTBOUND_EMAIL = "true";
    process.env.DISABLE_BACKGROUND_JOBS = "true";
  }
});
test("rechecks revoked permissions, cancelled bookings and stale worker claims", async () => {
  const raw = input();
  await dispatch.submitDispatch(req(), raw);
  await db.query("UPDATE users SET status=false WHERE id=1");
  let sends = 0;
  process.env.DISABLE_OUTBOUND_MESSAGES = "false";
  process.env.DISABLE_OUTBOUND_EMAIL = "false";
  process.env.DISABLE_BACKGROUND_JOBS = "false";
  try {
    await dispatch.processMessageQueue({
      email: async () => {
        sends++;
        return { providerId: "never", conversationId: null };
      },
    });
    assert.equal(sends, 0);
    assert.equal(
      (await dispatch.campaignDetail(raw.id)).recipients[0].status,
      "skipped",
    );
  } finally {
    await db.query("UPDATE users SET status=true WHERE id=1");
    process.env.DISABLE_OUTBOUND_MESSAGES = "true";
    process.env.DISABLE_OUTBOUND_EMAIL = "true";
    process.env.DISABLE_BACKGROUND_JOBS = "true";
  }
  const criteria = { bookingIds: [1] },
    snapshot = await audience.audience(criteria, "email");
  const cancelled = input({
    kind: "broadcast",
    criteria,
    audienceHash: dispatch.audienceFingerprint(snapshot.recipients),
  });
  await dispatch.submitDispatch(req(), cancelled);
  await db.query("UPDATE bookings SET status='cancelled' WHERE id=1");
  process.env.DISABLE_OUTBOUND_MESSAGES = "false";
  process.env.DISABLE_OUTBOUND_EMAIL = "false";
  process.env.DISABLE_BACKGROUND_JOBS = "false";
  try {
    await dispatch.processMessageQueue({
      email: async () => {
        sends++;
        return { providerId: "never-cancelled", conversationId: null };
      },
    });
    assert.equal(sends, 0);
    assert.equal(
      (await dispatch.campaignDetail(cancelled.id)).recipients[0].status,
      "skipped",
    );
  } finally {
    await db.query("UPDATE bookings SET status='confirmed' WHERE id=1");
    process.env.DISABLE_OUTBOUND_MESSAGES = "true";
    process.env.DISABLE_OUTBOUND_EMAIL = "true";
    process.env.DISABLE_BACKGROUND_JOBS = "true";
  }
  const stale = input();
  await dispatch.submitDispatch(req(), stale);
  await db.query(
    "UPDATE message_center_recipients SET status='sending',claim_at=now()-interval '11 minutes' WHERE campaign_id=:id",
    { replacements: { id: stale.id } },
  );
  process.env.DISABLE_OUTBOUND_MESSAGES = "false";
  process.env.DISABLE_OUTBOUND_EMAIL = "false";
  process.env.DISABLE_BACKGROUND_JOBS = "false";
  try {
    await dispatch.processMessageQueue({
      email: async () => {
        throw new Error("must not send");
      },
    });
    const result = await dispatch.campaignDetail(stale.id);
    assert.equal(result.status, "completed");
    assert.equal(result.recipients[0].status, "unknown");
  } finally {
    process.env.DISABLE_OUTBOUND_MESSAGES = "true";
    process.env.DISABLE_OUTBOUND_EMAIL = "true";
    process.env.DISABLE_BACKGROUND_JOBS = "true";
  }
});
test("captures WhatsApp inbound replies, quoted context and opt-outs without inventing phone numbers", async () => {
  const at = new Date(),
    address = "+48123456789",
    account = wa.whatsappAccount();
  const c = await store.archiveMessage({
    channel: "whatsapp",
    account,
    threadId: policy.contactKey("whatsapp", address),
    address,
    providerId: "wamid.test.out",
    direction: "outbound",
    at: new Date(at.getTime() - 1000),
    content: { text: "Local test message" },
  });
  const campaign = randomUUID();
  await db.query(
    "INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,criteria,payload_encrypted,request_hash,status,created_by) VALUES(:id,'Test','whatsapp',:account,'individual','{}',CAST(:payload AS jsonb),'test','completed',1)",
    {
      replacements: {
        id: campaign,
        account,
        payload: policy.seal({ text: "Test" }),
      },
    },
  );
  await db.query(
    "INSERT INTO message_center_recipients(id,campaign_id,contact_key,address_encrypted,status,conversation_id,provider_message_id,sent_at) VALUES(:id,:campaign,:key,CAST(:address AS jsonb),'sent',:conversation,'wamid.test.out',:at)",
    {
      replacements: {
        id: randomUUID(),
        campaign,
        key: policy.contactKey("whatsapp", address),
        address: policy.seal(address),
        conversation: c.id,
        at: new Date(at.getTime() - 1000),
      },
    },
  );
  const event = {
    kind: "message",
    source: "messages",
    direction: "inbound",
    action: "create",
    wabaId: "123",
    phoneNumberId: "123456789",
    timestamp: at,
    messageId: "wamid.test.in",
    targetMessageId: null,
    senderWaId: "48123456789",
    recipientWaId: null,
    contactName: "Synthetic customer",
    messageType: "text",
    text: "I received your test",
    contextMessageId: "wamid.test.out",
  };
  await wa.archiveWhatsAppEvents({ events: [event, event] });
  const detail = await store.conversationDetail(c.id);
  assert.equal(detail.messages.length, 2);
  assert.equal(detail.messages.at(-1).text, "I received your test");
  const result = await dispatch.campaignDetail(campaign);
  assert.ok(result.recipients[0].repliedAt);
  assert.equal(result.recipients[0].replyMatch, "quoted_message");
  await wa.archiveWhatsAppEvents({
    events: [
      {
        ...event,
        messageId: "wamid.stop",
        text: "STOP",
        contextMessageId: null,
        timestamp: new Date(at.getTime() + 1000),
      },
    ],
  });
  assert.ok((await store.conversationDetail(c.id)).optedOutAt);
  const reconnected = await store.archiveMessage({
    channel: "whatsapp",
    account: "new-connection",
    threadId: policy.contactKey("whatsapp", address),
    address,
    providerId: "wamid.new",
    direction: "inbound",
    at: new Date(at.getTime() + 2000),
    content: { text: "New connection" },
  });
  assert.ok(
    (await store.conversationDetail(reconnected.id)).optedOutAt,
    "Opt-out survives a connection change",
  );
  const status = {
    kind: "status",
    source: "messages",
    wabaId: "123",
    phoneNumberId: "123456789",
    timestamp: at,
    messageId: "wamid.test.out",
    recipientWaId: "48123456789",
    status: "read",
    conversationId: null,
    deliveryErrorCode: null,
    deliveryErrorTitle: null,
    deliveryErrorDetails: null,
  };
  await wa.archiveWhatsAppEvents({
    events: [status, { ...status, status: "delivered" }],
  });
  assert.equal(
    (await dispatch.campaignDetail(campaign)).recipients[0].status,
    "read",
    "A delayed delivered callback cannot downgrade read",
  );
});

test("unified inbox retains ignored archive-only mail, exact parser diagnostics and event-linked bookings", async () => {
  const context = await import("../src/services/messageCenter/context.ts");
  const Email = (await import("../src/models/BookingEmail.ts")).default;
  const Event = (await import("../src/models/BookingEvent.ts")).default;
  const email = await Email.create({messageId:"aabb1122",threadId:"aabb3344",fromAddress:"Operator <sender@example.test>",subject:"Synthetic ignored booking",snippet:"Retained import",receivedAt:new Date(),ingestionStatus:"ignored",failureReason:"Sender did not match approved resale sender",rawPayload:JSON.stringify({payload:{mimeType:"text/html",body:{data:Buffer.from("<p>Synthetic email</p>").toString("base64url")}}})});
  await Event.create({bookingId:1,emailId:email.id,emailMessageId:email.messageId,eventType:"created",platform:"viator",eventPayload:{reference:"BR-1"}});
  const inbox = await context.importInbox("primary","Synthetic ignored",undefined,"").catch(e=>{console.error(e.sql);throw e;});
  assert.equal(inbox.rows.length,1);
  assert.equal(inbox.rows[0].ingestionStatus,"ignored");
  const preview=await context.importPreview(email.id);
  assert.equal(preview.message.html,"<p>Synthetic email</p>");
  assert.match(preview.processing.failureReason,/approved resale sender/);
  assert.equal(Number(preview.processing.events[0].bookingId),1);
  assert.equal((await context.importInbox("backup","",undefined,"")).rows.length,0);
  const c=await store.archiveMessage({channel:"email",account:"primary",threadId:"aabb3344",address:"sender@example.test",providerId:"aabb1122",direction:"inbound",at:new Date(),content:{text:"Operator notification"}});
  assert.deepEqual((await context.conversationBookings(c.id)).rows.map(b=>b.id),[1]);
  assert.ok((await context.bookingConversations(1)).rows.some(row=>row.id===c.id));
  const phone=await store.archiveMessage({channel:"whatsapp",account:"phone:generation",threadId:"exact-phone-test",address:"+48123456789",providerId:"exact-phone",direction:"inbound",at:new Date(),content:{text:"Exact phone"}});
  assert.deepEqual((await context.conversationBookings(phone.id)).rows.map(b=>b.id).sort(),[1,2]);
});

test("import pagination covers tied timestamps without duplicates and separates mailbox namespaces", async () => {
  const context = await import("../src/services/messageCenter/context.ts");
  const Email = (await import("../src/models/BookingEmail.ts")).default;
  for(let n=0;n<28;n++) await Email.create({messageId:`page${n}`,subject:'Pagination fixture',ingestionStatus:'pending',receivedAt:new Date('2026-12-11T00:00:00Z')});
  await Email.create({messageId:'backup:aabb1122',subject:'Backup only fixture',ingestionStatus:'failed',failureReason:'Synthetic backup failure'});
  const first=await context.importInbox('primary','Pagination fixture',undefined,'');
  assert.equal(first.rows.length,25);assert.equal(first.hasMore,true);
  const next=await context.importInbox('primary','Pagination fixture',first.nextCursor,'');
  assert.equal(next.rows.length,3);assert.equal(next.hasMore,false);
  assert.equal(new Set([...first.rows,...next.rows].map(e=>e.id)).size,28);
  const backup=await context.ingestionDetails('backup',['aabb1122']);
  assert.equal(backup[0].failureReason,'Synthetic backup failure');
  assert.equal((await context.ingestionDetails('primary',['aabb1122']))[0].ingestionStatus,'ignored');
  await assert.rejects(()=>context.importInbox('primary','', 'invalid', ''),/Invalid import page/);
});

test('dynamic automation uses real booking fields, queues once, rechecks edits and never replays accepted sends',async()=>{
  const migration=await import('../src/migrations/202612110002-message-automations.ts');
  const engine=await import('../src/services/messageCenter/automationPolicy.ts');
  const automations=await import('../src/services/messageCenter/automationService.ts');
  const existing=(await store.rows("SELECT column_name FROM information_schema.columns WHERE table_name='bookings'")).map(x=>x.column_name);
  for(const field of engine.bookingRuleFields.filter(f=>f.column&&!existing.includes(f.column))) {
    const type=field.kind==='datetime'?'timestamptz':field.kind==='date'?'date':field.kind==='number'?'numeric':'text';
    await db.query(`ALTER TABLE bookings ADD COLUMN "${field.column}" ${type}`);
  }
  await db.query('ALTER TABLE booking_addons ADD COLUMN platform_addon_name text');
  for(const model of ['AuditLog','EmailTemplate']) await (await import(`../src/models/${model}.ts`)).default.sync();
  await migration.up({context:db.getQueryInterface()});
  // This fixture applies a deliberately small schema instead of the full app
  // migration chain. Apply the real follow-up delivery migration as well.
  await db.query(`CREATE TABLE task_automation_items(id bigserial PRIMARY KEY,booking_id bigint,rule_id text,kind text,status text);
    CREATE TABLE task_automation_queue(kind text,entity_id bigint,PRIMARY KEY(kind,entity_id));`);
  const staffMigration=await import('../src/migrations/202612140001-staff-whatsapp-invitations.ts');
  await staffMigration.up({context:db.getQueryInterface()});
  assert.equal((await staffMigration.verify({context:db.getQueryInterface()})).ok,true);
  const EmailTemplate=(await import('../src/models/EmailTemplate.ts')).default;
  const template=EmailTemplate.build();Object.assign(template,{name:'Synthetic reminder',templateType:'plain_text',subjectTemplate:'Booking {{platformBookingId}}',bodyTemplate:'Hello {{guestFirstName}}, {{partySizeTotal}} guests.',isActive:true});await template.save();
  const now=new Date(),earlier=new Date(now.getTime()-2*3600000),tomorrow=new Date(now.getTime()+86400000);
  await db.query(`UPDATE bookings SET created_at='2000-01-01'; INSERT INTO bookings(id,platform,platform_booking_id,status,payment_status,experience_date,experience_start_at,product_id,product_name,guest_first_name,guest_last_name,guest_email,guest_phone,party_size_total,created_at) VALUES(51,'viator','BR-AUTO','confirmed','paid',CURRENT_DATE,:start,28,'Pub crawl','Alex','Fixture','auto@example.test','+48123456780',9,:created)`,{replacements:{start:tomorrow,created:earlier}});
  const definition={channel:'email',account:'primary',templateId:String(template.id),conditions:{all:[{field:'partySizeTotal',operator:'gt',value:8},{field:'productTypeId',operator:'eq',value:1}]},timing:{field:'createdAt',offsetMinutes:60,late:'send_if_upcoming',maxLateMinutes:null}};
  const preview=await automations.previewAutomation(definition,51);
  assert.equal(preview.conditions.matches,true);assert.equal(preview.timing.ready,true);assert.equal(preview.preview.textBody,'Hello Alex, 9 guests.');
  assert.equal((await automations.previewAutomation(definition,51,tomorrow.toISOString())).conditions.matches,false);
  await db.query("UPDATE bookings SET status='cancelled' WHERE id=51");
  assert.equal((await automations.previewAutomation(definition,51)).conditions.matches,false);
  assert.equal((await automations.previewAutomation({...definition,includeCancelled:true},51)).conditions.matches,true);
  await db.query("UPDATE bookings SET status='confirmed' WHERE id=51");
  let rule=await automations.saveAutomation({name:'Synthetic group reminder',enabled:false,definition,eligibleFrom:'1970-01-01T00:00:00Z'},1);
  await automations.processMessageAutomations(now);
  assert.equal((await store.rows('SELECT id FROM message_automation_deliveries')).length,0);
  process.env.DISABLE_OUTBOUND_MESSAGES='false';process.env.DISABLE_OUTBOUND_EMAIL='false';process.env.DISABLE_BACKGROUND_JOBS='false';
  let sends=0;const email=async input=>{sends++;assert.equal(input.payload.text,'Hello Alex, 9 guests.');return {providerId:'synthetic-auto-1',conversationId:null};};
  try {
    rule=await automations.saveAutomation({name:rule.name,enabled:true,definition,eligibleFrom:rule.eligible_from,version:rule.version},1,rule.id);
    await Promise.all([automations.processMessageAutomations(now),automations.processMessageAutomations(now)]);
    let delivery=(await store.rows('SELECT * FROM message_automation_deliveries WHERE rule_id = :id',{id:rule.id}))[0];
    assert.equal(delivery.status,'queued');
    await db.query('UPDATE bookings SET party_size_total=8 WHERE id=51');
    await dispatch.processMessageQueue({email});assert.equal(sends,0);
    assert.equal((await dispatch.campaignDetail(delivery.campaign_id)).recipients[0].status,'skipped');
    await db.query('UPDATE bookings SET party_size_total=9 WHERE id=51');
    await automations.processMessageAutomations(new Date(now.getTime()+120000));
    await dispatch.processMessageQueue({email});assert.equal(sends,1);
    await automations.processMessageAutomations(new Date(now.getTime()+240000));
    await dispatch.processMessageQueue({email});assert.equal(sends,1);
    assert.equal((await store.rows('SELECT status FROM message_automation_deliveries WHERE rule_id = :id',{id:rule.id}))[0].status,'sent');
    await assert.rejects(automations.saveAutomation({name:rule.name,enabled:true,definition,eligibleFrom:rule.eligible_from,version:1},1,rule.id),e=>e.status===409);
    let paused=await automations.saveAutomation({name:'Paused before dispatch',enabled:true,definition,eligibleFrom:'1970-01-01T00:00:00Z'},1);
    await automations.processMessageAutomations(new Date(now.getTime()+360000));
    const queued=(await store.rows('SELECT * FROM message_automation_deliveries WHERE rule_id = :id',{id:paused.id}))[0];
    assert.equal(queued.status,'queued');
    await automations.saveAutomation({name:paused.name,enabled:false,definition,eligibleFrom:paused.eligible_from,version:paused.version},1,paused.id);
    await dispatch.processMessageQueue({email});assert.equal(sends,1);
    assert.equal((await dispatch.campaignDetail(queued.campaign_id)).recipients[0].status,'cancelled');
    await assert.rejects(migration.down({context:db.getQueryInterface()}),/preserved/);
  } finally {process.env.DISABLE_OUTBOUND_MESSAGES='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_BACKGROUND_JOBS='true';}
});


test('initial scans omit expired history, keep scheduled bookings and sort by experience date descending',async()=>{
  const automations=await import('../src/services/messageCenter/automationService.ts');
  const now=new Date(Date.now()+600000),past=new Date(now.getTime()-86400000),next=new Date(now.getTime()+86400000),later=new Date(now.getTime()+172800000);
  await db.query(`INSERT INTO bookings(id,platform,platform_booking_id,status,experience_date,experience_start_at,product_id,guest_email,party_size_total,created_at)
    VALUES(52,'viator','BR-EXPIRED','confirmed',CAST(:past AS timestamptz)::date,:past,28,'past@example.test',1,now()),
    (53,'viator','BR-NEXT','confirmed',CAST(:next AS timestamptz)::date,:next,28,'next@example.test',1,now()),
    (54,'viator','BR-LATER','confirmed',CAST(:later AS timestamptz)::date,:later,28,'later@example.test',1,now())`,{replacements:{past,next,later}});
  const template=(await (await import('../src/models/EmailTemplate.ts')).default.findAll())[0];
  const definition={channel:'email',templateId:String(template.id),conditions:{field:'id',operator:'in',value:[52,53,54]},timing:{field:'experienceStartAt',offsetMinutes:-15,late:'send',maxLateMinutes:95}};
  const rule=await automations.saveAutomation({name:'History fixture',enabled:true,definition,eligibleFrom:'2026-01-01T00:00:00Z'},1);
  process.env.DISABLE_OUTBOUND_MESSAGES='false';process.env.DISABLE_BACKGROUND_JOBS='false';
  try {
    await automations.processMessageAutomations(now);
    const history=await automations.listAutomationHistory(rule.id,0);
    assert.deepEqual(history.rows.map(d=>Number(d.booking_id)),[54,53]);
    assert.ok(history.rows.every(d=>d.status==='scheduled'&&!d.campaign_id));
    assert.equal(history.hasMore,false);
    await db.query(`INSERT INTO message_automation_deliveries(id,rule_id,booking_id,rule_version,anchor_value,due_at,discovered_at,status,reason)
      VALUES(:id,:rule,52,1,:past,CAST(:past AS timestamptz)-interval '15 minutes',:now,'scheduled','Late-message window has expired.')`,{replacements:{id:randomUUID(),rule:rule.id,past,now}});
    await automations.processMessageAutomations(new Date(now.getTime()+120000));
    assert.equal((await store.rows('SELECT status FROM message_automation_deliveries WHERE rule_id=:id AND booking_id=52',{id:rule.id}))[0].status,'skipped');
    await automations.saveAutomation({name:rule.name,enabled:false,definition,eligibleFrom:rule.eligible_from,version:rule.version},1,rule.id);
    const bounded={...definition,conditions:{all:[definition.conditions,{field:'experienceDate',operator:'gte',value:next.toISOString().slice(0,10)}]}};
    const boundedRule=await automations.saveAutomation({name:'Date-bounded scan fixture',enabled:true,definition:bounded,eligibleFrom:rule.eligible_from},1);
    await automations.processMessageAutomations(new Date(now.getTime()+240000));
    assert.deepEqual((await automations.listAutomationHistory(boundedRule.id,0)).rows.map(d=>Number(d.booking_id)),[54,53]);
    await automations.saveAutomation({name:boundedRule.name,enabled:false,definition:bounded,eligibleFrom:boundedRule.eligible_from,version:boundedRule.version},1,boundedRule.id);
  } finally {process.env.DISABLE_OUTBOUND_MESSAGES='true';process.env.DISABLE_BACKGROUND_JOBS='true';}
});

test('visual and HTML template drafts use one renderer, immutable individual snapshots and recipient-specific broadcast data',async()=>{
  const templates=await import('../src/services/messageCenter/emailTemplates.ts');
  const {visualPreset,serializeDesign,HTML_MARKER}=await import('../../ui/src/components/messageCenter/emailDesign.ts');
  const EmailTemplate=(await import('../src/models/EmailTemplate.ts')).default;
  await db.query("UPDATE bookings SET currency='PLN',price_gross=120,base_amount=120 WHERE id IN(1,2,3)");
  const value={name:'Visual confirmation fixture',templateType:'react_email',subjectTemplate:'Hi {{guestFirstName}} · {{booking_reference}}',bodyTemplate:serializeDesign(visualPreset()),isActive:true};
  const saved=EmailTemplate.build();Object.assign(saved,value);await saved.save();
  await db.query(`UPDATE products SET storefront_config='{"content":{"meetingPoint":{"name":"Fixture meeting point"}}}' WHERE id=28`);
  const draft=await templates.normalizeEmailDraft(req(),{templateId:Number(saved.id),...value,bookingId:1});
  const preview=await templates.renderEmailDraft(draft);assert.match(preview.htmlBody,/booked, Alex/);assert.match(preview.htmlBody,/#ff168f/);assert.match(preview.htmlBody,/BR-1/);assert.match(preview.htmlBody,/Fixture meeting point/);
  const request=input({payload:{mode:'new',text:'',subject:value.subjectTemplate,emailDraft:draft,emailPreviewHash:policy.payloadHash(preview)}});
  const dispatchResult=await dispatch.submitDispatch(req(),request);
  await db.query("UPDATE bookings SET guest_first_name='Changed after preview' WHERE id=1");
  assert.equal((await dispatch.submitDispatch(req(),request)).id,dispatchResult.id,'Accepted requests remain idempotent after live data changes');
  await assert.rejects(dispatch.submitDispatch(req(),{...request,id:randomUUID()}),e=>e.status===409&&e.message.includes('Preview'));
  let delivered;const fakeEmail=async x=>{if(x.payload.emailDraft)delivered=x;return{providerId:'synthetic-visual-'+randomUUID(),conversationId:null};};
  process.env.DISABLE_OUTBOUND_MESSAGES='false';process.env.DISABLE_OUTBOUND_EMAIL='false';process.env.DISABLE_BACKGROUND_JOBS='false';
  try{for(let i=0;i<20&&!delivered;i++)await dispatch.processMessageQueue({email:fakeEmail,whatsapp:async()=>({providerId:'synthetic-wa-'+randomUUID(),conversationId:null})});}finally{process.env.DISABLE_OUTBOUND_MESSAGES='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_BACKGROUND_JOBS='true';}
  assert.equal(delivered.payload.html,preview.htmlBody);assert.equal(delivered.payload.subject,preview.subject);
  await saved.reload();assert.equal(saved.bodyTemplate,value.bodyTemplate,'The saved design is not overwritten by compose changes');
  const a=await templates.renderEmailDraft({...draft,bookingId:999},[2]);const b=await templates.renderEmailDraft({...draft,bookingId:999},[3]);assert.match(a.subject,/Alex/);assert.match(a.subject,/GYG2/);assert.match(b.subject,/Casey/);assert.doesNotMatch(b.subject,/GYG2/);
  const custom=await templates.normalizeEmailDraft(req(),{templateType:'react_email',subjectTemplate:'HTML fixture',bodyTemplate:HTML_MARKER+JSON.stringify({html:'<h1 onclick="bad()">Hello {{guestFirstName}}</h1><script>bad()</script>',css:'h1{color:#ff168f}'}),bookingId:3});const html=await templates.renderEmailDraft(custom);assert.match(html.htmlBody,/Hello Casey/);assert.doesNotMatch(html.htmlBody,/onclick|<script/);
  const advanced=await templates.normalizeEmailDraft(req(),{templateType:'react_email',subjectTemplate:'React fixture',bodyTemplate:'// @react-email-template-source\nreturn <div>{input.context.guestFirstName.toUpperCase()}</div>;',bookingId:3});assert.match((await templates.renderEmailDraft(advanced)).htmlBody,/CASEY/);
});

test('legacy saved customer templates render through the actual React email pipeline',async()=>{
 const templates=await import('../src/services/messageCenter/emailTemplates.ts');
 const draft=await templates.normalizeEmailDraft(req(),{templateType:'react_email',subjectTemplate:'Update - {{productName}}',bodyTemplate:'Hi {{customerName}},\n\nWe are contacting you about {{productName}} on {{bookingDateDisplay}}. Booking {{bookingReference}}.',bookingId:3});
 const rendered=await templates.renderEmailDraft(draft);
 assert.match(rendered.subject,/Food tour/i);assert.match(rendered.textBody,/Hi Casey/);assert.match(rendered.textBody,/OL3/);assert.ok(rendered.htmlBody.includes('Casey'));assert.doesNotMatch(rendered.htmlBody,/\{\{(?:customerName|bookingDateDisplay|bookingReference)\}\}/);
});


test('rich WhatsApp migration, QR pixels, usage deduplication and pickup provenance use the real database',async()=>{
 const usage=await import('../src/services/messageCenter/whatsappUsage.ts');
 const status={kind:'status',source:'messages',wabaId:'123',phoneNumberId:'123456789',messageId:'wamid.usage',status:'delivered',timestamp:new Date(),pricing:{billable:true,category:'utility',type:'regular',model:'PMP',subtype:'new'}};
 await usage.recordWhatsAppUsage(status);await usage.recordWhatsAppUsage(status);
 await usage.recordWhatsAppUsage({...status,status:'read',timestamp:new Date(status.timestamp.getTime()-1000),pricing:{billable:false,category:'service',type:'old',model:'old',subtype:'old'}});
 const ledger=(await store.rows("SELECT * FROM message_center_whatsapp_usage WHERE provider_message_id='wamid.usage'"))[0];
 assert.equal(ledger.billable,true);assert.equal(ledger.pricing_type,'regular');assert.equal(ledger.pricing_subtype,'new');
 assert.equal((await store.rows("SELECT count(*)::integer n FROM message_center_whatsapp_usage WHERE provider_message_id='wamid.usage'"))[0].n,1);
 const media=await import('../src/services/messageCenter/whatsappMedia.ts');
 const qr=await media.bookingQrPreview(1);assert.equal(qr.qr.value,'BR-1');assert.equal(qr.qr.field,'platform_booking_id');
 const first=await media.bookingQrAsset(1,1),second=await media.bookingQrAsset(1,1);assert.equal(first,second);
 assert.equal((await media.readWhatsAppMedia(first)).buffer.equals(qr.buffer),true);
 const Booking=(await import('../src/models/Booking.ts')).default;
 const b=await Booking.findByPk(1,{attributes:['id','productId','pickupLocation','pickupLocationSource']});
 b.pickupLocation='';await b.save({fields:['pickupLocation']});await b.reload({attributes:['id','productId','pickupLocation','pickupLocationSource']});
 assert.equal(b.pickupLocation,'Fixture meeting point');assert.equal(b.pickupLocationSource,'product_meeting_point');
 b.pickupLocation='Provider pickup';await b.save({fields:['pickupLocation']});await b.reload({attributes:['id','productId','pickupLocation','pickupLocationSource']});assert.equal(b.pickupLocationSource,'provided');
 const migration=await import('../src/migrations/202612120001-whatsapp-rich-messages.ts');await assert.rejects(migration.down({context:db.getQueryInterface()}),/Preserve/);
});


test('booking communications read both customer mail and reference-only retained imports without a provider request',async()=>{
  await db.query('ALTER TABLE bookings ADD COLUMN IF NOT EXISTS last_email_message_id text');
  await db.query(`INSERT INTO bookings(id,platform_booking_id,guest_email,guest_phone) VALUES(19001,'GYG-COMMS-19001','history@example.test','+48123456791');
    INSERT INTO booking_emails(message_id,thread_id,subject,from_address,to_addresses,snippet,ingestion_status,"createdAt","updatedAt") VALUES
    ('comms-reference',NULL,'Update GYG-COMMS-19001','relay@platform.test','team@example.test','Reference-only email','ignored',now(),now()),
    ('comms-address',NULL,'Customer question','Customer <history@example.test>','team@example.test','Email-only match','failed',now(),now()),
    ('comms-other',NULL,'Update GYG-COMMS-190010','other@example.test','team@example.test','Should not match','ignored',now(),now());`);
  const context=await import('../src/services/messageCenter/context.ts');
  const email=await context.bookingConversations(19001,false,0,'email');
  assert.deepEqual(new Set(email.imports.map(m=>m.messageId)),new Set(['comms-reference','comms-address']));
  const chat=await store.archiveMessage({channel:'whatsapp',account:'fixture-communications',threadId:'fixture-comms',address:'+48123456791',providerId:'wamid.comms.fixture',direction:'outbound',at:new Date(),status:'failed',content:{text:'Saved actual message'},bookingIds:[19001]});
  const wa=await context.bookingConversations(19001,true,0,'whatsapp');
  assert.equal(wa.rows.length,1);assert.equal(wa.rows[0].id,chat.id);assert.equal(wa.imports.length,0);
  const campaignId=randomUUID();
  await db.query(`INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,criteria,payload_encrypted,request_hash,status,created_by)
    VALUES(:id,'Feedback attempt','whatsapp','fixture-communications','individual','{}',CAST(:payload AS jsonb),:hash,'completed',1);
    INSERT INTO message_center_recipients(id,campaign_id,contact_key,address_encrypted,booking_ids,status,last_error)
    VALUES(:recipient,:id,:key,CAST(:address AS jsonb),ARRAY[19001],'failed','Synthetic unreachable recipient')`,
    {replacements:{id:campaignId,recipient:randomUUID(),payload:policy.seal({text:'Failed draft',mode:'new'}),hash:'0'.repeat(64),
      key:policy.contactKey('whatsapp','+48123456791'),address:policy.seal('+48123456791')}});
  await db.query(`INSERT INTO booking_tshirt_size_requests(id,booking_id,addon_id,quantity,nonce,status,last_error)
    VALUES(:id,19001,2,1,:nonce,'blocked','Size template is awaiting approval')`,{replacements:{id:randomUUID(),nonce:randomUUID()}});
  const history=await(await import('../src/services/messageCenter/bookingDeliveryHistory.ts')).bookingDeliveryHistory(19001,'whatsapp');
  assert.equal(history.rows.some(r=>r.status==='failed'&&r.error==='Synthetic unreachable recipient'&&r.draft.text==='Failed draft'),true);
  assert.equal(history.rows.some(r=>r.status==='blocked'&&r.error==='Size template is awaiting approval'&&r.providerId===null),true);
  await db.query(`UPDATE message_center_recipients SET conversation_id=:conversation,provider_message_id='wamid.comms.fixture' WHERE campaign_id=:campaign`,{replacements:{conversation:chat.id,campaign:campaignId}});
  const detail=await store.conversationDetail(chat.id);assert.equal(detail.messages[0].text,'Saved actual message');assert.equal(detail.messages[0].status,'failed');assert.equal(detail.messages[0].error,'Synthetic unreachable recipient');
  await db.query(`UPDATE message_center_messages SET delivery_status='read' WHERE conversation_id=:id`,{replacements:{id:chat.id}});
  assert.equal((await store.conversationDetail(chat.id)).messages[0].error,null);
});

test('booking email lookup deduplicates exact mailbox/message identities and retains uncached messages in the same thread',async()=>{
  const context=await import('../src/services/messageCenter/context.ts');
  await db.query(`INSERT INTO bookings(id,platform_booking_id,guest_email) VALUES(19002,'REF-DEDUP-19002','dedup@example.test');
    INSERT INTO booking_emails(message_id,thread_id,subject,from_address,ingestion_status,"createdAt","updatedAt") VALUES
    ('dedup-1','dedup-thread','REF-DEDUP-19002','relay@platform.test','processed',now(),now()),
    ('dedup-2','dedup-thread','REF-DEDUP-19002','relay@platform.test','failed',now(),now()),
    ('backup:dedup-1','backup:dedup-thread','REF-DEDUP-19002','relay@platform.test','ignored',now(),now());`);
  const chat=await store.archiveMessage({channel:'email',account:'primary',threadId:'dedup-thread',address:'relay@platform.test',providerId:'dedup-1',direction:'inbound',at:new Date(),content:{text:'Saved Gmail message'}});
  const first=await context.bookingConversations(19002,false,0,'email');
  assert.deepEqual(first.rows.map(c=>c.id),[chat.id]);
  assert.deepEqual(new Set(first.imports.map(m=>m.messageId)),new Set(['dedup-2','backup:dedup-1']));
  assert.equal(first.imports.find(m=>m.messageId==='dedup-2').ingestionStatus,'failed');
  const backup=await store.archiveMessage({channel:'email',account:'backup',threadId:'dedup-thread',address:'relay@platform.test',providerId:'dedup-1',direction:'inbound',at:new Date(),content:{text:'Different mailbox'}});
  const second=await context.bookingConversations(19002,false,0,'email');
  assert.deepEqual(new Set(second.rows.map(c=>c.id)),new Set([chat.id,backup.id]));
  assert.deepEqual(second.imports.map(m=>m.messageId),['dedup-2']);
  const info=await context.ingestionDetails('primary',['dedup-1']);
  assert.equal(info.length,1);assert.equal(info[0].ingestionStatus,'processed');
});

test('booking email archive scan runs once with a larger unrelated mailbox, with independent result pagination',async()=>{
  const context=await import('../src/services/messageCenter/context.ts');
  const {bookingEmailLookupSql}=await import('../src/services/messageCenter/bookingEmailLookup.ts');
  await db.query(`INSERT INTO bookings(id,platform_booking_id,guest_email) VALUES(19003,'REF-PAGE-19003','page@example.test');
    INSERT INTO booking_emails(message_id,subject,from_address,ingestion_status,"createdAt","updatedAt")
    SELECT 'lookup-bench-'||n,'Unrelated message','someone@example.test','ignored',now(),now() FROM generate_series(1,5000) n;
    INSERT INTO message_center_conversations(id,channel,account_key,provider_thread_id,contact_key,last_message_at)
    SELECT md5('lookup-bench-'||n)::uuid,'email','primary','lookup-bench-'||n,'unrelated',now() FROM generate_series(1,1500) n;
    INSERT INTO booking_emails(message_id,subject,from_address,ingestion_status,"createdAt","updatedAt")
    SELECT 'lookup-page-'||n,'REF-PAGE-19003','relay@platform.test','ignored',now()-n*interval '1 minute',now() FROM generate_series(1,60) n;
    INSERT INTO message_center_conversations(id,channel,account_key,provider_thread_id,contact_key,booking_ids,last_message_at)
    SELECT md5('lookup-page-'||n)::uuid,'email','primary','lookup-page-'||n,'unrelated',ARRAY[19003],now()-n*interval '1 minute' FROM generate_series(1,60) n;
    ANALYZE booking_emails; ANALYZE message_center_conversations; ANALYZE message_center_messages;`);
  const pages=await Promise.all([0,25,50].map(offset=>context.bookingConversations(19003,false,offset,'email')));
  assert.deepEqual(pages.map(p=>p.rows.length),[25,25,10]);assert.deepEqual(pages.map(p=>p.imports.length),[25,25,10]);
  assert.deepEqual(pages.map(p=>p.hasMore),[true,true,false]);
  assert.equal(new Set(pages.flatMap(p=>p.rows.map(c=>c.id))).size,60);
  assert.equal(new Set(pages.flatMap(p=>p.imports.map(m=>m.messageId))).size,60);
  const [explained]=await db.query('EXPLAIN (ANALYZE,FORMAT JSON) '+bookingEmailLookupSql,{replacements:{bookingId:19003,lastMessage:null,emailPattern:null,refPattern:'(^|[^[:alnum:]])REF-PAGE-19003([^[:alnum:]]|$)',channel:'email',emailKey:null,phoneKey:null,offset:0}});
  const plan=explained[0]['QUERY PLAN'][0],archiveScans=[];
  const visit=p=>{if(p['Relation Name']==='booking_emails')archiveScans.push(p);for(const child of p.Plans??[])visit(child);};visit(plan.Plan);
  assert.equal(archiveScans.length,1);assert.equal(archiveScans[0]['Actual Loops'],1);
  console.log('Booking email lookup: 5,060+ imports / 1,560+ conversations, one archive scan, '+plan['Execution Time']+'ms');
});

test('waived task repair changes stale dates and owners atomically and preserves completed history, evidence and points',async()=>{
  await db.query(`ALTER TABLE task_automation_items ADD COLUMN task_log_id integer,ADD COLUMN task_date date,ADD COLUMN owner_id integer,ADD COLUMN title text,ADD COLUMN meta jsonb DEFAULT '{}',ADD COLUMN shift_assignment_id integer;
    ALTER TABLE task_automation_queue ADD COLUMN revision bigint DEFAULT 1,ADD COLUMN attempts integer DEFAULT 0,ADD COLUMN error text,ADD COLUMN updated_at timestamptz DEFAULT now();
    CREATE TABLE shift_assignments(id integer PRIMARY KEY,user_id integer);INSERT INTO shift_assignments VALUES(7701,17);
    CREATE TABLE am_task_logs(id integer PRIMARY KEY,user_id integer,task_date date,status text,meta jsonb,updated_at timestamptz DEFAULT now());
    INSERT INTO am_task_logs VALUES
    (19001,17,'2026-12-18','waived','{"points":1,"evidenceItems":[{"id":"proof"}],"pushNotificationEvents":{"old":"sent"}}',now()),
    (19002,17,'2026-12-18','completed','{"points":2}',now());
    INSERT INTO task_automation_items(id,booking_id,rule_id,kind,status,task_log_id,task_date,owner_id,title,meta) VALUES
    (19001,19001,'review','booking_review','waived',19001,'2026-12-19',18,'Customer feedback','{"autoWaiver":"booking_no_show"}'),
    (19002,19001,'review-old','booking_review','waived',19002,'2026-12-19',18,'Old feedback','{}');`);
  await db.query('UPDATE task_automation_items SET shift_assignment_id=7701 WHERE id IN (19001,19002)');
  const migration=await import('../src/migrations/202612190001-waived-task-log-dates.ts');
  await migration.up({context:db.getQueryInterface()});await migration.up({context:db.getQueryInterface()});
  const repaired=(await store.rows('SELECT * FROM am_task_logs WHERE id=19001'))[0];
  assert.equal(repaired.user_id,18);assert.equal(repaired.task_date,'2026-12-19');assert.equal(repaired.status,'waived');
  assert.equal(repaired.meta.points,1);assert.deepEqual(repaired.meta.evidenceItems,[{id:'proof'}]);assert.equal(repaired.meta.automationWaiverReason,'booking_no_show');assert.equal(repaired.meta.pushNotificationEvents,undefined);
  const completed=(await store.rows('SELECT * FROM am_task_logs WHERE id=19002'))[0];assert.equal(completed.task_date,'2026-12-18');assert.equal(completed.user_id,17);assert.equal(completed.status,'completed');
  assert.equal((await store.rows("SELECT count(*)::int n FROM audit_logs WHERE action='task-automation.waived-log-repaired' AND entity_id='19001'"))[0].n,1);
  const {TASK_OWNER_SYNC_SQL}=await import('../src/services/taskAutomationService.ts');
  assert.deepEqual((await store.rows(TASK_OWNER_SYNC_SQL)).map(r=>Number(r.id)),[19001]);
  assert.equal((await store.rows("SELECT count(*)::int n FROM task_automation_queue WHERE kind='schedule' AND entity_id=0"))[0].n,1);
});
