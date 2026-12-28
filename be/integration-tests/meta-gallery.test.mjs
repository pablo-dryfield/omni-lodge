/** Real PostgreSQL, synthetic accounts and injected providers. Never contacts Meta or sends customer messages. */
import assert from 'node:assert/strict';
import {randomBytes,createHmac,createHash} from 'node:crypto';
import fs from 'node:fs';
import {before,after,test} from 'node:test';
import dotenv from 'dotenv';
import pg from 'pg';
import express from 'express';
import cookieParser from 'cookie-parser';
import httpRequest from 'supertest';
const supplied=process.env.WORKSPACE_TEST_ADMIN_URL;
const envFile=process.env.WORKSPACE_TEST_ENV_FILE??'.env.dev';
const local=!supplied&&fs.existsSync(envFile)?dotenv.parse(fs.readFileSync(envFile)):{};
const url=supplied?new URL(supplied):null;
const connection=url?{host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||5432),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password)}:{host:local.DB_HOST,port:Number(local.DB_PORT||5432),user:local.DB_USER,password:local.DB_PASSWORD};
const name=`omni_meta_test_${randomBytes(8).toString('hex')}`;
let admin,db,created=false,config,ConfigValue,encrypt,gallery,worker,models,operations,connections,webhooks,metaModels,migrationGallery,migrationMeta;
const token='synthetic-private-page-token-1234567890';
const galleryConfig={enabled:true,accountId:'123',appId:'456',appSecret:'a'.repeat(32),token,version:'v25.0',intervalMinutes:60,pageSize:5,pagesPerTick:1,timeoutMs:1000,maxStaleHours:24,publicCacheSeconds:60,embedsEnabled:false,embedCacheMinutes:60,publicOrigins:[]};
const media=(id,caption='Synthetic caption')=>({id,accountId:'123',kind:'photo',caption,permalink:`https://www.instagram.com/p/Post${id}/`,publishedAt:new Date(`2026-12-${id==='101'?'26':'25'}T18:00:00Z`),mediaUrl:`https://scontent.cdninstagram.com/${id}.jpg`,thumbnailUrl:null,metaAltText:null,children:[]});
const provider=(items,after=null)=>({tokenHealth:async()=>({isValid:true,expiresAt:0,dataAccessExpiresAt:0,scopes:['instagram_basic','pages_read_engagement']}),profile:async()=>({id:'123',username:'synthetic',mediaCount:2,followersCount:10,followsCount:5}),mediaPage:async()=>({media:items,after})});
async function setConfig(values){
  for(const [key,value] of Object.entries(values)){
    const secret=key.endsWith('_TOKEN')||key.endsWith('_SECRET');const cipher=secret&&value?encrypt(String(value)):null;
    await ConfigValue.upsert({key,value:cipher?null:value===null?null:typeof value==='string'?value:JSON.stringify(value),encryptedValue:cipher?.encryptedValue??null,encryptionIv:cipher?.iv??null,encryptionTag:cipher?.tag??null,updatedBy:1});
  }await config.refreshConfigCacheKeys(Object.keys(values));
}
before(async()=>{
  assert.ok(['localhost','127.0.0.1','::1'].includes(connection.host),'Meta integration tests require loopback PostgreSQL');
  admin=new pg.Client({...connection,database:'postgres',connectionTimeoutMillis:10000});await admin.connect();assert.match(name,/^omni_meta_test_[a-f0-9]{16}$/);await admin.query(`CREATE DATABASE "${name}"`);created=true;
  Object.assign(process.env,{DB_HOST:connection.host,DB_PORT:String(connection.port),DB_USER:connection.user,DB_PASSWORD:connection.password,DB_NAME:name,CONFIG_ENCRYPTION_KEY:'synthetic-meta-integration-encryption-only',
    OMNILODGE_WORKSPACE_WORKER:'true',DISABLE_OUTBOUND_MESSAGES:'true',DISABLE_OUTBOUND_EMAIL:'true',DISABLE_BACKGROUND_JOBS:'true'});
  db=(await import('../src/config/database.ts')).default;await db.authenticate();
  await db.query(`CREATE TABLE users(id integer PRIMARY KEY,"firstName" text,"lastName" text,username text);
    INSERT INTO users VALUES(1,'Synthetic','Administrator','synthetic');
    CREATE TABLE pages(id serial PRIMARY KEY,slug text UNIQUE); INSERT INTO pages(slug) VALUES('social-media');
    CREATE TABLE modules(id serial PRIMARY KEY,"pageId" integer,slug text UNIQUE,name text,description text,"componentRef" text,"sortOrder" integer,status boolean,"createdAt" timestamptz,"updatedAt" timestamptz);
    CREATE TABLE actions(id serial PRIMARY KEY,key text UNIQUE); INSERT INTO actions(key) VALUES('view'),('create'),('update'),('delete');
    CREATE TABLE "userTypes"(id serial PRIMARY KEY,slug text UNIQUE); INSERT INTO "userTypes"(slug) VALUES('admin'),('owner'),('manager'),('assistant-manager'),('affiliate');
    CREATE TABLE "moduleActions"("moduleId" integer,"actionId" integer,enabled boolean,"createdAt" timestamptz,"updatedAt" timestamptz,UNIQUE("moduleId","actionId"));
    CREATE TABLE "roleModulePermissions"("userTypeId" integer,"moduleId" integer,"actionId" integer,allowed boolean,status boolean,"createdAt" timestamptz,"updatedAt" timestamptz,UNIQUE("userTypeId","moduleId","actionId"));
    CREATE TABLE products(id integer PRIMARY KEY,name text); INSERT INTO products VALUES(1,'Synthetic Pub Crawl');`);
  for(const model of ['AuditLog','ConfigKey','ConfigValue','ConfigHistory'])await (await import(`../src/models/${model}.ts`)).default.sync();
  ConfigValue=(await import('../src/models/ConfigValue.ts')).default;config=await import('../src/services/configService.ts');await config.syncConfigDefinitions();encrypt=(await import('../src/services/configEncryptionService.ts')).encryptSecret;
  migrationGallery=await import('../src/migrations/202612270001-social-gallery.ts');migrationMeta=await import('../src/migrations/202612270002-meta-api-controls.ts');
  await migrationGallery.up({context:db.getQueryInterface()});await migrationMeta.up({context:db.getQueryInterface()});
  gallery=await import('../src/services/socialGalleryService.ts');worker=await import('../src/services/socialGallerySyncService.ts');models=await import('../src/models/SocialGallery.ts');
  operations=await import('../src/services/metaApiControlService.ts');connections=await import('../src/services/metaApiConnectionService.ts');webhooks=await import('../src/services/metaApiWebhookService.ts');metaModels=await import('../src/models/MetaApi.ts');
  globalThis.fetch=async()=>{throw new Error('Uninjected external request prohibited in synthetic integration tests');};
});
after(async()=>{if(db)await db.close();if(created){assert.match(name,/^omni_meta_test_[a-f0-9]{16}$/);await admin.query(`DROP DATABASE "${name}"`);}if(admin)await admin.end();});

