/** Isolated PostgreSQL and synthetic actors. Every external request is intercepted. */
import assert from 'node:assert/strict';
import {before,after,test} from 'node:test';
import {randomBytes,randomUUID,createHmac} from 'node:crypto';
import fs from 'node:fs';
import dotenv from 'dotenv';
import pg from 'pg';
const supplied=process.env.WORKSPACE_TEST_ADMIN_URL,envFile=process.env.WORKSPACE_TEST_ENV_FILE??'.env.dev';
const local=!supplied&&fs.existsSync(envFile)?dotenv.parse(fs.readFileSync(envFile)):{};
const url=supplied?new URL(supplied):null;
const connection=url?{host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||5432),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password)}:{host:local.DB_HOST==='localhost'?'127.0.0.1':local.DB_HOST,port:Number(local.DB_PORT||5432),user:local.DB_USER,password:local.DB_PASSWORD};
const name='omni_meta_inbox_test_'+randomBytes(8).toString('hex'),token='synthetic-inbox-page-token-not-production',secret='s'.repeat(32);
let admin,db,created=false,config,ConfigValue,encrypt,models,webhooks,store,ingest,send,read,booking,migration,req,User,UserType;
const owner=()=>req;
const ok=data=>new Response(JSON.stringify(data),{status:200});
const blocked=async()=>{throw new Error('Uninjected external request prohibited in synthetic Meta inbox tests');};
async function setConfig(values){
  for(const [key,value] of Object.entries(values)){
    const cipher=key.endsWith('_TOKEN')||key.endsWith('_SECRET')?encrypt(String(value)):null;
    await ConfigValue.upsert({key,value:cipher?null:typeof value==='string'?value:JSON.stringify(value),encryptedValue:cipher?.encryptedValue??null,encryptionIv:cipher?.iv??null,encryptionTag:cipher?.tag??null,updatedBy:1});
  }await config.refreshConfigCacheKeys(Object.keys(values));
}
const message=(mid,text,contact='444',time=Date.now(),extra={})=>({object:'page',entry:[{id:'789',time,messaging:[{sender:{id:contact},recipient:{id:'789'},timestamp:time,message:{mid,text,...extra}}]}]});
async function receive(payload,signingSecret=secret){const body=Buffer.from(JSON.stringify(payload));return webhooks.receiveMetaWebhook(body,'sha256='+createHmac('sha256',signingSecret).update(body).digest('hex'));}
async function chat(contact='444',channel='messenger'){const [r]=await store.rows('SELECT * FROM message_center_conversations WHERE channel=:channel AND provider_thread_id=:contact',{channel,contact});return r;}
before(async()=>{
  assert.ok(['localhost','127.0.0.1','::1'].includes(connection.host),'Meta inbox tests require loopback PostgreSQL');
  admin=new pg.Client({...connection,database:'postgres',connectionTimeoutMillis:15000});await admin.connect();assert.match(name,/^omni_meta_inbox_test_[a-f0-9]{16}$/);await admin.query(`CREATE DATABASE "${name}"`);created=true;
  // Message sends below use only the injected fetch stubs. The real runtime
  // isolation switch is covered separately before any provider request.
  Object.assign(process.env,{DB_HOST:connection.host,DB_PORT:String(connection.port),DB_USER:connection.user,DB_PASSWORD:connection.password,DB_NAME:name,CONFIG_ENCRYPTION_KEY:'synthetic-meta-inbox-only',OMNILODGE_WORKSPACE_WORKER:'true',DISABLE_OUTBOUND_MESSAGES:'false',DISABLE_OUTBOUND_EMAIL:'true',DISABLE_BACKGROUND_JOBS:'true'});
  globalThis.fetch=blocked;
  db=(await import('../src/config/database.ts')).default;await db.authenticate();
  User=(await import('../src/models/User.ts')).default;UserType=(await import('../src/models/UserType.ts')).default;
  await UserType.sync();await User.sync();
  const role=await UserType.create({slug:'admin',name:'Synthetic Administrator'});
  await User.create({username:'inbox-synthetic',firstName:'Synthetic',lastName:'Admin',email:'synthetic@inbox.invalid',password:'not-a-login-hash',approved:true,status:true,userTypeId:role.id});
  req={authContext:{id:1,userTypeId:role.id,roleSlug:'admin'}};
  for(const model of ['Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ProductType','UserTypeProductType','AuditLog','ConfigKey','ConfigValue','ConfigHistory'])await(await import(`../src/models/${model}.ts`)).default.sync();
  (await import('../src/models/defineAssociations.ts')).defineAssociations();
  config=await import('../src/services/configService.ts');ConfigValue=(await import('../src/models/ConfigValue.ts')).default;
  await config.syncConfigDefinitions();encrypt=(await import('../src/services/configEncryptionService.ts')).encryptSecret;
  models=await import('../src/models/MetaApi.ts');for(const m of [models.MetaApiOperation,models.MetaApiResource,models.MetaApiState,models.MetaApiWebhookEvent])await m.sync();
  await(await import('../src/models/SocialGallery.ts')).SocialGallerySource.sync();
  await db.query(`CREATE TABLE bookings(id bigint PRIMARY KEY,platform_booking_id text,product_name text,experience_date date,status text);
    INSERT INTO bookings VALUES(9900,'BR-009900','Synthetic activity','2026-12-29','confirmed');`);
  await(await import('../src/migrations/202612100001-message-center.ts')).up({context:db.getQueryInterface()});
  migration=await import('../src/migrations/202612290001-meta-message-inbox.ts');await migration.up({context:db.getQueryInterface()});
  await(await import('../src/services/messageCenter/access.ts')).ensureMessageCenterAccessControl();
  store=await import('../src/services/messageCenter/store.ts');ingest=await import('../src/services/messageCenter/metaInboxStore.ts');send=await import('../src/services/messageCenter/metaInboxSend.ts');read=await import('../src/services/messageCenter/metaInboxRead.ts');booking=await import('../src/services/messageCenter/metaInboxBookings.ts');webhooks=await import('../src/services/metaApiWebhookService.ts');
  await setConfig({MESSAGE_CENTER_ENABLED:true,META_INBOX_ENABLED:true,META_API_APP_ID:'456',META_API_APP_SECRET:secret,META_API_PAGE_ID:'789',META_API_INSTAGRAM_ACCOUNT_ID:'123',META_API_PAGE_ACCESS_TOKEN:token,META_API_WRITES_ENABLED:true,META_API_ALLOWED_ASSETS:[]});
});
after(async()=>{globalThis.fetch=blocked;if(db)await db.close();if(created){assert.match(name,/^omni_meta_inbox_test_[a-f0-9]{16}$/);await admin.query(`DROP DATABASE "${name}"`);}if(admin)await admin.end();});

