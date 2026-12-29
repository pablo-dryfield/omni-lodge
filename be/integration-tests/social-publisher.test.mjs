/** Real PostgreSQL state transitions; every provider call and file is synthetic. */
import assert from 'node:assert/strict';
import {before,after,test} from 'node:test';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import dotenv from 'dotenv';
import pg from 'pg';
const envFile=process.env.WORKSPACE_TEST_ENV_FILE??'.env.dev',local=fs.existsSync(envFile)?dotenv.parse(fs.readFileSync(envFile)):{};
const url=process.env.WORKSPACE_TEST_ADMIN_URL?new URL(process.env.WORKSPACE_TEST_ADMIN_URL):null;
const conn=url?{host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||5432),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password)}:{host:local.DB_HOST==='localhost'?'127.0.0.1':local.DB_HOST,port:Number(local.DB_PORT||5432),user:local.DB_USER,password:local.DB_PASSWORD};
const name='omni_publisher_'+randomBytes(8).toString('hex'),pageToken='synthetic-page-token-only-12345',threadsToken='synthetic-threads-token-only-12345';
const blocked=async()=>{throw Error('Real external requests are forbidden in publisher tests');},ok=data=>new Response(JSON.stringify(data),{status:200});
let admin,db,created=false,config,ConfigValue,encrypt,models,service,worker,insights,migration,Content,Asset,User,UserType;
const roles={};let assetSequence=0,providerSequence=1000;
const reelSessions=new Map();
const binaryDirectory=fs.mkdtempSync(path.join(os.tmpdir(),'omni-publisher-binary-'));
const binaryBytes=Buffer.alloc(32,7),binaryHash=createHash('sha256').update(binaryBytes).digest('hex'),binaryPath=path.join(binaryDirectory,'approved.mp4');fs.writeFileSync(binaryPath,binaryBytes);
const req=(role='admin')=>({authContext:{id:roles[role].user.id,userTypeId:roles[role].role.id,roleSlug:role},headers:{origin:'https://publisher.invalid'}});
async function setConfig(values){for(const [key,value] of Object.entries(values)){const cipher=key.endsWith('_TOKEN')||key.endsWith('_SECRET')?encrypt(String(value)):null;await ConfigValue.upsert({key,value:cipher?null:typeof value==='string'?value:JSON.stringify(value),encryptedValue:cipher?.encryptedValue??null,encryptionIv:cipher?.iv??null,encryptionTag:cipher?.tag??null,updatedBy:1});}await config.refreshConfigCacheKeys(Object.keys(values));}
const fakeFile=async a=>({path:a.kind==='final_video'?binaryPath:'never-served',snapshot:{assetId:a.id,kind:a.kind,name:a.originalName,sourceFile:a.driveFileId,sourceVersion:'1',sourceHash:'a'.repeat(64),sha256:a.kind==='final_video'?binaryHash:'b'.repeat(64),mime:a.mimeType,bytes:Number(a.sizeBytes)},dispose:async()=>{}});
async function fixture(platform='instagram',video=false,actor='admin'){
  const c=await Content.create({title:'Synthetic publication '+(++assetSequence),idea:'Technical only',status:'ready',createdBy:roles.admin.user.id,readyAt:new Date()});
  const files=[];for(const kind of video?['final_video','raw_material','project_file']:['final_image'])files.push(await Asset.create({contentId:c.id,kind,originalName:kind+(video?'.mp4':'.jpg'),mimeType:kind==='final_image'?'image/jpeg':'video/mp4',sizeBytes:32,driveFileId:'synthetic-'+assetSequence+'-'+kind,webViewUrl:'https://drive.invalid/private'}));
  const input={id:randomUUID(),selection:{platform,assetIds:[files[0].id],caption:'OmniLodge technical test',publishAt:'now'}};
  const preview=await service.preparePublication(req(actor),c.id,input,{materialize:fakeFile});return {c,files,input,preview};
}
async function approve(f){return service.approvePublication(req(),f.preview.id,f.preview.digest,true);}
async function provider(url,init){
  const u=new URL(url),path=u.pathname;
  if(u.hostname==='rupload.facebook.com'){if(init.body){const chunks=[];for await(const chunk of init.body)chunks.push(chunk);assert.equal(createHash('sha256').update(Buffer.concat(chunks)).digest('hex'),binaryHash);assert.equal(init.headers.file_url,undefined);assert.equal(init.headers.file_size,String(binaryBytes.length));}const session=reelSessions.get(path.split('/').pop());if(session)session.uploaded=true;return ok({success:true});}
  const body=Object.fromEntries(new URLSearchParams(init?.body));
  if(init.method==='GET'){
    if(path.endsWith('publishing_limit'))return ok({data:[{quota_usage:0,config:{quota_total:100}}]});
    const id=path.split('/').pop(),reel=reelSessions.get(id);
    if(reel&&u.searchParams.get('fields')?.includes('status'))return ok({id,status:{video_status:reel.finished?'ready':reel.uploaded?'upload_complete':'uploading',uploading_phase:{status:reel.uploaded?'complete':'in_progress',bytes_transferred:reel.uploaded?32:0},processing_phase:{status:reel.finished?'complete':'not_started'},publishing_phase:{status:reel.finished?'complete':'not_started',...(reel.finished?{publish_status:'published'}:{})}}});
    if(u.searchParams.get('fields')?.includes('status'))return ok(u.hostname==='graph.threads.com'?{id:path.split('/').pop(),status:'FINISHED'}:{id:path.split('/').pop(),status_code:'FINISHED',status:{video_status:'ready'}});
    return ok({id,permalink:u.hostname==='graph.threads.com'?'https://www.threads.com/@synthetic/post/test':'https://www.instagram.com/p/synthetic/',permalink_url:'https://www.facebook.com/789/posts/'+id});
  }
  assert.ok(['graph.facebook.com','graph.threads.com','rupload.facebook.com'].includes(u.hostname));
  if(u.hostname==='rupload.facebook.com')return ok({success:true});
  if(body.upload_phase==='start'){const id=String(++providerSequence);reelSessions.set(id,{uploaded:false,finished:false,postId:null});return ok({video_id:id});}
  if(body.upload_phase==='finish'){const session=reelSessions.get(body.video_id);assert.ok(session?.uploaded,'Finish follows an acknowledged upload, before encoding starts');session.finished=true;session.postId=String(++providerSequence);return ok({success:true,post_id:session.postId});}
  return ok({id:body.attached_media?'789_'+(++providerSequence):String(++providerSequence)});
}
before(async()=>{
  assert.ok(['localhost','127.0.0.1','::1'].includes(conn.host),'Only loopback PostgreSQL is allowed');
  admin=new pg.Client({...conn,database:'postgres',connectionTimeoutMillis:15000});await admin.connect();assert.match(name,/^omni_publisher_[a-f0-9]{16}$/);await admin.query(`CREATE DATABASE "${name}"`);created=true;
  Object.assign(process.env,{DB_HOST:conn.host,DB_PORT:String(conn.port),DB_USER:conn.user,DB_PASSWORD:conn.password,DB_NAME:name,CONFIG_ENCRYPTION_KEY:'synthetic-publisher-only',OMNILODGE_WORKSPACE_WORKER:'true',DISABLE_OUTBOUND_MESSAGES:'false',DISABLE_OUTBOUND_EMAIL:'true',DISABLE_BACKGROUND_JOBS:'false'});globalThis.fetch=blocked;
  db=(await import('../src/config/database.ts')).default;await db.authenticate();User=(await import('../src/models/User.ts')).default;UserType=(await import('../src/models/UserType.ts')).default;await UserType.sync();await User.sync();
  for(const slug of ['admin','social-media','affiliate','manager']){const role=await UserType.create({slug,name:slug});const user=await User.create({username:'synthetic-'+slug,email:slug+'@publisher.invalid',firstName:'Synthetic',lastName:slug,password:'not-a-login-hash',approved:true,status:true,userTypeId:role.id});roles[slug]={role,user};}
  const m={};for(const key of ['Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ProductType','UserTypeProductType','AuditLog','ConfigKey','ConfigValue','ConfigHistory']){m[key]=(await import(`../src/models/${key}.ts`)).default;await m[key].sync();}
  (await import('../src/models/defineAssociations.ts')).defineAssociations();
  const page=await m.Page.create({slug:'social-media',name:'Social Media'}),module=await m.Module.create({slug:'social-media-content',name:'Planner',pageId:page.id});
  for(const key of ['view','update']){const a=await m.Action.create({key,name:key});for(const {role} of Object.values(roles))await m.RoleModulePermission.create({userTypeId:role.id,moduleId:module.id,actionId:a.id,allowed:true});}
  for(const {role} of Object.values(roles))await m.RolePagePermission.create({userTypeId:role.id,pageId:page.id,canView:true});
  config=await import('../src/services/configService.ts');ConfigValue=m.ConfigValue;await config.syncConfigDefinitions();encrypt=(await import('../src/services/configEncryptionService.ts')).encryptSecret;
  models=await import('../src/models/MetaApi.ts');for(const model of [models.MetaApiOperation,models.MetaApiResource,models.MetaApiState])await model.sync();
  await db.query('CREATE TABLE am_task_logs(id integer PRIMARY KEY)');Content=(await import('../src/models/SocialMediaContent.ts')).default;Asset=(await import('../src/models/SocialMediaContentAsset.ts')).default;await Content.sync();await Asset.sync();
  migration=await import('../src/migrations/202612290002-social-media-publications.ts');await migration.up({context:db.getQueryInterface()});await migration.down({context:db.getQueryInterface()});await migration.up({context:db.getQueryInterface()});
  service=await import('../src/services/socialPublisherService.ts');worker=await import('../src/services/socialPublisherWorker.ts');insights=await import('../src/services/socialPublisherInsights.ts');
  await setConfig({SOCIAL_PUBLISHER_ENABLED:true,SOCIAL_PUBLISHER_ORIGIN:'https://publisher.invalid',META_API_WRITES_ENABLED:true,META_API_APP_ID:'456',META_API_PAGE_ID:'789',META_API_INSTAGRAM_ACCOUNT_ID:'123',META_API_PAGE_ACCESS_TOKEN:pageToken,META_API_THREADS_ACCESS_TOKEN:threadsToken,META_API_ALLOWED_ASSETS:[]});
  await models.MetaApiState.upsert({id:'credential:threads',data:{valid:true,subjectId:'999',fingerprint:createHash('sha256').update(threadsToken).digest('hex')}});
});
after(async()=>{globalThis.fetch=blocked;assert.equal(path.dirname(path.resolve(binaryDirectory)),path.resolve(os.tmpdir()));assert.ok(path.basename(binaryDirectory).startsWith('omni-publisher-binary-'));fs.rmSync(binaryDirectory,{recursive:true,force:true});if(db)await db.close();if(created){assert.match(name,/^omni_publisher_[a-f0-9]{16}$/);await admin.query(`DROP DATABASE "${name}"`);}if(admin)await admin.end();});

