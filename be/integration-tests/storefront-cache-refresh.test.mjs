/** Real PostgreSQL queue checks. Uses only a fresh, randomly named loopback DB. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { after, before, test } from 'node:test';
import dotenv from 'dotenv';
import pg from 'pg';
import { Sequelize, QueryTypes } from 'sequelize';
import { up, down } from '../src/migrations/202612030003-storefront-cache-refresh.ts';
import { createSqlCacheRefreshStore, CacheLeaseLostError } from '../src/services/storefrontCacheRefreshStore.ts';

const supplied = process.env.WORKSPACE_TEST_ADMIN_URL;
const envFile = process.env.STOREFRONT_CACHE_TEST_ENV_FILE || '.env.dev';
const local = !supplied && fs.existsSync(envFile) ? dotenv.parse(fs.readFileSync(envFile)) : {};
const url = supplied ? new URL(supplied) : null;
const connection = url ? { host: url.hostname.replace(/^\[|\]$/g, ''), port: Number(url.port || 5432), user: decodeURIComponent(url.username), password: decodeURIComponent(url.password) }
  : { host: local.DB_HOST, port: Number(local.DB_PORT || 5432), user: local.DB_USER, password: local.DB_PASSWORD };
const name = `ktk_cache_refresh_test_${randomBytes(8).toString('hex')}`;
let admin, db, store, created = false;
const snapshot = value => ({ revision: value.repeat(64), products: [{id:28,slug:'pub-crawl-28',digest:value.repeat(64)}] });
const row = async environment => (await db.query('SELECT * FROM storefront_cache_refresh_targets WHERE environment=:environment', {replacements:{environment},type:QueryTypes.SELECT}))[0];

before(async () => {
  assert.ok(['localhost','127.0.0.1','::1'].includes(connection.host), 'Cache integration test refuses missing/non-loopback database configuration');
  admin = new pg.Client({...connection,database:'postgres',connectionTimeoutMillis:5000});
  await admin.connect();
  assert.match(name,/^ktk_cache_refresh_test_[a-f0-9]{16}$/);
  await admin.query(`CREATE DATABASE "${name}"`); created=true;
  db = new Sequelize(name,connection.user,connection.password,{host:connection.host,port:connection.port,dialect:'postgres',logging:false,pool:{max:6}});
  await up({context:db.getQueryInterface()});
  store=createSqlCacheRefreshStore(async()=>db);
});
after(async () => {
  if (db) await db.close();
  if (created) { assert.match(name,/^ktk_cache_refresh_test_[a-f0-9]{16}$/); await admin.query(`DROP DATABASE "${name}"`); }
  if (admin) await admin.end();
});
test('one claim wins, progress survives release, semantic repeats are a no-op',async()=>{
  await store.observe('staging',snapshot('a'));
  await Promise.all(Array.from({length:6},()=>store.observe('staging',snapshot('a'))));
  assert.equal((await row('staging')).generation,'1');
  const claims=await Promise.all(Array.from({length:6},()=>store.claim('staging',5)));
  assert.equal(claims.filter(Boolean).length,1);
  const work=claims.find(Boolean);
  await store.nativeDone(work,['/staging/store2/pub-crawl-28/']);
  await store.cursor(work,1); await store.release(work);
  const resumed=await store.claim('staging',5);
  assert.equal(resumed.native_done,true); assert.equal(resumed.edge_cursor,1);
  assert.deepEqual(resumed.work_paths,['/staging/store2/pub-crawl-28/']);
  await store.complete(resumed);
  assert.equal(await store.claim('staging',5),null);
});
test('new observation during delivery stays pending after older acknowledgement',async()=>{
  await store.observe('staging',snapshot('b')); const old=await store.claim('staging',5);
  await store.nativeDone(old,[]); await store.observe('staging',snapshot('c'));
  assert.equal(await store.claim('staging',5),null);
  await store.complete(old);
  const newer=await store.claim('staging',5);
  assert.equal(newer.generation,'3'); assert.equal(newer.native_done,false); assert.equal(newer.edge_cursor,0); assert.equal(newer.work_paths,null);
  assert.equal((await row('staging')).ack_generation,'2');
  await store.complete(newer);
});
test('expired/replaced workers are fenced from every progress and acknowledgement write',async()=>{
  await store.observe('production',snapshot('a')); const old=await store.claim('production',5);
  await db.query("UPDATE storefront_cache_refresh_targets SET lease_until=NOW()-INTERVAL '1 second' WHERE environment='production'");
  await assert.rejects(store.nativeDone(old,[]),CacheLeaseLostError);
  const current=await store.claim('production',5); assert.notEqual(current.lease_token,old.lease_token);
  for (const action of [()=>store.nativeDone(old,[]),()=>store.cursor(old,2),()=>store.complete(old),()=>store.release(old),()=>store.fail(old,500,'old_worker')]) {
    await assert.rejects(action(),CacheLeaseLostError);
  }
  assert.equal((await row('production')).lease_token,current.lease_token);
  await store.complete(current);
});
test('failure backoff/cap are durable; fresh public content unlocks failed work',async()=>{
  await store.observe('production',snapshot('b')); const work=await store.claim('production',1);
  await store.nativeDone(work,['/store2/pub-crawl-28/']); await store.fail(work,503,'cloudflare_purge_failed');
  let state=await row('production'); assert.equal(state.failures,1); assert.equal(state.native_done,true); assert.ok(state.next_attempt_at>Date.now());
  assert.equal(await store.claim('production',1),null);
  await db.query("UPDATE storefront_cache_refresh_targets SET next_attempt_at=NOW() WHERE environment='production'");
  assert.equal(await store.claim('production',1),null);
  await store.observe('production',snapshot('c'));
  const fresh=await store.claim('production',1); assert.ok(fresh); assert.equal(fresh.native_done,false);
  await store.complete(fresh);
});
test('migration rollback drops only its own queue',async()=>{
  await db.query('CREATE TABLE unrelated_business_data (id integer PRIMARY KEY)');
  await db.query('INSERT INTO unrelated_business_data VALUES (42)');
  await assert.rejects(down({context:db.getQueryInterface()}),/populated delivery queue/);
  assert.equal((await row('production')).generation,'3');
  // Only this disposable test database is cleared to test the empty rollback.
  await db.query('TRUNCATE storefront_cache_refresh_targets');
  await down({context:db.getQueryInterface()});
  assert.deepEqual(await db.query('SELECT * FROM unrelated_business_data',{type:QueryTypes.SELECT}),[{id:42}]);
  assert.equal((await db.query("SELECT to_regclass('storefront_cache_refresh_targets') AS queue",{type:QueryTypes.SELECT}))[0].queue,null);
});