test('empty rollback preserves legacy email messages and restores the original channel constraint',async()=>{
  await store.archiveMessage({channel:'email',account:'primary',threadId:'synthetic-email',address:'guest@example.test',providerId:'synthetic-email-1',direction:'inbound',content:{text:'Retained email'},at:new Date()});
  await migration.down({context:db.getQueryInterface()});
  assert.equal((await store.rows("SELECT count(*)::int n FROM message_center_messages"))[0].n,1);
  await migration.up({context:db.getQueryInterface()});
});
test('only signed owned-account webhooks are normalized once, with encrypted message contents',async()=>{
  const e=message('inbound-1','Synthetic private booking #9900');
  await assert.rejects(receive(e,'wrong-secret'),/signature/);
  await receive(e);await receive(e);
  assert.equal((await ingest.processMetaInboxWebhooks()).processed,1);
  assert.equal((await ingest.processMetaInboxWebhooks()).processed,0);
  const c=await chat(),d=await store.conversationDetail(c.id);assert.equal(d.messages.length,1);assert.equal(d.messages[0].text,'Synthetic private booking #9900');
  const [m]=await store.rows('SELECT content_encrypted::text cipher FROM message_center_messages WHERE conversation_id=:id',{id:c.id});assert.ok(!m.cipher.includes('Synthetic private'));
  await assert.rejects(migration.down({context:db.getQueryInterface()}),/history exists/);
});
test('read receipts received before the echo apply later without opening the customer reply window',async()=>{
  const c=await chat(),before=c.last_inbound_at,at=Date.now()+1;
  await receive({object:'page',entry:[{id:'789',messaging:[{sender:{id:'444'},recipient:{id:'789'},timestamp:at,read:{mid:'canonical-outbound'}}]}]});
  await ingest.processMetaInboxWebhooks();
  await receive({object:'page',entry:[{id:'789',messaging:[{sender:{id:'789'},recipient:{id:'444'},timestamp:at-1,message:{mid:'canonical-outbound',text:'Echo',is_echo:true}}]}]});
  await ingest.processMetaInboxWebhooks();
  const d=await store.conversationDetail(c.id),m=d.messages.find(m=>m.providerId==='canonical-outbound');assert.equal(m.status,'read');
  assert.equal(new Date((await chat()).last_inbound_at).toISOString(),new Date(before).toISOString());
});
test('deletion tombstones suppress later originals and never open a reply window',async()=>{
  await receive(message('deleted-before-original','', '445',Date.now(),{is_deleted:true}));await ingest.processMetaInboxWebhooks();
  await receive(message('deleted-before-original','Must not reappear','445',Date.now()-1000));await ingest.processMetaInboxWebhooks();
  const c=await chat('445'),d=await store.conversationDetail(c.id);assert.equal(c.last_inbound_at,null);assert.equal(d.messages.length,1);assert.equal(d.messages[0].revoked,true);assert.equal(d.messages[0].text,'');
});
test('a concurrent confirmation submits one provider write and does not invent an alias transcript row',async()=>{
  const c=await chat(),p=await send.prepareMetaInboxReply(owner(),{id:randomUUID(),conversationId:c.id,text:'Synthetic reply'});let writes=0;
  globalThis.fetch=async(url,init)=>{assert.equal(new URL(url).hostname,'graph.facebook.com');assert.equal(init.method,'POST');writes++;await new Promise(r=>setTimeout(r,25));return ok({recipient_id:'444',message_id:'api-alias-outbound'});};
  const done=await Promise.all([send.sendMetaInboxReply(owner(),p.id,p.digest,true),send.sendMetaInboxReply(owner(),p.id,p.digest,true)]);
  assert.equal(writes,1);assert.ok(done.every(r=>['sent','sending'].includes(r.status)));
  assert.equal((await store.rows("SELECT count(*)::int n FROM message_center_messages WHERE provider_message_id='api-alias-outbound'"))[0].n,0);
  assert.equal((await send.metaInboxReplyResult(owner(),p.id)).status,'sent');globalThis.fetch=blocked;
});
test('uncertain sends stay saved and cannot be automatically re-prepared or retried',async()=>{
  const c=await chat(),input={id:randomUUID(),conversationId:c.id,text:'Synthetic uncertain reply'},p=await send.prepareMetaInboxReply(owner(),input);let writes=0;
  globalThis.fetch=async()=>{writes++;throw new Error('Synthetic transport disconnected');};
  const result=await send.sendMetaInboxReply(owner(),p.id,p.digest,true);assert.equal(result.status,'unknown');
  assert.equal((await send.sendMetaInboxReply(owner(),p.id,p.digest,true)).status,'unknown');assert.equal(writes,1);
  await assert.rejects(send.prepareMetaInboxReply(owner(),{...input,id:randomUUID()}),/uncertain/);
  await send.reviewMetaInboxReply(owner(),p.id,'Synthetic owner checked the provider history',true);
  assert.equal((await send.prepareMetaInboxReply(owner(),{...input,id:randomUUID()})).status,'prepared');globalThis.fetch=blocked;
});
test('changed content, missing confirmation, expired previews and disabled integration do not send',async()=>{
  const c=await chat(),input={id:randomUUID(),conversationId:c.id,text:'Synthetic immutable reply'},p=await send.prepareMetaInboxReply(owner(),input);let writes=0;
  globalThis.fetch=async()=>{writes++;return ok({recipient_id:'444',message_id:'should-not-send'});};
  await assert.rejects(send.prepareMetaInboxReply(owner(),{...input,text:'Modified'}),/different content/);
  await assert.rejects(send.sendMetaInboxReply(owner(),p.id,p.digest,false),/Confirm/);
  process.env.DISABLE_OUTBOUND_MESSAGES='true';await assert.rejects(send.sendMetaInboxReply(owner(),p.id,p.digest,true),/disabled in this environment/);process.env.DISABLE_OUTBOUND_MESSAGES='false';
  await db.query("UPDATE meta_api_operations SET expires_at=now()-interval '1 second' WHERE id=(SELECT operation_id FROM message_center_meta_outbox WHERE id=:id)",{replacements:{id:p.id}});
  await assert.rejects(send.sendMetaInboxReply(owner(),p.id,p.digest,true),/expired/);
  await setConfig({META_INBOX_ENABLED:false});await assert.rejects(send.sendMetaInboxReply(owner(),p.id,p.digest,true),/disabled/);await setConfig({META_INBOX_ENABLED:true});assert.equal(writes,0);globalThis.fetch=blocked;
});
test('booking links require source evidence and reject stale booking previews',async()=>{
  const c=await chat(),raw={reference:'#9900',messageId:'inbound-1'};
  const p=await booking.previewMetaInboxBooking(owner(),c.id,raw);
  await db.query("UPDATE bookings SET product_name='Changed activity' WHERE id=9900");
  await assert.rejects(booking.linkMetaInboxBooking(owner(),c.id,{...raw,evidenceHash:p.evidenceHash,confirmed:true}),/changed/);
  assert.deepEqual((await chat()).booking_ids,[]);
  const fresh=await booking.previewMetaInboxBooking(owner(),c.id,raw);await booking.linkMetaInboxBooking(owner(),c.id,{...raw,evidenceHash:fresh.evidenceHash,confirmed:true});assert.deepEqual((await chat()).booking_ids,[9900]);
  await assert.rejects(booking.previewMetaInboxBooking(owner(),c.id,{reference:'#9901',messageId:'inbound-1'}),/must appear/);
  await booking.unlinkMetaInboxBooking(owner(),c.id,9900);assert.deepEqual((await chat()).booking_ids,[]);
});
test('the provider history cannot import a different participant or split a webhook chat',async()=>{
  const c=await chat();let calls=0;
  globalThis.fetch=async(url)=>{const u=new URL(url);calls++;
    if(u.pathname.endsWith('/conversations'))return ok({data:[{id:'graph-conversation',participants:{data:[{id:'789'},{id:'444',name:'Synthetic guest'}]}}]});
    return ok({data:[{id:'history-native',created_time:new Date().toISOString(),from:{id:'444'},to:{data:[{id:'789'}]},message:'Verified history'},{id:'wrong-peer',created_time:new Date().toISOString(),from:{id:'999'},to:{data:[{id:'789'}]},message:'Must not import'}]});};
  await read.syncMetaInboxConversation(owner(),c.id);assert.equal(calls,2);
  const d=await store.conversationDetail(c.id);assert.ok(d.messages.some(m=>m.providerId==='history-native'));assert.ok(!d.messages.some(m=>m.providerId==='wrong-peer'));
  assert.equal((await store.rows("SELECT count(*)::int n FROM message_center_conversations WHERE channel='messenger' AND provider_thread_id='444'"))[0].n,1);globalThis.fetch=blocked;
});
test('disabled and product-scoped or revoked actors cannot use Meta inbox actions',async()=>{
  const c=await chat();await User.update({approved:false},{where:{id:1}});
  await assert.rejects(send.prepareMetaInboxReply(owner(),{id:randomUUID(),conversationId:c.id,text:'Denied'}),/account or role/);
  await User.update({approved:true},{where:{id:1}});
  const role=await UserType.create({slug:'meta-reviewer',name:'Synthetic Restricted Reviewer'});
  const u=await User.create({username:'restricted-synthetic',firstName:'Restricted',lastName:'Tester',email:'restricted@inbox.invalid',password:'not-a-login-hash',approved:true,status:true,userTypeId:role.id});
  await assert.rejects(read.metaInboxContext({authContext:{id:u.id,userTypeId:role.id,roleSlug:'meta-reviewer'}}),/permission/);
});