test('previews are encrypted, immutable, idempotent and do not dispatch',async()=>{
  const f=await fixture();assert.equal(f.preview.status,'preview');assert.equal((await service.preparePublication(req(),f.c.id,f.input,{materialize:fakeFile})).id,f.preview.id);
  const [row]=await service.publisherRows('SELECT snapshot_cipher::text cipher FROM social_media_publications WHERE id=:id',{id:f.preview.id});assert.ok(!row.cipher.includes('technical test'));assert.ok(!JSON.stringify(f.preview).includes('synthetic-1-final'));
  await assert.rejects(service.preparePublication(req(),f.c.id,{...f.input,selection:{...f.input.selection,caption:'Changed'}},{materialize:fakeFile}),/different/);
  await assert.rejects(service.approvePublication(req(),f.preview.id,f.preview.digest,false),/Confirm/);
  await assert.rejects(migration.down({context:db.getQueryInterface()}),/history/);
  await service.cancelPublication(req(),f.preview.id,'Synthetic cleanup');
});
test('producer may prepare but not approve; external and scoped users stay denied',async()=>{
  const f=await fixture('instagram',false,'social-media');await assert.rejects(service.approvePublication(req('social-media'),f.preview.id,f.preview.digest,true),/cannot approve/);await service.cancelPublication(req('social-media'),f.preview.id,'Producer cancelled');
  await assert.rejects(service.publisherStatus(req('affiliate')),/cannot use/);
  const scoped=req();scoped.productTypeScope=[1];await assert.rejects(service.publisherStatus(scoped),/company-wide/);
  const wrongOrigin=req();wrongOrigin.headers.origin='https://wrong.invalid';await assert.rejects(service.preparePublication(wrongOrigin,1,{id:randomUUID(),selection:{}}),/origin/);
});
test('content edits, expired previews and changed accounts require fresh approval',async()=>{
  const f=await fixture();await f.c.update({platformCaption:'Changed after preview'});await assert.rejects(approve(f),/changed/);await service.cancelPublication(req(),f.preview.id,'Changed idea');
  const g=await fixture();await service.publisherRows("UPDATE social_media_publications SET created_at=now()-interval '10 days' WHERE id=:id RETURNING id",{id:g.preview.id});await assert.rejects(approve(g),/no longer/);await service.cancelPublication(req(),g.preview.id,'Expired');
  const h=await fixture();await setConfig({META_API_INSTAGRAM_ACCOUNT_ID:'124'});await assert.rejects(approve(h),/changed/);await setConfig({META_API_INSTAGRAM_ACCOUNT_ID:'123'});await service.cancelPublication(req(),h.preview.id,'Changed account');
});
test('concurrent schedulers publish Instagram once and preserve manual task credit',async()=>{
  const f=await fixture();await approve(f);let writes=0;const fetchImpl=async(u,i)=>{if(i.method==='POST')writes++;return provider(u,i);};
  await Promise.all([worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl}),worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl})]);
  const result=await service.getPublication(req(),f.preview.id);assert.equal(result.status,'published');assert.equal(writes,2);await f.c.reload();assert.match(f.c.platformLinks.instagram,/instagram.com/);assert.equal(f.c.status,'ready');assert.equal(f.c.publishedTaskLogId,null);
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl});assert.equal(writes,2);await assert.rejects(service.cancelPublication(req(),f.preview.id,'No'),/already/);
});
test('Threads, Facebook photos and Facebook Reel use their real platform workflows',async()=>{
  for(const [platform,video,expected] of [['threads',false,2],['facebook',false,2],['facebook',true,3]]){
    const f=await fixture(platform,video);await approve(f);const calls=[];
    await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:async(u,i)=>{calls.push({url:String(u),method:i.method,body:i.body instanceof URLSearchParams?Object.fromEntries(i.body):{}});return provider(u,i);}});
    const result=await service.getPublication(req(),f.preview.id);assert.equal(result.status,'published',result.error);assert.equal(calls.filter(c=>c.method==='POST').length,expected);
    if(video){assert.ok(calls.some(c=>new URL(c.url).hostname==='rupload.facebook.com'));assert.equal(calls.filter(c=>c.body.upload_phase==='finish').length,1);}
    if(platform==='threads')assert.ok(calls.some(c=>c.url.includes('/me/threads_publish')));
    await f.c.reload();assert.equal(f.c.platformLinks.instagram,undefined);assert.equal(f.c.publishedTaskLogId,null);
  }
});
test('uncertain provider outcomes never retry or become Cancelled; explicit review preserves Unknown',async()=>{
  const f=await fixture();await approve(f);let writes=0;
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:async()=>{writes++;throw Error('Synthetic disconnect');}});
  assert.equal((await service.getPublication(req(),f.preview.id)).status,'unknown');await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:provider});assert.equal(writes,1);
  await assert.rejects(service.cancelPublication(req(),f.preview.id,'No'),/uncertain/);
  const result=await service.reviewUncertainPublication(req(),f.preview.id,'Checked synthetic provider; possible duplicate acknowledged',true);assert.equal(result.status,'unknown');assert.ok(result.reviewedAt);
});
test('saved publish acknowledgement recovers a lost worker response without HTTP',async()=>{
  const f=await fixture();await approve(f);await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:provider});
  await service.publisherRows("UPDATE social_media_publications SET status='unknown',provider_media_id=NULL,published_at=NULL WHERE id=:id RETURNING id",{id:f.preview.id});
  const result=await service.getPublication(req(),f.preview.id);assert.equal(result.status,'published');assert.ok(result.mediaId);
});
test('disabled outbound, late jobs and revoked approvals cannot dispatch',async()=>{
  const f=await fixture();await approve(f);process.env.DISABLE_OUTBOUND_MESSAGES='true';await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:blocked});assert.equal((await service.getPublication(req(),f.preview.id)).status,'approved');process.env.DISABLE_OUTBOUND_MESSAGES='false';
  await service.publisherRows("UPDATE social_media_publications SET publish_at=now()-interval '2 hours' WHERE id=:id RETURNING id",{id:f.preview.id});await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:blocked});assert.equal((await service.getPublication(req(),f.preview.id)).status,'missed');
  const g=await fixture();await approve(g);await roles.admin.user.update({approved:false});await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:blocked});await roles.admin.user.update({approved:true});assert.equal((await service.getPublication(req(),g.preview.id)).status,'blocked');
});
test('public file keys expire and cannot expose raw assets or unpublished previews',async()=>{
  const f=await fixture();const job=await service.loadPublication(f.preview.id),snapshot=service.publisherSnapshot(job);
  await assert.rejects(service.publicationMedia(job.id,0,snapshot.mediaKey),/unavailable/);await approve(f);await assert.rejects(service.publicationMedia(job.id,0,'a'.repeat(64)),/unavailable/);
  await service.publisherRows("UPDATE social_media_publications SET media_expires_at=now()-interval '1 second' WHERE id=:id RETURNING id",{id:job.id});await assert.rejects(service.publicationMedia(job.id,0,snapshot.mediaKey),/unavailable/);await service.cancelPublication(req(),job.id,'Synthetic cleanup');
});
test('performance snapshots retain unavailable values and successful zeros distinctly',async()=>{
  const a=insights.publicationInsightMetrics({like_count:0},{data:[{name:'views',values:[{value:3}]}]});assert.equal(a.likes,0);assert.equal(a.views,3);assert.equal(a.reach,null);assert.equal(a.reactions,null);
  const f=insights.publicationInsightMetrics({reactions:{summary:{total_count:4}},comments:{summary:{total_count:2}}},null,'facebook');assert.equal(f.reactions,4);assert.equal(f.comments,2);assert.equal(f.likes,null);assert.equal(f.views,null);
});
test('a successful HTTP response without an actual resource ID remains uncertain and retains evidence',async()=>{
  const f=await fixture();await approve(f);let writes=0;await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:async()=>{writes++;return ok({success:true});}});
  const job=await service.loadPublication(f.preview.id);assert.equal(job.status,'unknown');assert.ok(job.provider_state.lastOutcomeEvidence);await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:blocked});assert.equal(writes,1);
});
test('insight refresh is read-only, cached, account-bound and keeps timestamped observations',async()=>{
  const f=await fixture();await approve(f);await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:provider});let reads=0;
  globalThis.fetch=async(u,i)=>{assert.equal(i.method,'GET');reads++;return String(u).includes('/insights')?ok({data:[{name:'views',values:[{value:12}]}]}):ok({id:(await service.loadPublication(f.preview.id)).provider_media_id,like_count:0,permalink:'https://www.instagram.com/p/synthetic/'});};
  try{
    const first=await insights.publicationInsights(req(),f.preview.id,true);assert.equal(first.rows.length,1);assert.equal(first.rows[0].metrics.views,12);assert.equal(first.rows[0].metrics.likes,0);assert.ok(first.rows[0].observedAt);
    const second=await insights.publicationInsights(req(),f.preview.id,true);assert.equal(second.cached,true);assert.equal(reads,2);
    await setConfig({META_API_INSTAGRAM_ACCOUNT_ID:'124'});await assert.rejects(insights.publicationInsights(req(),f.preview.id,true),/owns/);assert.equal(reads,2);
  }finally{await setConfig({META_API_INSTAGRAM_ACCOUNT_ID:'123'});globalThis.fetch=blocked;}
});
test('Reel uploads can target only discovered videos on the configured Page and never leak tokens to the file host',async()=>{
  const control=await import('../src/services/metaApiControlService.ts');
  const input={feature:'pages',credential:'page',method:'POST',assetId:'789',path:'7777/upload',presetId:'upload-reel-file',query:{},body:{file_url:'https://publisher.invalid/approved-video.mp4'},reason:'Synthetic upload boundary'};
  await assert.rejects(control.prepareMetaOperation(input,1),/Discover/);
  await models.MetaApiResource.upsert({host:'facebook',assetId:'789',resourceId:'7777',seenAt:new Date()});
  await assert.rejects(control.prepareMetaOperation({...input,body:{file_url:'http://publisher.invalid/file'}},1),/HTTPS/);
  await assert.rejects(control.prepareMetaOperation({...input,assetId:'123'},1),/Discover|owned Page/);
  const p=await control.prepareMetaOperation(input,1);let calls=0;
  const result=await control.executeMetaOperation(p.id,p.digest,1,{fetchImpl:async(u,i)=>{calls++;assert.equal(new URL(u).hostname,'rupload.facebook.com');assert.equal(new URL(u).search,'');assert.equal(i.headers.Authorization,'OAuth '+pageToken);assert.equal(i.headers.file_url,input.body.file_url);assert.equal(i.body,undefined);return ok({success:true});}});
  assert.equal(result.status,'completed');assert.equal(calls,1);
});