test('both empty migrations reverse safely; permissions are narrow and restored idempotently',async()=>{
  await migrationMeta.down({context:db.getQueryInterface()});await migrationGallery.down({context:db.getQueryInterface()});
  await migrationGallery.up({context:db.getQueryInterface()});await migrationMeta.up({context:db.getQueryInterface()});
  const [rows]=await db.query(`SELECT u.slug,m.slug AS module FROM "roleModulePermissions" p JOIN "userTypes" u ON u.id=p."userTypeId" JOIN modules m ON m.id=p."moduleId" WHERE p.allowed`);
  assert.ok(rows.some(r=>r.slug==='assistant-manager'&&r.module==='social-gallery'));assert.ok(!rows.some(r=>r.slug==='manager'&&r.module==='meta-api-control'));assert.ok(!rows.some(r=>r.slug==='affiliate'));
  await setConfig({META_API_APP_ID:'456',META_API_APP_SECRET:galleryConfig.appSecret,META_API_PAGE_ID:'789',META_API_INSTAGRAM_ACCOUNT_ID:'123',META_API_PAGE_ACCESS_TOKEN:token,META_API_USER_ACCESS_TOKEN:'synthetic-private-user-token-1234567890',META_API_WRITES_ENABLED:true,SOCIAL_GALLERY_ENABLED:true,META_API_ALLOWED_ASSETS:'[]'});
});
test('a bounded sync resumes from its durable cursor and never removes posts on incomplete or failed scans',async()=>{
  const first=await worker.runGallerySync({force:true,config:galleryConfig,client:provider([media('101')],'cursor-2')});assert.equal(first.status,'continuing');
  const s=await models.SocialGallerySource.findByPk('123');assert.equal(s.state.cursor,'cursor-2');
  const failing={...provider([]),mediaPage:async()=>{throw new (await import('../src/services/socialGalleryMetaClient.ts')).GalleryProviderError('temporary');}};
  assert.equal((await worker.runGallerySync({force:true,config:galleryConfig,client:failing})).status,'temporary');assert.equal(await models.SocialGalleryMedia.count({where:{available:true}}),1);
  let observedCursor;const second={...provider([media('102')]),mediaPage:async cursor=>{observedCursor=cursor;return {media:[media('102')],after:null};}};
  const result=await worker.runGallerySync({force:true,config:galleryConfig,client:second});assert.equal(observedCursor,'cursor-2');assert.equal(result.status,'complete');assert.equal(await models.SocialGalleryMedia.count({where:{available:true}}),2);
});
test('asset scope can be configured after a deliberate clear while preserving comparison checks',async()=>{
  await setConfig({META_API_ALLOWED_ASSETS:null});
  const result=await connections.setMetaAssetScope(['act_987'],1);assert.ok(result.allowedAssets.includes('act_987'));assert.ok(result.allowedAssets.includes('123'));
  await setConfig({META_API_ALLOWED_ASSETS:'[]'});
});
test('invalid provider cursors restart the scan without removing cached posts or claiming a new success',async()=>{
  const prior=(await models.SocialGallerySource.findByPk('123')).state.lastSuccessAt;
  await worker.runGallerySync({force:true,config:galleryConfig,client:provider([media('101')],'expired-cursor')});
  const invalid={...provider([]),mediaPage:async()=>{throw new (await import('../src/services/socialGalleryMetaClient.ts')).GalleryProviderError('invalid_response');}};
  assert.equal((await worker.runGallerySync({force:true,config:galleryConfig,client:invalid})).status,'invalid_response');
  const source=await models.SocialGallerySource.findByPk('123');assert.equal(source.state.runId,null);assert.equal(source.state.cursor,null);assert.equal(source.state.lastSuccessAt,prior);assert.equal(await models.SocialGalleryMedia.count({where:{available:true}}),2);
  let observed='not-called';const fresh={...provider([]),mediaPage:async cursor=>{observed=cursor;return {media:[media('101'),media('102')],after:null};}};
  assert.equal((await worker.runGallerySync({force:true,config:galleryConfig,client:fresh})).status,'complete');assert.equal(observed,null);
});
test('only one worker can claim an account and a complete refresh preserves moderation and overrides',async()=>{
  let release,entered;const started=new Promise(resolve=>entered=resolve);const blocked=new Promise(resolve=>release=resolve);
  const client={...provider([media('101','Updated source caption'),media('102')]),mediaPage:async()=>{entered();await blocked;return {media:[media('101','Updated source caption'),media('102')],after:null};}};
  await models.SocialGalleryMedia.update({hidden:true,tags:['test'],productIds:[1],curationVersion:3},{where:{id:'101'}});
  const running=worker.runGallerySync({force:true,config:galleryConfig,client});await started;
  assert.equal((await worker.runGallerySync({force:true,config:galleryConfig,client})).status,'busy');release();await running;
  const row=await models.SocialGalleryMedia.findByPk('101');assert.equal(row.hidden,true);assert.equal(row.curationVersion,3);assert.deepEqual(row.tags,['test']);assert.equal(row.caption,'Updated source caption');
});
let feed;
test('curated feeds, bulk actions, filters, stable pagination and public DTOs use the real schema',async()=>{
  feed=await gallery.saveGalleryFeed(null,{name:'Synthetic Gallery',slug:'test-gallery',settings:{pageSize:1},enabled:false},1);
  feed=await gallery.changeGallerySelection(feed.slug,{ids:['101','102'],action:'unpin',expectedUpdatedAt:feed.updatedAt},1);assert.equal(await models.SocialGalleryFeedItem.count({where:{feedId:feed.id}}),0);
  feed=await gallery.changeGallerySelection(feed.slug,{ids:['101','102'],action:'include',expectedUpdatedAt:feed.updatedAt},1);
  await gallery.changeGalleryMedia({items:[{id:'101',curationVersion:3}],changes:{hidden:false}},1);feed=(await gallery.listGalleryFeeds())[0];
  feed=await gallery.editGalleryItem(feed.slug,'101',{state:'include',pinned:true,position:0,captionOverride:'Curated caption',altText:'Accessible alternative',expectedUpdatedAt:feed.updatedAt},1);
  feed=await gallery.saveGalleryFeed(feed.slug,{name:feed.name,slug:feed.slug,settings:feed.settings,enabled:true,expectedUpdatedAt:feed.updatedAt},1);
  const page1=await gallery.readGalleryFeed(feed.slug);assert.equal(page1.items.length,1);assert.equal(page1.items[0].caption,'Curated caption');assert.equal(page1.items[0].altText,'Accessible alternative');assert.ok(page1.nextCursor);
  const page2=await gallery.readGalleryFeed(feed.slug,{cursor:page1.nextCursor});assert.notEqual(page1.items[0].id,page2.items[0].id);assert.equal(page2.nextCursor,null);
  const text=JSON.stringify(page1);assert.ok(!text.includes(token));for(const key of ['accountId','curationVersion','hidden','embedHtml'])assert.ok(!text.includes(`"${key}"`));
  assert.equal((await gallery.listGalleryMedia({search:'Updated',productId:1})).total,1);
  assert.equal((await gallery.listGalleryMedia({search:"%';DROP TABLE products;--"})).total,0);
  await assert.rejects(gallery.changeGallerySelection(feed.slug,{ids:['101'],action:'exclude',expectedUpdatedAt:'stale'},1),/changed/);
  await gallery.changeGalleryMedia({items:[{id:'101',curationVersion:4}],changes:{tags:['changed']}},1);
  await assert.rejects(gallery.readGalleryFeed(feed.slug,{cursor:page1.nextCursor}),/changed/);
  await assert.rejects(gallery.changeGalleryMedia({items:[{id:'101',curationVersion:4},{id:'102',curationVersion:0}],changes:{hidden:true}},1),/changed/);
  assert.equal((await models.SocialGalleryMedia.findByPk('102')).hidden,false);
  const latest=(await gallery.listGalleryFeeds())[0];
  await assert.rejects(gallery.editGalleryItem(latest.slug,'101',{state:'include',pinned:true,position:0,captionOverride:'Must roll back',altText:'Accessible alternative',expectedUpdatedAt:latest.updatedAt,curationVersion:5,globalChanges:{productIds:[99999]}},1),/activities no longer exist/);
  assert.equal((await models.SocialGalleryFeedItem.findOne({where:{feedId:latest.id,mediaId:'101'}})).captionOverride,'Curated caption');
  assert.equal((await models.SocialGalleryMedia.findByPk('101')).curationVersion,5);
});
test('only a completed scan marks missing posts unavailable and revoked credentials stop public delivery',async()=>{
  await worker.runGallerySync({force:true,config:galleryConfig,client:provider([media('102')])});const absent=await models.SocialGalleryMedia.findByPk('101');assert.equal(absent.available,false);assert.equal(absent.mediaUrl,null);
  const source=await models.SocialGallerySource.findByPk('123');await source.update({state:{...source.state,error:{code:'authentication',at:new Date().toISOString()}}});
  await assert.rejects(gallery.readGalleryFeed(feed.slug),/temporarily unavailable/);
  await worker.runGallerySync({force:true,config:galleryConfig,client:provider([media('101'),media('102')])});
});
const request=(changes={})=>({feature:'pages',credential:'page',method:'POST',path:'789/feed',assetId:'789',query:{},body:{message:'Synthetic preview only'},reason:'Synthetic controlled test',...changes});
const ok=async()=>new Response(JSON.stringify({id:'789_1000'}),{status:200});
test('executions are actor-bound, encrypted, preview-bound and at most once per operation',async()=>{
  const prepared=await operations.prepareMetaOperation(request(),1);const row=await metaModels.MetaApiOperation.findByPk(prepared.id);assert.ok(!JSON.stringify(row.requestCipher).includes('Synthetic preview only'));
  await assert.rejects(operations.executeMetaOperation(prepared.id,prepared.digest,2,{fetchImpl:ok}),/not found/);await assert.rejects(operations.executeMetaOperation(prepared.id,'wrong',1,{fetchImpl:ok}),/confirmation/);
  let count=0;const fetchImpl=async()=>{count++;return ok();};const result=await operations.executeMetaOperation(prepared.id,prepared.digest,1,{fetchImpl});assert.equal(result.status,'completed');
  await assert.rejects(operations.executeMetaOperation(prepared.id,prepared.digest,1,{fetchImpl}),/already been submitted/);assert.equal(count,1);
});
test('two older previews cannot both submit the same external effect',async()=>{
  const input=request({body:{message:'Two previews'}});const a=await operations.prepareMetaOperation(input,1),b=await operations.prepareMetaOperation(input,1);let calls=0;
  const fetchImpl=async()=>{calls++;return ok();};const results=await Promise.allSettled([operations.executeMetaOperation(a.id,a.digest,1,{fetchImpl}),operations.executeMetaOperation(b.id,b.digest,1,{fetchImpl})]);
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(calls,1);
});
test('timeouts remain uncertain and block duplicate effects until a documented outcome review',async()=>{
  const input=request({body:{message:'Uncertain write'}}),preview=await operations.prepareMetaOperation(input,1);let calls=0;
  const result=await operations.executeMetaOperation(preview.id,preview.digest,1,{fetchImpl:async()=>{calls++;throw new Error('Synthetic timeout');}});assert.equal(result.status,'uncertain');assert.equal(calls,1);
  await assert.rejects(operations.prepareMetaOperation({...input,reason:'Changed reason'},1),/uncertain/);
  await operations.reviewUncertainMetaOperation(preview.id,'Verified absent in the provider activity log',1);assert.ok((await operations.prepareMetaOperation(input,1)).id);
});
test('resource provenance and credential rotation are rechecked before execution',async()=>{
  await assert.rejects(operations.prepareMetaOperation(request({path:'999999/comments'}),1),/Discover/);
  const read=await operations.prepareMetaOperation(request({method:'GET',path:'789_1000',body:{},reason:''}),1);await setConfig({META_API_PAGE_ACCESS_TOKEN:'synthetic-replaced-page-token-1234567890'});
  await assert.rejects(operations.executeMetaOperation(read.id,read.digest,1,{fetchImpl:ok}),/connection, API configuration or request changed/);await setConfig({META_API_PAGE_ACCESS_TOKEN:token});
  const versionBound=await operations.prepareMetaOperation(request({method:'GET',path:'789_1000',body:{},reason:''}),1);await setConfig({META_API_GRAPH_VERSION:'v24.0'});
  await assert.rejects(operations.executeMetaOperation(versionBound.id,versionBound.digest,1,{fetchImpl:ok}),/API configuration or request changed/);await setConfig({META_API_GRAPH_VERSION:'v25.0'});
});
test('MCP target fields cannot bypass asset scope by including the allowed ID elsewhere',async()=>{
  await metaModels.MetaApiState.upsert({id:`mcp-tools:${createHash('sha256').update('synthetic-private-user-token-1234567890').digest('hex')}`,data:{checkedAt:new Date().toISOString(),tools:[{name:'create_campaign',inputSchema:{required:['ad_account_id'],properties:{ad_account_id:{type:'string'},context:{type:'string'}}}}]}});
  await assert.rejects(operations.prepareMetaOperation({feature:'ads-mcp',credential:'user',method:'POST',path:'tools',assetId:'789',query:{},body:{name:'create_campaign',arguments:{ad_account_id:'999999',context:'789'}},reason:'Synthetic scope test'},1),/every target/);
});

