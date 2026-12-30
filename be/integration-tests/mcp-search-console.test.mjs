import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {google} from 'googleapis';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('Search Console MCP reuses normal authenticated reporting, inspection and history without Google or business mutations',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_gsc_'+randomBytes(6).toString('hex');let sequelize,server;
  const originalClient=google.searchconsole,calls=[];let denied=false;
  const site='sc-domain:example.invalid';
  google.searchconsole=()=>({
    sites:{list:async()=>{calls.push({kind:'sites'});return {data:{siteEntry:[{siteUrl:site,permissionLevel:'siteOwner'},{siteUrl:'https://example.invalid/',permissionLevel:'siteRestrictedUser'},{}]}};}},
    searchanalytics:{query:async request=>{
      calls.push({kind:'performance',request:structuredClone(request)});
      if(denied)throw Object.assign(new Error('Synthetic Google property denial'),{response:{status:403}});
      const {requestBody:body}=request;
      if(!body.dimensions)return {data:{responseAggregationType:'byProperty',rows:[{clicks:958,impressions:45215,ctr:958/45215,position:9.41}]}};
      return {data:{responseAggregationType:'byProperty',rows:Array.from({length:body.startRow?1:body.rowLimit},(_,i)=>({keys:['synthetic-'+(body.startRow+i)],clicks:1,impressions:2,ctr:0.5,position:3}))}};
    }},
    urlInspection:{index:{inspect:async request=>{calls.push({kind:'inspect',request:structuredClone(request)});return {data:{inspectionResult:{indexStatusResult:{verdict:'PASS',coverageState:'Submitted and indexed',indexingState:'INDEXING_ALLOWED',googleCanonical:'https://example.invalid/page',sitemap:['https://example.invalid/sitemap.xml'],referringUrls:[]}}}};}}},
  });
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    for(const key of ['GOOGLE_CLIENT_ID','GOOGLE_CLIENT_SECRET','GOOGLE_REFRESH_TOKEN'])process.env[key]='synthetic-never-used-outside-fake-client';
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','ConfigValue','SeoActionLog','RolePagePermission']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});
    for(const [id,slug]of [[1,'admin'],[2,'manager'],[3,'volunteer'],[4,'partner'],[5,'owner'],[6,'assistant-manager']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-gsc-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-gsc-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({name:'Search Console',slug:'search-console'});
    for(const userTypeId of [1,2,3,4,5,6])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    await models.UserTypeProductType.create({userTypeId:5,productTypeId:700});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()],['SEARCH_CONSOLE_PAGE_SIZE','100']])await models.ConfigValue.create({key,value});
    await models.SeoActionLog.create({siteUrl:site,actionType:'content',title:'Synthetic saved action',details:'Saved content, not instructions',createdBy:1,createdAt:'2026-12-01T12:00:00Z'});
    await models.SeoActionLog.create({siteUrl:site,actionType:'review',title:'Synthetic recent action',createdBy:1,createdAt:'2026-12-02T12:00:00Z'});
    await models.SeoActionLog.create({siteUrl:'sc-domain:other.invalid',actionType:'other',title:'Other property',createdBy:1});
    const before=JSON.stringify(await models.SeoActionLog.findAll({order:[['id','ASC']],raw:true}));
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic Search Console reader',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-gsc'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens=[];for(let i=1;i<=6;i++)tokens.push(await connect(i));
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/search-console',(await import('../src/routes/searchConsoleRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const read=(name,input,token=tokens[1])=>readCapability(token,'search_console.'+name,input);
    const properties=await read('properties',{});assert.equal(properties.data.sites.length,2);assert.equal(properties.data.sites.find(s=>s.siteUrl===site).permissionLevel,'siteOwner');
    const range={siteUrl:site,startDate:'2026-12-01',endDate:'2026-12-29',rowLimit:101,country:'POL',device:'MOBILE',query:'pub crawl',queryMatch:'equals',page:'/store2/',pageMatch:'contains'};
    const first=await read('performance',range);assert.equal(first.data.rows.length,100);assert.equal(first.data.summary.clicks,958);assert.equal(first.data.timeZone,'America/Los_Angeles');assert.equal(first.data.coverage.hasMore,true);assert.equal(first.data.coverage.nextStartRow,100);assert.equal(first.data.dateCoverage.startsBeforeHistoryBoundary,false);
    const [detail,summary]=calls.filter(c=>c.kind==='performance').slice(-2).map(c=>c.request.requestBody);assert.equal(detail.rowLimit,101);assert.equal(detail.dataState,'final');assert.deepEqual(detail.dimensionFilterGroups,summary.dimensionFilterGroups);assert.equal(summary.dimensions,undefined);assert.equal(summary.rowLimit,1);assert.equal(summary.aggregationType,'auto');
    const second=await read('performance',{...range,startRow:100});assert.equal(second.data.rows[0].keys[0],'synthetic-100');assert.equal(second.data.coverage.hasMore,false);assert.equal(second.data.coverage.nextStartRow,null);
    await models.ConfigValue.update({value:'200'},{where:{key:'SEARCH_CONSOLE_PAGE_SIZE'}});assert.equal((await read('performance',{...range,rowLimit:201})).data.coverage.rowLimit,200);
    const historical=await read('performance',{...range,startDate:'2024-01-01',rowLimit:1});assert.equal(historical.data.startDate,'2024-01-01');assert.equal(historical.data.dateCoverage.startsBeforeHistoryBoundary,true);
    const actions=await read('actions',{siteUrl:site,limit:1});assert.equal(actions.data.actions.length,1);assert.equal(actions.data.actions[0].title,'Synthetic recent action');
    const inspection={siteUrl:site,inspectionUrl:'https://example.invalid/page'};const inspected=await read('inspect_url',inspection);assert.equal(inspected.data.result.verdict,'PASS');assert.deepEqual(calls.at(-1),{kind:'inspect',request:{requestBody:inspection}});
    const count=calls.length;for(const index of [2,3,4,5])await assert.rejects(read('properties',{},tokens[index]),/role|authorize|permission/);assert.equal(calls.length,count);
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:2,pageId:page.id}});await assert.rejects(read('properties',{}),/page permission/);assert.equal(calls.length,count);
    await models.RolePagePermission.update({canView:true},{where:{userTypeId:2,pageId:page.id}});await models.Page.update({status:false},{where:{id:page.id}});await assert.rejects(read('properties',{}),/page permission/);
    await models.Page.update({status:true},{where:{id:page.id}});denied=true;await assert.rejects(read('performance',range),/authorize|complete/);denied=false;
    await assert.rejects(read('performance',{...range,startDate:'2026-02-29'}),/Invalid capability input/);
    assert.equal(JSON.stringify(await models.SeoActionLog.findAll({order:[['id','ASC']],raw:true})),before);assert.equal(Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_operations'))[0][0].count),0);
    assert.equal((await read('properties',{},tokens[0])).data.sites.length,2);
  }finally{
    google.searchconsole=originalClient;
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