test('Instagram messages and seen receipts remain isolated from Messenger and other business assets',async()=>{
  const at=Date.now();
  await receive({object:'instagram',entry:[{id:'123',time:at,messaging:[{sender:{id:'555'},recipient:{id:'123'},timestamp:at,message:{mid:'ig-inbound',text:'Instagram only'}}]}]});
  await ingest.processMetaInboxWebhooks();
  const c=await chat('555','instagram');assert.ok(c);assert.equal(c.account_key,'meta:instagram:123');
  globalThis.fetch=async(url)=>{const u=new URL(url);assert.ok(u.pathname.endsWith('/789/conversations'));assert.equal(u.searchParams.get('platform'),'instagram');return ok({data:[{id:'ig-thread',updated_time:new Date().toISOString(),participants:{data:[{id:'123'},{id:'555',username:'synthetic-guest'}]}}]});};
  assert.equal((await read.syncMetaInboxConversations(owner(),'instagram')).imported,1);globalThis.fetch=blocked;
  const operations=await import('../src/services/metaApiControlService.ts'),api=await(await import('../src/config/metaApiConfig.ts')).readMetaApiConfig();
  const safe={feature:'instagram',credential:'page',method:'GET',assetId:'123',path:'789/conversations',query:{platform:'instagram'},body:{},reason:'Synthetic linked Page contract',presetId:null};
  await operations.assertMetaScope(api,safe);
  await assert.rejects(operations.assertMetaScope(api,{...safe,path:'888/conversations'}),/Discover/);
  await assert.rejects(operations.assertMetaScope(api,{...safe,path:'789/feed'}),/Discover/);
  const safeSend={...safe,method:'POST',path:'789/messages',query:{},body:{platform:'instagram',messaging_type:'RESPONSE',recipient:{id:'555'},message:{text:'Synthetic Page route'}},reason:'Synthetic linked Page send contract'};
  await operations.assertMetaScope(api,safeSend);
  await assert.rejects(operations.assertMetaScope(api,{...safeSend,path:'888/messages'}),/Discover/);
  await assert.rejects(operations.assertMetaScope(api,{...safeSend,body:{...safeSend.body,platform:'messenger'}}),/Discover/);
  await assert.rejects(operations.assertMetaScope(api,{...safeSend,body:{...safeSend.body,recipient:{id:'999999'}}}),/Discover every/);
  const p=await send.prepareMetaInboxReply(owner(),{id:randomUUID(),conversationId:c.id,text:'Instagram reply'});
  let writes=0;globalThis.fetch=async(url,init)=>{writes++;assert.ok(new URL(url).pathname.endsWith('/789/messages'));assert.equal(init.body.get('platform'),'instagram');assert.equal(init.body.get('messaging_type'),'RESPONSE');assert.equal(JSON.parse(init.body.get('recipient')).id,'555');return ok({recipient_id:'555',message_id:'different-api-alias'});};
  assert.equal((await send.sendMetaInboxReply(owner(),p.id,p.digest,true)).status,'sent');assert.equal(writes,1);
  await setConfig({META_API_INSTAGRAM_ACCOUNT_ID:'124'});
  await assert.rejects(send.metaInboxReplyResult(owner(),p.id),/different business connection/);
  await setConfig({META_API_INSTAGRAM_ACCOUNT_ID:'123'});globalThis.fetch=blocked;
});