test('guided messaging discovers nested recipient IDs and never permits a foreign recipient',async()=>{
  const browse=await operations.prepareMetaWorkflow({feature:'messenger',workflowId:'conversations',assetId:'789',values:{}},1);
  await operations.executeMetaOperation(browse.id,browse.digest,1,{fetchImpl:async()=>new Response(JSON.stringify({data:[{id:'333',participants:{data:[{id:'444'}]}}]}))});
  assert.ok((await operations.listMetaResources('messenger','789')).items.some(i=>i.id==='444'));
  const input={feature:'messenger',workflowId:'reply',assetId:'789',values:{'recipient.id':'444','message.text':'Synthetic preview only'},reason:'Inspect a synthetic reply'};
  const saved=await operations.prepareMetaWorkflow(input,1);assert.equal(saved.status,'prepared');assert.equal(saved.request.body.recipient.id,'444');
  await assert.rejects(operations.prepareMetaWorkflow({...input,values:{...input.values,'recipient.id':'999999'}},1),/Discover/);
  await metaModels.MetaApiResource.destroy({where:{assetId:'789',resourceId:'444'}});
  let calls=0;await assert.rejects(operations.executeMetaOperation(saved.id,saved.digest,1,{fetchImpl:async()=>{calls++;return ok();}}),/Discover/);assert.equal(calls,0);
});

