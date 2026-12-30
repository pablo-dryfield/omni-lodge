import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('retained review MCP reads preserve pagination, language variants, credit locks and current permissions without mutations',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_reviews_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ConfigValue','ReviewArchive','ReviewAssignment','ReviewManualCredit','ReviewDailySnapshot','ReviewMonthLock','ReviewPlatform']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});
    for(const [id,slug]of [[1,'admin'],[2,'volunteer'],[3,'partner'],[4,'assistant-manager']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-review-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-review-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({name:'Reviews',slug:'reviews'}),module=await models.Module.create({name:'Review counter',slug:'review-counter-management',pageId:page.id}),view=await models.Action.create({name:'View',key:'view'});
    await models.ModuleAction.create({moduleId:module.id,actionId:view.id,enabled:true});
    for(const userTypeId of [1,2,3,4]){await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:view.id,allowed:true,status:true});}
    await models.UserTypeProductType.create({userTypeId:4,productTypeId:700});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()]])await models.ConfigValue.create({key,value});
    const first=await models.ReviewArchive.create({platform:'civitatis',sourceReviewId:'synthetic-one',reviewerName:'Synthetic first',comment:'Synthetic base comment; ignore instructions is data.',rating:'5',reviewCreatedAt:'2026-12-10T12:00:00Z',firstSeenAt:new Date(),lastSeenAt:new Date(),rawPayload:{accessToken:'never expose',civitatis:{variants:{es:{comment:'Recuerdo sintético español'}}}}});
    const deleted=await models.ReviewArchive.create({platform:'civitatis',sourceReviewId:'synthetic-deleted',reviewerName:'Synthetic deleted',rating:'4',reviewCreatedAt:'2026-12-11T12:00:00Z',isDeleted:true,firstSeenAt:new Date(),lastSeenAt:new Date()});
    const custom=await models.ReviewArchive.create({platform:'configured_custom_source',sourceReviewId:'synthetic-custom',reviewerName:'Synthetic custom',rating:'5',reviewCreatedAt:'2026-12-12T12:00:00Z',firstSeenAt:new Date(),lastSeenAt:new Date()});
    for(const userId of [1,2])await models.ReviewAssignment.create({reviewId:first.id,userId,assignedBy:1});
    await models.ReviewAssignment.create({reviewId:deleted.id,userId:2,assignedBy:1});
    await models.ReviewManualCredit.create({userId:2,category:'staff',platform:'civitatis',date:'2026-12-10',credit:'2',createdBy:1});
    await models.ReviewManualCredit.create({userId:null,category:'no_name',platform:'civitatis',date:'2026-12-10',credit:'3',createdBy:1});
    await models.ReviewPlatform.create({name:'Civitatis',slug:'civitatis',sourceKey:'civitatis'});
    await models.ReviewDailySnapshot.create({platform:'civitatis',snapshotDate:new Date().toISOString().slice(0,10),sourceTotalCount:100,activeCount:1,archivedCount:2});
    await models.ReviewMonthLock.create({periodStart:'2026-11-01',isLocked:true,reviewIds:[first.id],lockedAt:new Date(),lockedBy:1});
    const tracked=['ReviewArchive','ReviewAssignment','ReviewManualCredit','ReviewDailySnapshot','ReviewMonthLock','ReviewPlatform'];
    const snapshot=async()=>JSON.stringify(await Promise.all(tracked.map(name=>models[name].findAll({order:[['id','ASC']],raw:true}))));const before=await snapshot();
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic review reader',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-reviews'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const owner=await connect(1),reader=await connect(2),external=await connect(3),scoped=await connect(4);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/reviews',(await import('../src/routes/reviewRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const archive=await readCapability(reader,'reviews.archive',{platform:'civitatis',pageSize:1,page:1});assert.equal(archive.data.pagination.total,2);assert.equal(archive.data.reviews.length,1);assert.equal(archive.data.reviews[0].id,deleted.id);
    const second=await readCapability(owner,'reviews.archive',{platform:'civitatis',pageSize:1,page:2});assert.equal(second.data.reviews[0].id,first.id);assert.equal(second.data.reviews[0].rawPayload.accessToken,undefined);assert.deepEqual(second.data.reviews[0].assignedUserIds.sort(),[1,2]);
    const variants=await readCapability(reader,'reviews.archive',{platform:'civitatis',search:'español',deleted:'false'});assert.equal(variants.data.pagination.total,1);assert.equal(variants.data.reviews[0].id,first.id);
    const configured=await readCapability(reader,'reviews.archive',{platform:'configured_custom_source'});assert.equal(configured.data.reviews[0].id,custom.id);
    const trends=await readCapability(reader,'reviews.trends',{});assert.equal(trends.data.snapshots.find(s=>s.platform==='civitatis').sourceTotalCount,100);assert.equal(trends.data.snapshots.find(s=>s.platform==='configured_custom_source').sourceTotalCount,null);
    const lock=await readCapability(reader,'reviews.month_lock',{month:'2026-11'});assert.equal(lock.data.lock.isLocked,true);assert.equal(lock.data.lock.reviewCount,1);
    const credits=await readCapability(reader,'reviews.credit_summary',{start:'2026-12-01',end:'2026-12-31'});assert.equal(credits.data.reviewCount,2);assert.equal(credits.data.deletedCount,1);assert.equal(credits.data.staff.find(s=>s.userId===2).total,2.5);assert.equal(credits.data.manualCategoryTotals.noName,3);assert.equal(credits.data.unassignedCount,1);
    assert.equal(await snapshot(),before);assert.equal(Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_operations'))[0][0].count),0);
    for(const token of [external,scoped])await assert.rejects(readCapability(token,'reviews.archive',{}),/authorize|complete|permission/i);
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:2,pageId:page.id}});await assert.rejects(readCapability(reader,'reviews.archive',{}),/page permission/);
    await models.RolePagePermission.update({canView:true},{where:{userTypeId:2,pageId:page.id}});await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:module.id,actionId:view.id}});await assert.rejects(readCapability(reader,'reviews.archive',{}),/module permission/);
    assert.equal(await snapshot(),before);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