test('binary upload metadata cannot execute without its server-held approved file binding',async()=>{
  const control=await import('../src/services/metaApiControlService.ts');
  await models.MetaApiResource.upsert({host:'facebook',assetId:'789',resourceId:'7788',seenAt:new Date()});
  const input={feature:'pages',credential:'page',method:'POST',assetId:'789',path:'7788/upload',presetId:'upload-reel-file',query:{},body:{upload_mode:'binary',file_size:binaryBytes.length,file_sha256:binaryHash},reason:'Synthetic private upload binding'};
  const p=await control.prepareMetaOperation(input,1);let calls=0;
  await assert.rejects(control.executeMetaOperation(p.id,p.digest,1,{fetchImpl:blocked}),/approved Planner/);
  assert.equal((await control.getMetaOperation(p.id)).status,'prepared');
  await assert.rejects(control.executeMetaOperation(p.id,p.digest,1,{fetchImpl:blocked,reelFile:{path:binaryPath,bytes:binaryBytes.length,sha256:'c'.repeat(64)}}),/approved Planner/);
  const result=await control.executeMetaOperation(p.id,p.digest,1,{reelFile:{path:binaryPath,bytes:binaryBytes.length,sha256:binaryHash},fetchImpl:async(u,i)=>{calls++;return provider(u,i);}});
  assert.equal(result.status,'completed');assert.equal(calls,1);
  await assert.rejects(control.executeMetaOperation(p.id,p.digest,1,{fetchImpl:blocked}),/already been submitted/);
});