test('uploads validate bytes, scope stored IDs, and never leak provider media URLs or credentials',async()=>{
  const media=await import('../src/services/messageCenter/metaInboxMedia.ts'),sharp=(await import('sharp')).default;
  const png=await sharp({create:{width:8,height:8,channels:3,background:'#1677ff'}}).png().toBuffer();
  const file={buffer:png,size:png.length,originalname:'test.png',mimetype:'image/png'};let calls=0;
  globalThis.fetch=async(url,init)=>{calls++;assert.ok(new URL(url).pathname.endsWith('/789/message_attachments'));assert.equal(init.method,'POST');assert.ok(init.body instanceof FormData);assert.ok(init.body.get('filedata'));return ok({attachment_id:'666'});};
  await assert.rejects(media.uploadMetaInboxMedia(owner(),'messenger',{...file,buffer:Buffer.from('<svg onload="alert(1)"></svg>')}),/Choose a JPEG/);assert.equal(calls,0);
  const m=await media.uploadMetaInboxMedia(owner(),'messenger',file);assert.equal(calls,1);assert.equal(m.type,'image');assert.equal(m.attachment_id,undefined);
  const c=await chat();await assert.rejects(send.prepareMetaInboxReply(owner(),{id:randomUUID(),conversationId:(await chat('555','instagram')).id,mediaId:m.id}),/from this account/);
  const ig=await chat('555','instagram');let mediaWrites=0;
  globalThis.fetch=async(url,init)=>{
    assert.equal(new URL(url).hostname,'graph.facebook.com');
    if(new URL(url).pathname.endsWith('/789/message_attachments')){assert.equal(init.body.get('platform'),'instagram');return ok({attachment_id:'777'});}
    assert.ok(new URL(url).pathname.endsWith('/789/messages'));assert.equal(init.body.get('platform'),'instagram');assert.equal(init.body.get('messaging_type'),'RESPONSE');
    assert.equal(JSON.parse(init.body.get('recipient')).id,'555');assert.equal(JSON.parse(init.body.get('message')).attachment.payload.attachment_id,'777');mediaWrites++;
    return ok({recipient_id:'555',message_id:'ig-image-page-ack'});
  };
  const igMedia=await media.uploadMetaInboxMedia(owner(),'instagram',file);
  const preview=await send.prepareMetaInboxReply(owner(),{id:randomUUID(),conversationId:ig.id,mediaId:igMedia.id});
  assert.equal((await send.sendMetaInboxReply(owner(),preview.id,preview.digest,true)).status,'sent');assert.equal(mediaWrites,1);
  await db.transaction(tx=>ingest.archiveMetaInboxEvent('messenger','789',{kind:'message',contactId:'444',providerId:'image-native',direction:'inbound',at:new Date(),contextId:null,content:{text:'',meta:{attachments:[{type:'image',url:'https://scontent.fbcdn.net/synthetic.png?signature=private'}]}}},tx));
  const d=await store.conversationDetail(c.id),a=d.messages.find(v=>v.providerId==='image-native').meta.attachments[0];assert.equal(a.url,undefined);assert.equal(a.available,true);
  globalThis.fetch=async(url,init)=>{assert.equal(new URL(url).hostname,'scontent.fbcdn.net');assert.equal(init.headers,undefined);assert.equal(init.redirect,'error');return new Response(png,{headers:{'content-type':'text/html'}});};
  assert.equal((await media.downloadMetaInboxAttachment(owner(),c.id,'image-native',0)).contentType,'image/png');
  await assert.rejects(media.downloadMetaInboxAttachment(owner(),c.id,'image-native',99),/valid attachment/);globalThis.fetch=blocked;
});

