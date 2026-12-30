import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('counter MCP snapshots and date lists preserve finalized empty counters without reports, waivers or attendance writes',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_counter_read_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    const names=['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','ConfigValue','RolePagePermission','Product','ProductType','Guest','Booking','Counter','PaymentMethod','Channel','Addon','ChannelProductPrice','ProductAddon','CounterChannelMetric','CounterUser','StaffFreeEntry','NightReport','AssistantManagerTaskTemplate','AssistantManagerTaskLog'];
    for(const name of names){const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});await sequelize.query('CREATE TABLE booking_merges(source_booking_id bigint PRIMARY KEY)');
    for(const [id,slug]of [[1,'admin'],[2,'volunteer'],[3,'partner'],[4,'assistant-manager']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-counter-read-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-counter-read-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({name:'Counters',slug:'counters'});for(const userTypeId of [1,2,3,4])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    await models.UserTypeProductType.create({userTypeId:4,productTypeId:700});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()]])await models.ConfigValue.create({key,value});
    const product=await models.Product.create({name:'Synthetic NYE',price:250,productTypeId:700,createdBy:1,storefrontConfig:{timeZone:'Europe/Warsaw'}});
    const early=await models.Counter.create({date:'2026-12-31',departureTime:'17:00',departureTimeZone:'Europe/Warsaw',userId:1,productId:product.id,status:'final',createdBy:1});
    const late=await models.Counter.create({date:'2026-12-31',departureTime:'19:30',departureTimeZone:'Europe/Warsaw',userId:1,productId:product.id,status:'reservations',createdBy:1});
    await models.Counter.create({date:'2026-12-30',userId:1,productId:product.id,status:'draft',createdBy:1});
    const method=await models.PaymentMethod.create({name:'Card'});
    const channel=await models.Channel.create({name:'OmniLodge',description:'Synthetic',apiKey:'synthetic-not-a-provider-key',apiSecret:'synthetic-not-a-provider-secret',paymentMethodId:method.id,createdBy:1});
    await models.CounterChannelMetric.create({counterId:late.id,channelId:channel.id,kind:'people',tallyType:'booked',period:'before_cutoff',qty:5});
    await models.CounterUser.create({counterId:late.id,userId:2,role:'guide',createdBy:1});
    const business=['Counter','CounterChannelMetric','CounterUser','NightReport','Booking','AssistantManagerTaskLog','StaffFreeEntry'];
    const snapshot=async()=>JSON.stringify(await Promise.all(business.map(name=>models[name].findAll({order:[['id','ASC']],raw:true}))));const before=await snapshot();
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic counter read client',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-counter-read'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens=[];for(let i=1;i<=4;i++)tokens.push(await connect(i));
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/counters',(await import('../src/routes/counterRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const list=await readCapability(tokens[1],'counters.list',{date:'2026-12-31'});assert.equal(list.data[0].data.length,2);assert.deepEqual(list.data[0].data.map(c=>c.departureTime).sort(),['17:00','19:30']);
    const empty=await readCapability(tokens[1],'counters.snapshot',{counterId:Number(early.id)});assert.equal(empty.data.counter.status,'final');assert.equal(empty.data.counter.notes,null);assert.equal(empty.data.derivedSummary.totals.people.attended,0);
    const filled=await readCapability(tokens[0],'counters.snapshot',{counterId:Number(late.id)});assert.equal(filled.data.counter.departureTime,'19:30');assert.equal(filled.data.staff[0].userId,2);assert.equal(filled.data.metrics.find(m=>m.kind==='people'&&m.tallyType==='booked'&&m.period==='before_cutoff').qty,5);
    const details=await readCapability(tokens[0],'counters.details',{counterId:Number(early.id)});assert.equal(details.data[0].data.status,'final');
    assert.equal(await snapshot(),before);assert.equal(await models.NightReport.count(),0);assert.equal(Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_operations'))[0][0].count),0);
    for(const token of tokens.slice(2))for(const [name,input]of [['counters.list',{date:'2026-12-31'}],['counters.snapshot',{counterId:Number(early.id)}]])await assert.rejects(readCapability(token,name,input),/authorize|permission/);
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:2,pageId:page.id}});await assert.rejects(readCapability(tokens[1],'counters.snapshot',{counterId:Number(early.id)}),/page permission/);
    await assert.rejects(readCapability(tokens[0],'counters.list',{date:'2026-02-29'}),/Invalid capability input/);
    await assert.rejects(readCapability(tokens[0],'counters.snapshot',{counterId:999999}),/authorize|complete/);
    assert.equal(await snapshot(),before);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