test('an interrupted binary transfer remains Unknown and the scheduler never uploads it again',async()=>{
  const f=await fixture('facebook',true);await approve(f);let uploads=0;
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:async(u,i)=>{
    if(new URL(u).hostname==='rupload.facebook.com'){uploads++;for await(const _chunk of i.body){break;}throw Error('Synthetic partial transfer');}
    return provider(u,i);
  }});
  const job=await service.loadPublication(f.preview.id);assert.equal(job.status,'unknown');assert.ok(job.provider_state.lastOutcomeEvidence);
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:blocked});assert.equal(uploads,1);
});

test('real Reel phases finalize upload once and wait for verified public publication before reporting Published',async()=>{
  const f=await fixture('facebook',true);await approve(f);let ready=false,writes=0,finishes=0;
  const fetchImpl=async(u,i)=>{
    const url=new URL(u),body=i.body instanceof URLSearchParams?Object.fromEntries(i.body):{};
    if(i.method==='POST')writes++;if(body.upload_phase==='finish')finishes++;
    const session=reelSessions.get(url.pathname.split('/').pop());
    if(i.method==='GET'&&session?.finished&&!ready)return ok({id:url.pathname.split('/').pop(),status:{video_status:'processing',uploading_phase:{status:'complete',bytes_transferred:32},processing_phase:{status:'in_progress'},publishing_phase:{status:'not_started'}}});
    return provider(u,i);
  };
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl});
  assert.equal(writes,3);assert.equal(finishes,1);
  assert.equal((await service.getPublication(req(),f.preview.id)).status,'processing','A successful finish ACK alone is not public publication');
  await service.publisherRows('UPDATE social_media_publications SET next_check_at=now() WHERE id=:id RETURNING id',{id:f.preview.id});
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl});assert.equal(writes,3);assert.equal(finishes,1);
  ready=true;await roles.admin.user.update({approved:false});
  await service.publisherRows('UPDATE social_media_publications SET next_check_at=now() WHERE id=:id RETURNING id',{id:f.preview.id});
  try{await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl});}finally{await roles.admin.user.update({approved:true});}
  const job=await service.loadPublication(f.preview.id);assert.equal(job.status,'published');assert.match(job.provider_media_id,/^789_\d+$/);assert.notEqual(job.provider_media_id,job.provider_state.results['reel-start'].id);assert.equal(writes,3);assert.equal(finishes,1);
  assert.equal(job.provider_state.reelPublished.postId,job.provider_media_id);
  await service.publisherRows("UPDATE social_media_publications SET status='unknown',provider_media_id=NULL,published_at=NULL WHERE id=:id RETURNING id",{id:job.id});
  assert.equal((await service.getPublication(req(),job.id)).mediaId,job.provider_media_id,'Saved public confirmation recovers locally without another HTTP action');
});