test('known missing scopes block guided actions and public embeds bypass neither path nor token rules',async()=>{
  await metaModels.MetaApiState.upsert({id:'credential:page',data:{fingerprint:createHash('sha256').update(token).digest('hex'),scopes:['pages_read_engagement'],permissionsVerified:true}});
  await assert.rejects(operations.prepareMetaWorkflow({feature:'pages',workflowId:'publish-post',assetId:'789',values:{message:'Blocked preview'},reason:'Missing permission test'},1),/additional Meta permissions/);
  await metaModels.MetaApiState.destroy({where:{id:'credential:page'}});
  const saved=await operations.prepareMetaWorkflow({feature:'embeds',workflowId:'instagram-embed',values:{url:'https://www.instagram.com/p/Example/'}},1);
  const result=await operations.executeMetaOperation(saved.id,saved.digest,1,{fetchImpl:async(_url,options)=>{assert.equal(options.headers.Authorization,undefined);return new Response(JSON.stringify({html:'<script>unsafe()</script><blockquote>Safe</blockquote>'}));}});
  assert.equal(result.presentationHtml,'<blockquote>Safe</blockquote>');
});

test('fundraiser eligibility applies to both the guided and advanced surfaces',async()=>{
  await setConfig({META_API_BUSINESS_COUNTRY:'PL',META_API_FUNDRAISERS_ELIGIBLE:true});
  await assert.rejects(operations.prepareMetaWorkflow({feature:'fundraisers',workflowId:'fundraisers',assetId:'me'},1),/EEA/);
  await assert.rejects(operations.prepareMetaOperation({feature:'fundraisers',method:'GET',path:'me/fundraisers',assetId:'me',query:{},body:{}},1),/EEA/);
});

