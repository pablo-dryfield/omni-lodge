/** Actual PostgreSQL migrations and archive/credit handlers; synthetic data only. */
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import fs from 'node:fs';
import {before,after,test} from 'node:test';
import dotenv from 'dotenv';
import pg from 'pg';

const supplied=process.env.WORKSPACE_TEST_ADMIN_URL;
const local=!supplied&&fs.existsSync('.env.dev')?dotenv.parse(fs.readFileSync('.env.dev')):{};
const url=supplied?new URL(supplied):null;
const connection=url?{host:url.hostname.replace(/^\[|\]$/g,''),port:Number(url.port||5432),user:decodeURIComponent(url.username),password:decodeURIComponent(url.password)}
  :{host:local.DB_HOST,port:Number(local.DB_PORT||5432),user:local.DB_USER,password:local.DB_PASSWORD};
const name=`omni_civitatis_test_${randomBytes(8).toString('hex')}`;
let admin,db,sync,handlers,Archive,Assignment,Run,Snapshot,ConfigKey,ConfigValue,created=false;
const review=(id,comment='Comentario original')=>({id,name:`Synthetic ${id}`,date:'2026-12-15',rating:5,originalLanguage:'es',originalComment:comment,variants:{
  es:{comment,url:'https://www.civitatis.com/es/cracovia/pub-crawl-cracovia/'},
  en:{comment:'Wonderful synthetic evening',url:'https://www.civitatis.com/en/krakow/pub-crawl/'},
}});
const source=(reviews=[review('81001'),review('81002')])=>async()=>({provider:'civitatis',observedAt:new Date().toISOString(),partial:true,
  sources:[{url:'https://www.civitatis.com/en/krakow/pub-crawl/'}],reviews});
async function invoke(handler,{body={},query={},params={}}={}){
  const res={code:200,status(code){this.code=code;return this;},json(data){this.data=data;return this;}};
  await handler({body,query,params,authContext:{id:1,roleSlug:'admin'}},res);return res;
}
before(async()=>{
  assert.ok(['localhost','127.0.0.1','::1'].includes(connection.host),'Civitatis tests require loopback PostgreSQL');
  admin=new pg.Client({...connection,database:'postgres',connectionTimeoutMillis:10000});await admin.connect();
  assert.match(name,/^omni_civitatis_test_[a-f0-9]{16}$/);await admin.query(`CREATE DATABASE "${name}"`);created=true;
  Object.assign(process.env,{DB_HOST:connection.host,DB_PORT:String(connection.port),DB_USER:connection.user,DB_PASSWORD:connection.password,DB_NAME:name,
    OMNILODGE_WORKSPACE_WORKER:'true',DISABLE_OUTBOUND_MESSAGES:'true',DISABLE_OUTBOUND_EMAIL:'true',DISABLE_BACKGROUND_JOBS:'true'});
  db=(await import('../src/config/database.ts')).default;await db.authenticate();
  (await import('../src/models/defineAssociations.ts')).defineAssociations();
  await db.query(`CREATE TABLE users(id integer PRIMARY KEY,"firstName" text,"lastName" text,username text);
    INSERT INTO users VALUES(1,'Synthetic','Admin','admin'),(2,'Guide','A','guide-a'),(3,'Guide','B','guide-b')`);
  for(const file of ['202608030001-review-archive','202608030003-review-daily-snapshots','202608030004-review-archive-flags',
    '202608030005-review-manual-credit-categories','202608100001-review-month-locks','202608100002-review-credit-month']){
    await (await import(`../src/migrations/${file}.ts`)).up({context:db.getQueryInterface()});
  }
  for(const model of ['AuditLog','ConfigKey','ConfigValue','ReviewPlatform'])await (await import(`../src/models/${model}.ts`)).default.sync();
  Archive=(await import('../src/models/ReviewArchive.ts')).default;Assignment=(await import('../src/models/ReviewAssignment.ts')).default;
  Run=(await import('../src/models/ReviewSyncRun.ts')).default;Snapshot=(await import('../src/models/ReviewDailySnapshot.ts')).default;
  ConfigKey=(await import('../src/models/ConfigKey.ts')).default;ConfigValue=(await import('../src/models/ConfigValue.ts')).default;
  await (await import('../src/models/ReviewPlatform.ts')).default.create({name:'Civitatis',slug:'civitatis',sourceKey:'civitatis',isActive:true});
  sync=(await import('../src/services/civitatisReviewArchiveService.ts')).syncCivitatisReviewArchive;
  handlers=await import('../src/controllers/reviewArchiveController.ts');
});
after(async()=>{
  if(db)await db.close();
  if(created){assert.match(name,/^omni_civitatis_test_[a-f0-9]{16}$/);await admin.query(`DROP DATABASE "${name}"`);}
  if(admin)await admin.end();
});