test('legacy finish ACK without post_id discovers the exact owned Page post and reads its metrics rather than the Video node',async()=>{
  await setConfig({SOCIAL_PUBLISHER_REEL_POST_LOOKUP_LIMIT:2});
  const f=await fixture('facebook',true);await approve(f);let videoId,postId;
  const fetchImpl=async(u,i)=>{
    const url=new URL(u),body=i.body instanceof URLSearchParams?Object.fromEntries(i.body):{};
    if(body.upload_phase==='start'){const r=await provider(u,i),data=await r.json();videoId=data.video_id;return ok(data);}
    if(body.upload_phase==='finish'){const r=await provider(u,i),data=await r.json();postId='789_'+data.post_id;return ok({success:true});}
    if(i.method==='GET'&&url.pathname.endsWith('/789/posts')){assert.equal(url.searchParams.get('limit'),'2','Saved lookup configuration applies without restart');return ok({data:[{id:'999_123',permalink_url:'https://www.facebook.com/reel/'+videoId+'/'},{id:postId,permalink_url:'https://www.facebook.com/reel/'+videoId+'/'}]});}
    return provider(u,i);
  };
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl});const job=await service.getPublication(req(),f.preview.id);assert.equal(job.status,'published');assert.equal(job.mediaId,postId);
  globalThis.fetch=async(u,i)=>{assert.equal(i.method,'GET');assert.ok(new URL(u).pathname.endsWith('/'+postId));return ok({id:postId,permalink_url:'https://www.facebook.com/reel/'+videoId+'/',comments:{summary:{total_count:0}},reactions:{summary:{total_count:0}}});};
  try{const result=await insights.publicationInsights(req(),job.id,true);assert.equal(result.rows[0].error,null);assert.equal(result.rows[0].metrics.reactions,0);assert.equal(result.rows[0].metrics.comments,0);assert.equal(result.rows[0].metrics.views,null);}finally{globalThis.fetch=blocked;await setConfig({SOCIAL_PUBLISHER_REEL_POST_LOOKUP_LIMIT:100});}
});