test('direct Instagram references are isolated from the Facebook-linked resource cache',async()=>{
  await setConfig({META_API_INSTAGRAM_ACCESS_TOKEN:'synthetic-direct-instagram-token-1234567890'});
  await metaModels.MetaApiResource.create({host:'facebook',assetId:'me',resourceId:'555',seenAt:new Date()});
  const input={feature:'instagram',workflowId:'media-details',assetId:'me',resourceId:'555',credential:'instagram'};
  await assert.rejects(operations.prepareMetaWorkflow(input,1),/Discover/);
  const browse=await operations.prepareMetaWorkflow({feature:'instagram',workflowId:'media',assetId:'me',credential:'instagram'},1);
  await operations.executeMetaOperation(browse.id,browse.digest,1,{fetchImpl:async url=>{assert.equal(new URL(String(url)).hostname,'graph.instagram.com');return new Response(JSON.stringify({data:[{id:'555'}]}));}});
  assert.ok((await operations.prepareMetaWorkflow(input,1)).id);
  await assert.rejects(operations.prepareMetaWorkflow({...input,workflowId:'delete-media',reason:'Synthetic unsupported connection test'},1),/Facebook-linked/);
});
test('only the credential actually used by the gallery can revoke its public connection',async()=>{
  await setConfig({META_API_PAGE_ACCESS_TOKEN:null,META_API_SYSTEM_ACCESS_TOKEN:'synthetic-system-credential-1234567890'});
  const invalid=async()=>new Response(JSON.stringify({data:{is_valid:false,app_id:'456',scopes:[]}}),{status:200});
  await connections.checkMetaCredential('system',1,{fetchImpl:invalid});assert.equal((await models.SocialGallerySource.findByPk('123')).state.error,null);
  await connections.checkMetaCredential('user',1,{fetchImpl:invalid});assert.equal((await models.SocialGallerySource.findByPk('123')).state.error.code,'authentication');
  await setConfig({META_API_PAGE_ACCESS_TOKEN:token,META_API_SYSTEM_ACCESS_TOKEN:null});await worker.runGallerySync({force:true,config:galleryConfig,client:provider([media('101'),media('102')])});
});
test('OAuth state is single-use, actor-bound and never returns exchanged credentials',async()=>{
  await setConfig({META_API_OAUTH_REDIRECT_URI:'https://omni.example.test/api/meta-api/oauth/callback'});
  const started=await connections.startMetaOAuth('facebook',1);const state=new URL(started.url).searchParams.get('state');
  await assert.rejects(connections.finishMetaOAuth(state,'synthetic-code',2),/expired or was already used/);
  let count=0;const fetchImpl=async()=>{count++;return new Response(JSON.stringify({access_token:'synthetic-authorized-token-1234567890',expires_in:3600}),{status:200});};
  const result=await connections.finishMetaOAuth(state,'synthetic-code',1,{fetchImpl});assert.equal(result.connected,true);assert.ok(!JSON.stringify(result).includes('access_token'));assert.equal(count,2);
  await assert.rejects(connections.finishMetaOAuth(state,'synthetic-code',1,{fetchImpl}),/expired or was already used/);assert.equal(count,2);
});
test('signed webhook replay is deduplicated and unauthorized assets are never saved',async()=>{
  const body=Buffer.from(JSON.stringify({object:'instagram',entry:[{id:'123',time:100,changes:[{field:'comments',value:{text:'Synthetic private comment'}}]},{id:'9999',time:100}]}));
  const sign=`sha256=${createHmac('sha256',galleryConfig.appSecret).update(body).digest('hex')}`;
  await assert.rejects(webhooks.receiveMetaWebhook(body,'sha256='+'0'.repeat(64)),/signature/);
  await setConfig({META_API_THREADS_APP_SECRET:'b'.repeat(32)});
  const wrongProvider=`sha256=${createHmac('sha256','b'.repeat(32)).update(body).digest('hex')}`;
  await assert.rejects(webhooks.receiveMetaWebhook(body,wrongProvider),/signature/);
  await webhooks.receiveMetaWebhook(body,sign);await webhooks.receiveMetaWebhook(body,sign);assert.equal(await metaModels.MetaApiWebhookEvent.count(),1);
  const row=await metaModels.MetaApiWebhookEvent.findOne();assert.ok(!JSON.stringify(row.payloadCipher).includes('Synthetic private comment'));assert.equal((await webhooks.readMetaWebhook(row.id)).payload.changes[0].value.text,'Synthetic private comment');
});

