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
  CREATE TABLE bookings(id bigint PRIMARY KEY,platform text,platform_booking_id text,guest_id integer,status text,payment_status text,experience_date date,experience_start_at timestamptz,product_id integer,product_name text,guest_first_name text,guest_last_name text,guest_email text,guest_phone text,party_size_total integer);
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