test('concurrent verified syncs deduplicate native IDs and keep translated versions on one row',async()=>{
  const runs=await Promise.all([sync(1,source()),sync(1,source()),sync(1,source())]);
  assert.equal(await Archive.count(),2);assert.equal(await Snapshot.count(),1);
  assert.equal(runs.reduce((sum,r)=>sum+r.inserted,0),2);
  const row=await Archive.findOne({where:{sourceReviewId:'81001'}});
  assert.equal(row.rawPayload.civitatis.variants.en.comment,'Wonderful synthetic evening');
  assert.equal(row.rawPayload.sourceDatePrecision,'day');
  assert.equal(row.creditMonth,null);assert.equal(runs.every(r=>r.deleted===0&&r.partial),true);
});
test('shared assignments, flags and credit month survive refresh; absent reviews stay active',async()=>{
  const row=await Archive.findOne({where:{sourceReviewId:'81001'}}),firstSeen=row.firstSeenAt.getTime();
  const assigned=await invoke(handlers.replaceReviewAssignments,{params:{id:row.id},body:{userIds:[2,3]}});
  assert.equal(assigned.code,200);assert.equal(assigned.data.creditPerUser,.5);
  const moved=await invoke(handlers.updateReviewCreditMonth,{params:{id:row.id},body:{creditMonth:'2027-01'}});assert.equal(moved.code,200);
  await invoke(handlers.updateReviewFlags,{params:{id:row.id},body:{isNoName:true,isBadReview:true}});
  await sync(1,source([review('81001','Comentario actualizado')]));await row.reload();
  assert.equal(row.comment,'Comentario actualizado');assert.equal(row.creditMonth,'2027-01-01');
  assert.equal(row.isNoName,true);assert.equal(row.isBadReview,true);assert.equal(row.firstSeenAt.getTime(),firstSeen);
  assert.equal(await Archive.count({where:{isDeleted:false}}),2);assert.equal(await Assignment.count(),2);
  const summary=await invoke(handlers.getReviewCreditSummary,{query:{start:'2027-01-01',end:'2027-01-31'}});
  assert.equal(summary.code,200);assert.equal(summary.data.staff.length,2);
  for(const staff of summary.data.staff){assert.equal(staff.total,.5);assert.equal(staff.platforms[0].platform,'civitatis');}
});
test('archive searches persisted translations in PostgreSQL and exposes normal credits',async()=>{
  const result=await invoke(handlers.listArchivedReviews,{query:{platform:'civitatis',search:'WONDERFUL',deleted:'false'}});
  assert.equal(result.code,200);assert.equal(result.data.pagination.total,2);
  const assigned=result.data.reviews.find(r=>r.sourceReviewId==='81001');
  assert.equal(assigned.credit,.5);assert.deepEqual(assigned.assignedUserIds.sort(),[2,3]);
});
test('a provider outage records failure while retaining archived rows and assignments',async()=>{
  await assert.rejects(sync(1,async()=>{throw new Error('Synthetic source unavailable');}),/Synthetic source unavailable/);
  assert.equal(await Archive.count(),2);assert.equal(await Assignment.count(),2);
  assert.equal((await Run.findOne({order:[['id','DESC']]})).status,'failed');
});
test('database failure rolls back new reviews, snapshot and audit together',async()=>{
  await db.query(`CREATE FUNCTION reject_synthetic_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic snapshot failure'; END $$;
    CREATE TRIGGER reject_synthetic_snapshot BEFORE INSERT OR UPDATE ON review_daily_snapshots FOR EACH ROW EXECUTE FUNCTION reject_synthetic_snapshot()`);
  try{await assert.rejects(sync(1,source([review('81003')])),/synthetic snapshot failure/);}
  finally{await db.query('DROP TRIGGER reject_synthetic_snapshot ON review_daily_snapshots; DROP FUNCTION reject_synthetic_snapshot()');}
  assert.equal(await Archive.count(),2);assert.equal(await Assignment.count(),2);assert.equal(await Snapshot.count(),1);
  assert.equal((await Run.findOne({order:[['id','DESC']]})).status,'failed');
});
test('month locks still reject reassignment and live Control Panel pause stops sync',async()=>{
  const row=await Archive.findOne({where:{sourceReviewId:'81001'}});
  await db.query("INSERT INTO review_month_locks(period_start,is_locked,review_ids,created_at,updated_at) VALUES('2027-01-01',true,'[]',now(),now())");
  const locked=await invoke(handlers.replaceReviewAssignments,{params:{id:row.id},body:{userIds:[2]}});
  assert.equal(locked.code,400);assert.equal(await Assignment.count(),2);
  const key='CIVITATIS_REVIEW_ARCHIVE_SYNC_ENABLED';await ConfigKey.create({key,label:'Synthetic switch',valueType:'boolean'});
  await ConfigValue.create({key,value:'false',updatedBy:1});
  let fetched=false;await assert.rejects(sync(1,async()=>{fetched=true;return source()();}),/disabled in Control Panel/);assert.equal(fetched,false);
});