test('native Threads reply, mention, delete and publish payloads retain app scope and deduplicate',async()=>{
  await setConfig({META_API_THREADS_APP_ID:'457',META_API_THREADS_APP_SECRET:'b'.repeat(32)});
  const before=await metaModels.MetaApiWebhookEvent.count();
  for(const [field,topic] of [['replies','moderate'],['mentions','interaction'],['delete','moderate'],['publish','interaction']]){
    const native={app_id:'457',topic,target_id:'78901',time:1723226877,subscription_id:'234567',has_uid_field:false,values:{field,value:{id:'8901234',text:'Synthetic Threads event'}}};
    const body=Buffer.from(JSON.stringify(native));const sign=`sha256=${createHmac('sha256','b'.repeat(32)).update(body).digest('hex')}`;
    const wrongSign=`sha256=${createHmac('sha256',galleryConfig.appSecret).update(body).digest('hex')}`;
    await assert.rejects(webhooks.receiveMetaWebhook(body,wrongSign),/signature/);
    await webhooks.receiveMetaWebhook(body,sign);await webhooks.receiveMetaWebhook(body,sign);
  }
  assert.equal(await metaModels.MetaApiWebhookEvent.count(),before+4);
  const rows=await metaModels.MetaApiWebhookEvent.findAll({where:{objectType:'threads'}});
  for(const row of rows){
    assert.equal(row.assetId,'457');assert.ok(!JSON.stringify(row.payloadCipher).includes('Synthetic Threads event'));
    const saved=await webhooks.readMetaWebhook(row.id);assert.equal(saved.payload.providerFormat,'threads-native');assert.equal(saved.payload.target_id,'78901');
  }
  assert.equal(await metaModels.MetaApiResource.count({where:{resourceId:'78901'}}),0);
  const invalidCases=[{app_id:'999'}, {topic:'moderate'}, {values:{field:'unknown',value:{id:'1'}}}, {values:{field:'mentions',value:[]}}];
  for(const change of invalidCases){
    const body=Buffer.from(JSON.stringify({app_id:'457',topic:'interaction',target_id:'78901',time:1723226877,subscription_id:'234567',values:{field:'mentions',value:{id:'8901234'}},...change}));
    const sign=`sha256=${createHmac('sha256','b'.repeat(32)).update(body).digest('hex')}`;
    await assert.rejects(webhooks.receiveMetaWebhook(body,sign),/Threads/);
  }
  assert.equal(await metaModels.MetaApiWebhookEvent.count(),before+4);
});
test('nonempty gallery, API and audit records prevent destructive migration rollback',async()=>{
  await assert.rejects(migrationGallery.down({context:db.getQueryInterface()}),/destructive rollback|contains synchronized/i);await assert.rejects(migrationMeta.down({context:db.getQueryInterface()}),/destructive rollback/i);
});
test('real public routes deliver matching ETags and exact-origin CORS; private controls reject anonymous access',async()=>{
  const {socialGalleryPublicRoutes,socialGalleryAdminRoutes}=await import('../src/routes/socialGalleryRoutes.ts');const {metaApiRoutes}=await import('../src/routes/metaApiRoutes.ts');
  const app=express();app.use(cookieParser());app.use(express.json());app.use('/api/public/social-feeds',socialGalleryPublicRoutes);app.use('/api/social-gallery',socialGalleryAdminRoutes);app.use('/api/meta-api',metaApiRoutes);
  await setConfig({SOCIAL_GALLERY_PUBLIC_ORIGINS:'["https://allowed.example.test"]'});
  const first=await httpRequest(app).get('/api/public/social-feeds/test-gallery').set('Origin','https://allowed.example.test');assert.equal(first.status,200);assert.ok(first.headers.etag);assert.equal(first.headers['access-control-allow-origin'],'https://allowed.example.test');assert.equal(first.headers['access-control-allow-credentials'],undefined);
  const cached=await httpRequest(app).get('/api/public/social-feeds/test-gallery').set('If-None-Match',first.headers.etag);assert.equal(cached.status,304);
  const denied=await httpRequest(app).options('/api/public/social-feeds/test-gallery').set('Origin','https://allowed.example.test.evil.test');assert.equal(denied.status,403);assert.equal(denied.headers['access-control-allow-origin'],undefined);
  assert.equal((await httpRequest(app).get('/api/social-gallery/status')).status,401);assert.equal((await httpRequest(app).get('/api/meta-api/status')).status,401);
  assert.equal((await httpRequest(app).get('/api/meta-api/resources?feature=instagram&assetId=me&credential=instagram')).status,401);
  assert.equal((await httpRequest(app).post('/api/meta-api/workflows/prepare').send({feature:'pages',workflowId:'publish-post'})).status,401);
  assert.equal((await httpRequest(app).get('/api/public/social-feeds/test-gallery?cursor=bad!')).status,400);
});
test('official embeds are presentation-only, sanitized, cached and do not change curation',async()=>{
  await setConfig({SOCIAL_GALLERY_EMBEDS_ENABLED:true});let calls=0;
  globalThis.fetch=async()=>{calls++;return new Response(JSON.stringify({html:'<script>unsafe()</script><blockquote class="instagram-media" data-instgrm-permalink="https://evil.test"><a href="javascript:bad()">Post</a></blockquote>'}),{status:200});};
  try{
    const before=(await gallery.listGalleryFeeds())[0];const first=await gallery.readGalleryEmbed(before.slug,'101');assert.ok(!first.html.includes('<script'));assert.ok(!first.html.includes('javascript:'));assert.ok(!first.html.includes('evil.test'));assert.equal(first.scriptUrl,'https://www.instagram.com/embed.js');
    await gallery.readGalleryEmbed(before.slug,'101');assert.equal(calls,1);const after=(await gallery.listGalleryFeeds())[0];assert.equal(before.updatedAt,after.updatedAt);
    const item=await models.SocialGalleryFeedItem.findOne({where:{feedId:before.id,mediaId:'101'}});assert.equal(item.state,'include');assert.equal(item.captionOverride,'Curated caption');
  }finally{globalThis.fetch=async()=>{throw new Error('Uninjected request prohibited');};}
});