test('an uncertain finish is not repeated and cannot be locally reported as Published',async()=>{
  const f=await fixture('facebook',true);await approve(f);let finishes=0;
  const fetchImpl=async(u,i)=>{const body=i.body instanceof URLSearchParams?Object.fromEntries(i.body):{};if(body.upload_phase==='finish'){finishes++;throw Error('Synthetic finalization acknowledgement lost');}return provider(u,i);};
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl});assert.equal((await service.getPublication(req(),f.preview.id)).status,'unknown');assert.equal(finishes,1);
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:blocked});assert.equal(finishes,1);
});
test('ordered carousels keep owned child IDs and resume multi-pass processing without repeating children',async()=>{
  for(const platform of ['instagram','threads']){
    const f=await fixture(platform);await service.cancelPublication(req(),f.preview.id,'Prepare ordered carousel');const assets=[f.files[0]];
    for(let i=0;i<4;i++)assets.push(await Asset.create({contentId:f.c.id,kind:'final_image',originalName:'ordered-'+i+'.jpg',mimeType:'image/jpeg',sizeBytes:32,driveFileId:'ordered-'+f.c.id+'-'+i,webViewUrl:'https://drive.invalid/private'}));
    const preview=await service.preparePublication(req(),f.c.id,{id:randomUUID(),selection:{...f.input.selection,assetIds:assets.map(a=>a.id).reverse()}},{materialize:fakeFile});await service.approvePublication(req(),preview.id,preview.digest,true);
    const writes=[];const fetchImpl=async(u,i)=>{if(i.method==='POST')writes.push({path:new URL(u).pathname,body:i.body instanceof URLSearchParams?Object.fromEntries(i.body):{}});return provider(u,i);};
    await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl});assert.equal((await service.getPublication(req(),preview.id)).status,'processing');assert.equal(writes.length,4);
    await service.publisherRows('UPDATE social_media_publications SET next_check_at=now() WHERE id=:id RETURNING id',{id:preview.id});await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl});
    const job=await service.loadPublication(preview.id);assert.equal(job.status,'published');assert.equal(writes.length,7);assert.equal(writes.filter(w=>w.body.is_carousel_item==='true').length,5);
    const ordered=job.provider_state.results;assert.equal(writes.find(w=>w.body.media_type==='CAROUSEL').body.children,[0,1,2,3,4].map(i=>ordered['asset:'+i].id).join(','));
    assert.deepEqual(service.publisherSnapshot(job).selection.assetIds,assets.map(a=>a.id).reverse());
  }
});
test('revoking an approver cannot hide an orphaned uncertain provider action or make it retryable',async()=>{
  const f=await fixture();await approve(f);let writes=0;await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:async()=>{writes++;throw Error('Synthetic lost response');}});
  // Crash boundary: the operation outcome was durable, while its parent job
  // still had its old Processing state when the approver was revoked.
  await service.publisherRows("UPDATE social_media_publications SET status='processing',next_check_at=now() WHERE id=:id RETURNING id",{id:f.preview.id});await roles.admin.user.update({approved:false});
  await worker.processApprovedPublications({materializeUpload:fakeFile,fetchImpl:blocked});await roles.admin.user.update({approved:true});assert.equal((await service.getPublication(req(),f.preview.id)).status,'unknown');assert.equal(writes,1);
});