test('pre-update Instagram reply previews cannot submit through the old account route',async()=>{
  const c=await chat('555','instagram'),operations=await import('../src/services/metaApiControlService.ts'),policy=await import('../src/services/messageCenter/policy.ts');
  const legacy=await operations.prepareMetaOperation({feature:'instagram',credential:'page',method:'POST',assetId:'123',path:'123/messages',query:{},body:{recipient:{id:'555'},message:{text:'Legacy unsubmitted preview'}},reason:'Synthetic previous-release preview',presetId:null},1);
  const id=randomUUID();
  await store.rows(`INSERT INTO message_center_meta_outbox(id,conversation_id,actor_id,operation_id,content_hash,content_encrypted)
    VALUES(:id,:conversation,1,:operation,:hash,CAST(:content AS jsonb)) RETURNING id`,{id,conversation:c.id,operation:legacy.id,hash:'f'.repeat(64),content:policy.seal({text:'Legacy unsubmitted preview',replyTo:null,humanAgent:false})});
  let writes=0;globalThis.fetch=async()=>{writes++;throw new Error('Legacy preview must not dispatch');};
  await assert.rejects(send.sendMetaInboxReply(owner(),id,legacy.digest,true),/routing changed/);assert.equal(writes,0);globalThis.fetch=blocked;
});