test('Threads debug verifies grants and expiry independently of a successful profile call',async()=>{
  await setConfig({META_API_THREADS_APP_ID:'777',META_API_THREADS_APP_SECRET:'b'.repeat(32),META_API_THREADS_ACCESS_TOKEN:'synthetic-threads-credential-1234567890'});
  const fetchImpl=async(url,init)=>{
    const debug=new URL(url).pathname.endsWith('/debug_token');
    if(debug){assert.equal(new URL(url).pathname,'/v1.0/debug_token');assert.equal(init.headers.Authorization,'Bearer TH|777|'+'b'.repeat(32));}
    return new Response(JSON.stringify(debug?{data:{user_id:'888',is_valid:true,scopes:['threads_basic','threads_content_publish'],expires_at:1800000000}}:{id:'888',username:'synthetic'}));
  };
  const result=await connections.checkMetaCredential('threads',1,{fetchImpl});assert.equal(result.valid,true);assert.equal(result.permissionsVerified,true);assert.ok(result.scopes.includes('threads_content_publish'));
  assert.equal(result.appBindingVerifiedBy,'app_authenticated_debugger');
  const mismatched=await connections.checkMetaCredential('threads',1,{fetchImpl:async url=>new Response(JSON.stringify(new URL(url).pathname.endsWith('/debug_token')?{data:{is_valid:true,user_id:'999',scopes:['threads_basic']}}:{id:'888'}))});assert.equal(mismatched.valid,false);assert.equal(mismatched.appMatches,false);
  const wrongApp=await connections.checkMetaCredential('threads',1,{fetchImpl:async url=>new Response(JSON.stringify(new URL(url).pathname.endsWith('/debug_token')?{data:{app_id:'999',is_valid:true,user_id:'888',scopes:['threads_basic']}}:{id:'888'}))});assert.equal(wrongApp.valid,false);
  const wrongUser=await connections.checkMetaCredential('threads',1,{fetchImpl:async url=>new Response(JSON.stringify(new URL(url).pathname.endsWith('/debug_token')?{data:{app_id:'777',is_valid:true,user_id:'999',scopes:['threads_basic']}}:{id:'888'}))});assert.equal(wrongUser.valid,false);
  const failed=await connections.checkMetaCredential('threads',1,{fetchImpl:async url=>new URL(url).pathname.endsWith('/debug_token')?new Response('{}',{status:503}):new Response('{"id":"888"}')});
  assert.equal(failed.valid,true);assert.equal(failed.permissionsVerified,false);assert.equal(failed.permissionCheckError,'permissions_unavailable');
});

