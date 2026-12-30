import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('Channel and Venue Numbers MCP retain native reports, filters and permissions without ledger or business writes',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_channel_read_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','ConfigValue','RolePagePermission','Product','ProductType','Counter','CounterProduct','PaymentMethod','Channel','Addon','ProductAddon','CounterChannelMetric','ChannelCashCollectionLog','NightReport','NightReportVenue','Venue','VenueCompensationCollectionLog','VenueCompensationLedger']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    for(const name of ['FinanceAccount','FinanceCategory','FinanceClient','FinanceVendor']){const model=(await import(`../src/finance/models/${name}.ts`)).default;models[name]=model;await model.sync({withoutForeignKeyConstraints:true});}
    await up({context:sequelize.getQueryInterface()});
    for(const [id,slug]of [[1,'admin'],[2,'volunteer'],[3,'partner'],[4,'assistant-manager']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-channel-read-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-channel-read-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await models.UserTypeProductType.create({userTypeId:4,productTypeId:700});const page=await models.Page.create({slug:'channel-numbers',name:'Synthetic Channel Numbers'});
    for(const userTypeId of [1,2,3,4])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    const venuePage=await models.Page.create({slug:'venue-numbers',name:'Synthetic Venue Numbers'});for(const userTypeId of [1,2,3,4])await models.RolePagePermission.create({userTypeId,pageId:venuePage.id,canView:true,status:true});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()]])await models.ConfigValue.create({key,value});
    await models.ProductType.create({id:700,name:'Synthetic Main Product',createdBy:1});const product=await models.Product.create({name:'Synthetic Crawl',price:120,productTypeId:700,createdBy:1});
    const method=await models.PaymentMethod.create({name:'Card'});const channel=await models.Channel.create({name:'OmniLodge',description:'Synthetic',apiKey:'synthetic-private-key',apiSecret:'synthetic-private-secret',paymentMethodId:method.id,createdBy:1});
    const photo=await models.Addon.create({name:'Photos'});await models.ProductAddon.create({productId:product.id,addonId:photo.id});
    const counters=[];
    for(const [date,productId,booked,attended]of [['2026-12-31',product.id,5,4],['2025-12-31',product.id,10,8],['2026-06-05',product.id,3,3],['2026-12-30',null,2,1]]){
      const counter=await models.Counter.create({date,userId:1,productId,status:'final',createdBy:1});counters.push(counter);
      for(const [tallyType,qty]of [['booked',booked],['attended',attended]])await models.CounterChannelMetric.create({counterId:counter.id,channelId:channel.id,kind:'people',tallyType,period:tallyType==='booked'?'before_cutoff':null,qty});
    }
    for(const tallyType of ['booked','attended'])await models.CounterChannelMetric.create({counterId:counters[0].id,channelId:channel.id,kind:'addon',addonId:photo.id,tallyType,period:tallyType==='booked'?'before_cutoff':null,qty:2});
    const venue=await models.Venue.create({name:'Synthetic Club'});
    for(const counter of counters){const report=await models.NightReport.create({counterId:counter.id,leaderId:1,activityDate:counter.date,status:'submitted',createdBy:1});await models.NightReportVenue.create({reportId:report.id,orderIndex:1,venueId:venue.id,venueName:venue.name,totalPeople:5,normalCount:5,direction:'receivable',payoutAmount:50,currencyCode:'PLN'});}
    await models.VenueCompensationLedger.create({venueId:venue.id,direction:'receivable',rangeStart:'2026-11-01',rangeEnd:'2026-11-30',currencyCode:'PLN',closingBalanceMinor:1000});
    const savedLedger=await models.VenueCompensationLedger.create({venueId:venue.id,direction:'receivable',rangeStart:'2026-12-01',rangeEnd:'2026-12-31',currencyCode:'PLN',dueAmountMinor:12345,closingBalanceMinor:12345});
    const business=['Counter','CounterProduct','CounterChannelMetric','ChannelCashCollectionLog','FinanceAccount','FinanceCategory','FinanceClient','FinanceVendor','NightReport','NightReportVenue','VenueCompensationCollectionLog','VenueCompensationLedger'];
    const snapshot=async()=>JSON.stringify(await Promise.all(business.map(name=>models[name].findAll({order:[['id','ASC']],raw:true}))));const before=await snapshot();
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic channel report client',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-channel-read'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens=[];for(let i=1;i<=4;i++)tokens.push(await connect(i));
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/channelNumbers',(await import('../src/routes/channelNumbersRoutes.ts')).default);
    app.use('/api/venueNumbers',(await import('../src/routes/venueNumbersRoutes.ts')).default);
    app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');const range={startDate:'2026-12-01',endDate:'2026-12-31'};
    const summary=await readCapability(tokens[1],'channel_numbers.summary',range);assert.equal(summary.data.startDate,range.startDate);assert.equal(summary.data.endDate,range.endDate);assert.equal(summary.data.totals.normal,5);assert.equal(summary.data.totals.normalNonShow,2);assert.equal(summary.data.totals.total,7);
    const photoKey=summary.data.addons.find(a=>a.addonId===photo.id)?.key;assert.ok(photoKey);assert.equal(summary.data.totals.addons[photoKey],2);
    const report=await readCapability(tokens[0],'channel_numbers.report',range);assert.deepEqual(report.data.summary,summary.data);assert.equal(report.data.finance,undefined);assert.equal(report.data.trend.currentYear,2026);assert.equal(report.data.trend.previousYear,2025);assert.equal(report.data.trend.current.startDate,'2026-01-01');assert.ok(report.data.trend.current.entries.some(e=>e.counterDate==='2026-06-05'));assert.ok(report.data.trend.previous.entries.some(e=>e.counterDate==='2025-12-31'));assert.equal(JSON.stringify(report).includes('synthetic-private'),false);
    const normal=await readCapability(tokens[0],'channel_numbers.details',{...range,metric:'normal',channelId:channel.id,productId:product.id});assert.equal(normal.data.entries.length,1);assert.equal(normal.data.totals.value,4);
    const unassigned=await readCapability(tokens[0],'channel_numbers.details',{...range,metric:'nonShow',productId:null});assert.equal(unassigned.data.entries.length,1);assert.equal(unassigned.data.entries[0].counterId,counters[3].id);assert.equal(unassigned.data.totals.value,1);
    const photos=await readCapability(tokens[0],'channel_numbers.details',{...range,metric:'addon',addonKey:photoKey});assert.equal(photos.data.totals.value,2);
    const venueSummary=await readCapability(tokens[0],'venue_numbers.summary',range);assert.deepEqual(venueSummary.data[0].data.range,{startDate:range.startDate,endDate:range.endDate});assert.equal(venueSummary.data[0].data.venues[0].receivable,100);assert.equal(venueSummary.data[0].data.venues[0].daily.length,2);assert.equal(venueSummary.data[0].data.venues[0].receivableLedger.opening,10);assert.equal(venueSummary.data[0].data.venues[0].receivableLedger.closing,110);assert.equal(await models.VenueCompensationLedger.count(),2);await savedLedger.reload();assert.equal(savedLedger.closingBalanceMinor,12345);
    const reports=await readCapability(tokens[1],'venue_numbers.night_reports',{from:range.startDate,to:range.endDate,status:'submitted'});assert.equal(reports.data.nightReports[0].data.length,2);assert.ok(reports.data.nightReports[0].data.every(r=>r.activityDate>='2026-12-01'&&r.activityDate<='2026-12-31'));assert.equal(reports.data.finance,undefined);assert.equal(reports.data.counters,undefined);
    const oneReport=await readCapability(tokens[0],'venue_numbers.night_reports',{from:range.startDate,to:range.endDate,counterId:counters[0].id,leaderId:1});assert.equal(oneReport.data.nightReports[0].data.length,1);assert.equal(oneReport.data.nightReports[0].data[0].counterId,counters[0].id);
    for(const token of tokens.slice(2))for(const [name,input]of [['channel_numbers.summary',range],['channel_numbers.report',range],['channel_numbers.details',{...range,metric:'normal'}]])await assert.rejects(readCapability(token,name,input),/authorize|permission/);
    for(const token of tokens.slice(2))for(const [name,input]of [['venue_numbers.summary',range],['venue_numbers.night_reports',{from:range.startDate,to:range.endDate}]])await assert.rejects(readCapability(token,name,input),/authorize|permission/);
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:2,pageId:page.id}});await assert.rejects(readCapability(tokens[1],'channel_numbers.summary',range),/page permission/);
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:2,pageId:venuePage.id}});await assert.rejects(readCapability(tokens[1],'venue_numbers.night_reports',{from:range.startDate,to:range.endDate}),/page permission/);
    assert.equal(await snapshot(),before);assert.equal(Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_operations'))[0][0].count),0);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