test('local reconciliation survives a lost response without resending and retains uncertain evidence',async()=>{
  const maintenance=await import('../src/services/messageCenter/metaInboxMaintenance.ts'),c=await chat();
  await maintenance.reconcileMetaInboxReplies();
  const p=await send.prepareMetaInboxReply(owner(),{id:randomUUID(),conversationId:c.id,text:'Protocol acknowledgement test'});
  globalThis.fetch=async()=>ok({success:true});const outcome=await send.sendMetaInboxReply(owner(),p.id,p.digest,true);assert.equal(outcome.status,'unknown');globalThis.fetch=blocked;
  await db.query(`UPDATE message_center_meta_outbox SET status='prepared',updated_at='2000-01-01',created_at='2000-01-01' WHERE id=:id`,{replacements:{id:p.id}});
  const processed=await Promise.all([maintenance.reconcileMetaInboxReplies(),maintenance.reconcileMetaInboxReplies()]);assert.equal(processed.reduce((a,b)=>a+b,0),1);
  const [o]=await store.rows('SELECT status,last_error FROM message_center_meta_outbox WHERE id=:id',{id:p.id});assert.equal(o.status,'unknown');assert.match(o.last_error,/verifiable send acknowledgement/);
  assert.equal(await maintenance.reconcileMetaInboxReplies(),0);await maintenance.maintainMetaInbox(7);
  assert.equal((await store.rows('SELECT id FROM message_center_meta_outbox WHERE id=:id',{id:p.id})).length,1);
});

test('a configured but expired credential is blocked and product-scoped accounts remain denied',async()=>{
  const {createHash}=await import('node:crypto');
  await models.MetaApiState.upsert({id:'credential:page',data:{fingerprint:createHash('sha256').update(token).digest('hex'),valid:true,expiresAt:'2000-01-01T00:00:00Z'}});
  await assert.rejects(read.metaInboxContext(owner()),/expired or was revoked/);await models.MetaApiState.destroy({where:{id:'credential:page'}});
  await assert.rejects(read.metaInboxContext({...owner(),productTypeScope:[1]}),/company-wide/);
});