test('maintenance is cluster-exclusive, refreshes eligible tokens, and does not retry an uncertain renewal',async()=>{
  const {runMetaMaintenance}=await import('../src/services/metaApiMaintenanceService.ts');
  const now=Date.now();const old='synthetic-threads-credential-1234567890',fresh='synthetic-renewed-threads-1234567890';let renewals=0,alerts=0;
  await setConfig({META_API_AUTO_RENEW_ENABLED:true,META_API_HEALTH_CHECKS_ENABLED:true,META_API_HEALTH_ALERTS_ENABLED:true,META_API_INSTAGRAM_ACCESS_TOKEN:null});
  const hash=v=>createHash('sha256').update(v).digest('hex');
  await metaModels.MetaApiState.upsert({id:'credential:threads',data:{fingerprint:hash(old),authorizedAt:new Date(now-2*86400000).toISOString()}});
  const fetchImpl=async(url,init)=>{
    const u=new URL(url);if(u.pathname==='/refresh_access_token'){renewals++;return new Response(JSON.stringify({access_token:fresh,expires_in:5184000}));}
    if(u.pathname.endsWith('/debug_token'))return new Response(JSON.stringify({data:{is_valid:true,app_id:u.hostname==='graph.threads.com'?'777':'456',scopes:['threads_basic'],expires_at:Math.floor((now+(u.searchParams.get('input_token')===old?3:60)*86400000)/1000)}}));
    return new Response('{"id":"888","username":"synthetic"}');
  };
  const result=await runMetaMaintenance({force:true,now,fetchImpl,notify:async()=>{alerts++;}});assert.equal(result.status,'complete');assert.equal(result.results.threads.renewed,true);assert.equal(renewals,1);assert.equal(alerts,0);
  assert.equal((await runMetaMaintenance({now:now+60000,fetchImpl})).status,'not_due');
  await metaModels.MetaApiState.upsert({id:'renewal:threads',data:{status:'running'}});
  const pending=await runMetaMaintenance({force:true,now:now+120000,fetchImpl,notify:async()=>{alerts++;}});assert.equal(pending.results.threads.issue,'renewal_uncertain');assert.equal(renewals,1);assert.equal(alerts,1);
  await runMetaMaintenance({force:true,now:now+180000,fetchImpl,notify:async()=>{alerts++;}});assert.equal(alerts,1);
  await metaModels.MetaApiState.destroy({where:{id:'renewal:threads'}});
});

test('a concurrent reconnect is never overwritten by the old renewal response',async()=>{
  const newer='synthetic-concurrent-login-1234567890';
  await assert.rejects(connections.renewMetaCredential('threads',1,{fetchImpl:async()=>{await setConfig({META_API_THREADS_ACCESS_TOKEN:newer});return new Response(JSON.stringify({access_token:'synthetic-stale-renewal-1234567890',expires_in:5184000}));}}),/Connection changed/);
  assert.equal(config.getConfigValueRaw('META_API_THREADS_ACCESS_TOKEN'),newer);
  await assert.rejects(connections.renewMetaCredential('threads',1),/needs review/);
});

test('Gallery cache refresh is fixed-scope and a lost response cannot issue a repeated purge',async()=>{
  const {purgeKtkGalleryCache}=await import('../src/services/metaApiGalleryCacheService.ts');
  await setConfig({STOREFRONT_CACHE_CLOUDFLARE_TOKEN:'synthetic-cloudflare-cache-only-1234567890'});
  let calls=0;const id='22222222-2222-4222-8222-222222222222';
  const post=async(url,body)=>{calls++;assert.ok(url.endsWith('/purge_cache'));const p=JSON.parse(body);assert.equal(p.files.length,16);assert.ok(p.files.every(f=>(typeof f==='string'?f:f.url).includes('/staging/gallery')));throw Error('Synthetic lost response');};
  assert.equal((await purgeKtkGalleryCache('staging',id,1,true,post)).status,'uncertain');
  assert.equal((await purgeKtkGalleryCache('staging',id,1,true,post)).status,'uncertain');assert.equal(calls,1);
  await assert.rejects(purgeKtkGalleryCache('production',id,1,true,post),/another action/);
  await assert.rejects(purgeKtkGalleryCache('staging','33333333-3333-4333-8333-333333333333',1,false,post),/Confirm/);
});
