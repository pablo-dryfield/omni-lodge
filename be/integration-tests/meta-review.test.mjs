/** Real PostgreSQL with synthetic accounts only. External calls must be injected. */
import assert from 'node:assert/strict';
import {randomBytes,createHmac,createHash} from 'node:crypto';
import fs from 'node:fs';
import {before,after,test} from 'node:test';
import dotenv from 'dotenv';
import pg from 'pg';
import bcrypt from 'bcryptjs';
const supplied=process.env.WORKSPACE_TEST_ADMIN_URL;
const envFile=process.env.WORKSPACE_TEST_ENV_FILE??'.env.dev';
const local=!supplied&&fs.existsSync(envFile)?dotenv.parse(fs.readFileSync(envFile)):{};
const url=supplied?new URL(supplied):null;
const connection=url?{host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||5432),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password)}:{host:local.DB_HOST,port:Number(local.DB_PORT||5432),user:local.DB_USER,password:local.DB_PASSWORD};
const name=`omni_review_test_${randomBytes(8).toString('hex')}`;
const scopeA=createHash('sha256').update('synthetic-session-a').digest('hex'),scopeB=createHash('sha256').update('synthetic-session-b').digest('hex');
const token='synthetic-review-page-token-1234567890',secret='a'.repeat(32);
let admin,db,created=false,config,ConfigValue,encrypt,models,operations,webhooks,review,binding,migration,User,UserType,accounts,reviewerId;
async function setConfig(values){
  for(const [key,value] of Object.entries(values)){
    const cipher=(key.endsWith('_TOKEN')||key.endsWith('_SECRET'))&&value?encrypt(String(value)):null;
    await ConfigValue.upsert({key,value:cipher?null:value===null?null:typeof value==='string'?value:JSON.stringify(value),encryptedValue:cipher?.encryptedValue??null,encryptionIv:cipher?.iv??null,encryptionTag:cipher?.tag??null,updatedBy:1});
  }await config.refreshConfigCacheKeys(Object.keys(values));
}
const ok=data=>async()=>new Response(JSON.stringify(data),{status:200});
async function run(actionId,output,scope=scopeA){const p=await review.prepareReviewAction({actionId},reviewerId,scope);return review.executeReviewAction(p.id,p.digest,reviewerId,scope,{fetchImpl:ok(output)});}
const envelope=(message,sender='444',timestamp=Date.now(),asset='789')=>({object:'page',entry:[{id:asset,messaging:[{sender:{id:sender},recipient:{id:asset},timestamp,message:{mid:randomBytes(8).toString('hex'),text:message}}]}]});
const receive=async(payload,signingSecret=secret)=>{const body=Buffer.from(JSON.stringify(payload)),signature=`sha256=${createHmac('sha256',signingSecret).update(body).digest('hex')}`;return webhooks.receiveMetaWebhook(body,signature);};
before(async()=>{
  assert.ok(['localhost','127.0.0.1','::1'].includes(connection.host),'Review tests require loopback PostgreSQL');
  admin=new pg.Client({...connection,database:'postgres',connectionTimeoutMillis:10000});await admin.connect();assert.match(name,/^omni_review_test_[a-f0-9]{16}$/);await admin.query(`CREATE DATABASE "${name}"`);created=true;
  Object.assign(process.env,{DB_HOST:connection.host,DB_PORT:String(connection.port),DB_USER:connection.user,DB_PASSWORD:connection.password,DB_NAME:name,CONFIG_ENCRYPTION_KEY:'synthetic-review-test-encryption-only',OMNILODGE_WORKSPACE_WORKER:'true',DISABLE_OUTBOUND_MESSAGES:'true',DISABLE_OUTBOUND_EMAIL:'true',DISABLE_BACKGROUND_JOBS:'true'});
  db=(await import('../src/config/database.ts')).default;await db.authenticate();
  User=(await import('../src/models/User.ts')).default;UserType=(await import('../src/models/UserType.ts')).default;
  await UserType.sync();await User.sync();if(!User.associations.role)User.belongsTo(UserType,{as:'role',foreignKey:'userTypeId'});
  const owner=await UserType.create({slug:'owner',name:'Synthetic Owner'});await UserType.create({slug:'assistant-manager',name:'Synthetic Manager'});
  await User.create({username:'synthetic-owner',firstName:'Synthetic',lastName:'Owner',email:'owner@review.invalid',password:'not-a-login-hash',userTypeId:owner.id});
  await db.query(`CREATE TABLE pages(id serial PRIMARY KEY,slug text UNIQUE,name text,description text,"sortOrder" integer,status boolean,"createdAt" timestamptz,"updatedAt" timestamptz); INSERT INTO pages(slug) VALUES('social-media');
    CREATE TABLE modules(id serial PRIMARY KEY,"pageId" integer,slug text UNIQUE,name text,description text,"componentRef" text,"sortOrder" integer,status boolean,"createdAt" timestamptz,"updatedAt" timestamptz);
    CREATE TABLE actions(id serial PRIMARY KEY,key text UNIQUE); INSERT INTO actions(key) VALUES('view'),('create'),('update'),('delete');
    CREATE TABLE "moduleActions"("moduleId" integer,"actionId" integer,enabled boolean,"createdAt" timestamptz,"updatedAt" timestamptz,UNIQUE("moduleId","actionId"));
    CREATE TABLE "roleModulePermissions"("userTypeId" integer,"moduleId" integer,"actionId" integer,allowed boolean,status boolean,"createdAt" timestamptz,"updatedAt" timestamptz,UNIQUE("userTypeId","moduleId","actionId"));
    CREATE TABLE "rolePagePermissions"("userTypeId" integer,"pageId" integer,"canView" boolean,status boolean,"createdAt" timestamptz,"updatedAt" timestamptz,UNIQUE("userTypeId","pageId"));
    CREATE TABLE products(id integer PRIMARY KEY,name text);`);
  for(const model of ['AuditLog','ConfigKey','ConfigValue','ConfigHistory'])await (await import(`../src/models/${model}.ts`)).default.sync();
  ConfigValue=(await import('../src/models/ConfigValue.ts')).default;config=await import('../src/services/configService.ts');await config.syncConfigDefinitions();encrypt=(await import('../src/services/configEncryptionService.ts')).encryptSecret;
  await (await import('../src/migrations/202612270001-social-gallery.ts')).up({context:db.getQueryInterface()});await (await import('../src/migrations/202612270002-meta-api-controls.ts')).up({context:db.getQueryInterface()});
  migration=await import('../src/migrations/202612280001-meta-review-workspace.ts');await migration.up({context:db.getQueryInterface()});
  models=await import('../src/models/MetaApi.ts');operations=await import('../src/services/metaApiControlService.ts');webhooks=await import('../src/services/metaApiWebhookService.ts');review=await import('../src/services/metaReviewService.ts');binding=await import('../src/services/metaReviewBindingService.ts');accounts=await import('../src/services/metaReviewAccountService.ts');
  await setConfig({META_API_APP_ID:'456',META_API_APP_SECRET:secret,META_API_PAGE_ID:'789',META_API_INSTAGRAM_ACCOUNT_ID:'123',META_API_PAGE_ACCESS_TOKEN:token,META_API_USER_ACCESS_TOKEN:'synthetic-review-user-token-1234567890',META_API_WRITES_ENABLED:true,META_API_ALLOWED_ASSETS:['act_987','654'],META_REVIEW_ENABLED:true,META_REVIEW_EXPIRES_AT:'2028-01-01T00:00:00Z',META_REVIEW_AD_ACCOUNT_ID:'987',META_REVIEW_CATALOG_ID:'654'});
  globalThis.fetch=async()=>{throw new Error('Uninjected external request prohibited in synthetic review tests');};
});
after(async()=>{if(db)await db.close();if(created){assert.match(name,/^omni_review_test_[a-f0-9]{16}$/);await admin.query(`DROP DATABASE "${name}"`);}if(admin)await admin.end();});
test('migration is reversible while empty and preserves explicit permission revocations',async()=>{
  await migration.down({context:db.getQueryInterface()});await migration.up({context:db.getQueryInterface()});
  await db.query(`UPDATE "roleModulePermissions" SET allowed=false WHERE "userTypeId"=(SELECT id FROM "userTypes" WHERE slug='meta-reviewer') AND "actionId"=(SELECT id FROM actions WHERE key='delete')`);
  await migration.up({context:db.getQueryInterface()});
  const [rows]=await db.query(`SELECT allowed FROM "roleModulePermissions" WHERE "userTypeId"=(SELECT id FROM "userTypes" WHERE slug='meta-reviewer') AND "actionId"=(SELECT id FROM actions WHERE key='delete')`);assert.equal(rows[0].allowed,false);
  const [foreign]=await db.query(`SELECT p.* FROM "rolePagePermissions" p JOIN "userTypes" u ON u.id=p."userTypeId" WHERE u.slug='assistant-manager'`);assert.equal(foreign.length,0);
});
test('owner provisions a restricted approved account without staff or onboarding side effects',async()=>{
  const password=randomBytes(24).toString('base64url');
  const account=await accounts.createMetaReviewerAccount({username:'meta-review-synthetic',password},1);reviewerId=account.id;
  const user=await User.findByPk(reviewerId);assert.equal(await bcrypt.compare(password,user.password),true);assert.equal(user.approved,true);assert.equal(user.email,'meta-review-synthetic@review.invalid');assert.equal((await UserType.findByPk(user.userTypeId)).slug,'meta-reviewer');assert.ok(!JSON.stringify(account).includes(password));
  await assert.rejects(accounts.createMetaReviewerAccount({username:'meta-review-second',password,userTypeId:1},1),/only/);
  await assert.rejects(accounts.createMetaReviewerAccount({username:'meta-review-synthetic',password},1),/already exists/);
  await assert.rejects(migration.down({context:db.getQueryInterface()}),/destructive rollback/);
});
test('only signed allowed-asset direct messages consume a current one-time challenge',async()=>{
  const code=await binding.createReviewChallenge('messenger',reviewerId,scopeA);
  await assert.rejects(receive(envelope(code.message),'wrong-secret'),/signature/);
  await receive(envelope(code.message,'444',Date.now(),'999'));await binding.reconcileReviewChallengesForActor(reviewerId,scopeA);assert.equal((await binding.readActorReviewConfig(reviewerId,scopeA)).facebookTester,'');
  await receive(envelope(code.message));await binding.reconcileReviewChallengesForActor(reviewerId,scopeA);
  const bound=await binding.readActorReviewConfig(reviewerId,scopeA);assert.equal(bound.facebookTester,'444');assert.equal(bound.facebookProofId,code.id);
  assert.equal((await binding.readActorReviewConfig(reviewerId,scopeB)).facebookTester,'');
  await receive(envelope(code.message,'555'));await binding.reconcileReviewChallengesForActor(reviewerId,scopeA);assert.equal((await binding.readActorReviewConfig(reviewerId,scopeA)).facebookTester,'444');
  const cipher=(await models.MetaApiState.findByPk(`review-bindings:${reviewerId}:${scopeA}`)).data;assert.ok(!JSON.stringify(cipher).includes('444'));
});
test('replaced, expired and inactive-user challenges cannot bind',async()=>{
  const old=await binding.createReviewChallenge('messenger',reviewerId,scopeB),latest=await binding.createReviewChallenge('messenger',reviewerId,scopeB);
  await receive(envelope(old.message,'555'));await binding.reconcileReviewChallengesForActor(reviewerId,scopeB);assert.equal((await binding.readActorReviewConfig(reviewerId,scopeB)).facebookTester,'');
  const row=await models.MetaApiState.findByPk(latest.id);await row.update({data:{...row.data,expiresAt:new Date(Date.now()-1000).toISOString()}});await receive(envelope(latest.message,'555'));await binding.reconcileReviewChallengesForActor(reviewerId,scopeB);assert.equal((await binding.readActorReviewConfig(reviewerId,scopeB)).facebookTester,'');
  const disabled=await binding.createReviewChallenge('messenger',reviewerId,scopeB);await User.update({status:false},{where:{id:reviewerId}});await receive(envelope(disabled.message,'555'));await binding.reconcileReviewChallengesForActor(reviewerId,scopeB);assert.equal((await binding.readActorReviewConfig(reviewerId,scopeB)).facebookTester,'');await User.update({status:true},{where:{id:reviewerId}});
});
test('simultaneous reconciliation consumes one proof once without exhausting a two-connection pool',async()=>{
  const AuditLog=(await import('../src/models/AuditLog.ts')).default;
  const prior=await AuditLog.count({where:{action:'meta-review.tester-linked',actorId:reviewerId}});
  const scoped=createHash('sha256').update('synthetic-concurrent-session').digest('hex'),code=await binding.createReviewChallenge('messenger',reviewerId,scoped);
  await receive(envelope(code.message,'777'));
  await Promise.all([binding.reconcileReviewChallengesForActor(reviewerId,scoped),binding.reconcileReviewChallengesForActor(reviewerId,scoped)]);
  assert.equal((await binding.readActorReviewConfig(reviewerId,scoped)).facebookTester,'777');
  assert.equal(await AuditLog.count({where:{action:'meta-review.tester-linked',actorId:reviewerId}}),prior+1);
});
test('provider over-return is filtered; a shared account in another login cannot read private results',async()=>{
  const data={data:[{id:'333',participants:{data:[{id:'789'},{id:'444'}]}},{id:'334',participants:{data:[{id:'789'},{id:'555'}]}}],paging:{next:'private-provider-page'}};
  const result=await run('messenger-conversations',data);assert.deepEqual(result.result.data.data.map(r=>r.id),['333']);assert.equal(result.result.data.paging,undefined);
  const read=await review.prepareReviewAction({actionId:'messenger-messages',resourceId:'333'},reviewerId,scopeA);
  const message=(id,person,time)=>({id,message:`synthetic-${id}`,created_time:time,from:{id:person},to:{data:[{id:'789'}]}});
  const output=await review.executeReviewAction(read.id,read.digest,reviewerId,scopeA,{fetchImpl:ok({data:[message('current','444',new Date().toISOString()),message('earlier','444','2025-01-01T00:00:00Z'),message('foreign','555',new Date().toISOString())]})});
  assert.deepEqual(output.result.data.data.map(r=>r.id),['current']);
  const otherSession=await review.getReviewOperation(read.id,reviewerId,scopeB);assert.ok(!JSON.stringify(otherSession).includes('synthetic-current'));
  await assert.rejects(review.getReviewOperation(read.id,1,scopeA),/not found/);
  await assert.rejects(review.prepareReviewAction({actionId:'messenger-messages',resourceId:'333'},reviewerId,scopeB),/not configured/);
});
test('relink/config changes invalidate previews before any external write',async()=>{
  const p=await review.prepareReviewAction({actionId:'messenger-reply'},reviewerId,scopeA);let count=0;
  const code=await binding.createReviewChallenge('messenger',reviewerId,scopeA);await receive(envelope(code.message,'666'));await binding.reconcileReviewChallengesForActor(reviewerId,scopeA);
  await assert.rejects(review.executeReviewAction(p.id,p.digest,reviewerId,scopeA,{fetchImpl:async()=>{count++;return ok({id:'m1'})();}}),/configuration changed/);assert.equal(count,0);
  await setConfig({META_API_APP_ID:'457'});assert.equal((await binding.readActorReviewConfig(reviewerId,scopeA)).facebookTester,'');await setConfig({META_API_APP_ID:'456'});
});
test('writes stay technical, paused and exactly-once; cleanup is permitted after quota exhaustion',async()=>{
  await setConfig({META_REVIEW_DAILY_WRITE_LIMIT:1});
  const p=await review.prepareReviewAction({actionId:'ad-create'},reviewerId,scopeA);assert.equal(p.request.body.status,'PAUSED');
  await assert.rejects(review.executeReviewAction(p.id,'wrong',reviewerId,scopeA,{fetchImpl:ok({id:'222'})}),/saved reviewer request/);
  let count=0;const outcomes=await Promise.allSettled([1,2].map(()=>review.executeReviewAction(p.id,p.digest,reviewerId,scopeA,{fetchImpl:async()=>{count++;return ok({id:'222'})();}})));assert.equal(outcomes.filter(r=>r.status==='fulfilled').length,1);assert.equal(count,1);
  const another=await review.prepareReviewAction({actionId:'page-create'},reviewerId,scopeA);await assert.rejects(review.executeReviewAction(another.id,another.digest,reviewerId,scopeA,{fetchImpl:ok({id:'789_1000'})}),/daily technical/);
  const cleanup=await review.prepareReviewAction({actionId:'ad-delete',resourceId:'222'},reviewerId,scopeA);assert.equal((await review.executeReviewAction(cleanup.id,cleanup.digest,reviewerId,scopeA,{fetchImpl:ok({success:true})})).status,'completed');
  await assert.rejects(review.prepareReviewAction({actionId:'page-delete',resourceId:'production-post'},reviewerId,scopeA),/Existing production/);
  await setConfig({META_REVIEW_DAILY_WRITE_LIMIT:25});
});
test('catalog groups use an actual returned retailer SKU without editing its product',async()=>{
  await run('catalog-products',{data:[{id:'999',retailer_id:'34',name:'Synthetic public catalog item'}]});
  await assert.rejects(review.prepareReviewAction({actionId:'catalog-create',resourceId:'999'},reviewerId,scopeA),/Choose a resource/);
  const p=await review.prepareReviewAction({actionId:'catalog-create',resourceId:'34'},reviewerId,scopeA);assert.deepEqual(p.request.body.filter,{retailer_id:{is_any:['34']}});assert.equal(p.request.path,'654/product_sets');
  assert.equal((await review.executeReviewAction(p.id,p.digest,reviewerId,scopeA,{fetchImpl:ok({id:'778'})})).status,'completed');
  const cleanup=await review.prepareReviewAction({actionId:'catalog-delete',resourceId:'778'},reviewerId,scopeA);assert.equal((await review.executeReviewAction(cleanup.id,cleanup.digest,reviewerId,scopeA,{fetchImpl:ok({success:true})})).status,'completed');
});
test('unknown provider write outcomes remain uncertain and never retry automatically',async()=>{
  const p=await review.prepareReviewAction({actionId:'page-create'},reviewerId,scopeA);let count=0;
  const result=await review.executeReviewAction(p.id,p.digest,reviewerId,scopeA,{fetchImpl:async()=>{count++;throw new Error('Synthetic timeout');}});assert.equal(result.status,'uncertain');
  await assert.rejects(review.executeReviewAction(p.id,p.digest,reviewerId,scopeA,{fetchImpl:ok({id:'should-never-send'})}),/already submitted/);assert.equal(count,1);
  await setConfig({META_REVIEW_ENABLED:false});await assert.rejects(review.getReviewStatus(reviewerId,scopeA),/disabled or expired/);await assert.rejects(binding.createReviewChallenge('messenger',reviewerId,scopeA),/disabled or expired/);
});
