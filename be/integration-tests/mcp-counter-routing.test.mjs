import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';
import {up as routingUp} from '../src/migrations/202612300001-event-routing.ts';

test('reviewed counter routes retain shared capacity, manager confirmation and atomic lost-response receipts',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_routes_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','RolePagePermission','RoleModulePermission','ConfigValue','Product','ProductType','Guest','Booking','Counter']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    const qi=sequelize.getQueryInterface();await up({context:qi});await receiptsUp({context:qi});await routingUp({context:qi});
    await sequelize.query('CREATE TABLE booking_merges(source_booking_id bigint PRIMARY KEY)');
    for(const [id,slug]of [[1,'admin'],[2,'volunteer'],[3,'assistant-manager']]){
      await models.UserType.create({id,slug,name:slug,status:true});
      await models.User.create({id,username:'synthetic-routing-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-routing-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({name:'Synthetic Counters',slug:'counters'});
    for(const userTypeId of [1,2,3])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    await models.UserTypeProductType.create({userTypeId:3,productTypeId:700});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()]])await models.ConfigValue.create({key,value});
    const product=await models.Product.create({name:'Synthetic NYE',price:250,productTypeId:700,createdBy:1,storefrontConfig:{timeZone:'Europe/Warsaw'}});
    const counter=await models.Counter.create({date:'2026-12-31',departureTime:'19:30',departureTimeZone:'Europe/Warsaw',userId:1,productId:product.id,status:'reservations',createdBy:1});
    const early=await models.Booking.create({platform:'direct',platformBookingId:'SYN-EARLY',productId:product.id,experienceDate:'2026-12-31',experienceStartAt:'2026-12-31T16:00:00Z',partySizeTotal:14,status:'confirmed',paymentStatus:'paid'});
    const late=await models.Booking.create({platform:'direct',platformBookingId:'SYN-LATE',productId:product.id,experienceDate:'2026-12-31',experienceStartAt:'2026-12-31T18:30:00Z',partySizeTotal:136,status:'confirmed',paymentStatus:'paid'});
    const overflow=await models.Booking.create({platform:'direct',platformBookingId:'SYN-OVERFLOW',productId:product.id,experienceDate:'2026-12-31',experienceStartAt:'2026-12-31T18:30:00Z',partySizeTotal:2,status:'confirmed',paymentStatus:'paid'});
    const rule={id:'synthetic-routing',enabled:true,date:'2026-12-31',productIds:[product.id],timeZone:'Europe/Warsaw',departures:['17:00','19:30'],departureRoutes:{'17:00':'coco'},routes:[
      {key:'coco',name:'Coco',capacity:150,colours:{'17:00':{name:'Neon Blue',hex:'#00BFFF'},'19:30':{name:'Yellow',hex:'#FFEB00'}}},
      {key:'aura',name:'Aura',capacity:null,colours:{'19:30':{name:'Pink',hex:'#FF4FA3'}}},
    ]};
    await models.ConfigValue.create({key:'EVENT_ROUTING_RULES',value:JSON.stringify([rule])});
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic wristband client',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-routing'],token_endpoint_auth_method:'none'});
    const resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;
      await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read','app:write']},{setHeader(){},redirect(url){redirect=url;}});
      const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);
      return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const owner=await connect(1),volunteer=await connect(2),scoped=await connect(3);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let loseResponse=false,beforePreparation=null;
    app.use(async(req,_res,next)=>{try{if(beforePreparation&&req.method==='POST'&&req.path.endsWith('/event-routing/prepare')){const change=beforePreparation;beforePreparation=null;await change();}next();}catch(error){next(error);}});
    app.use((req,res,next)=>{if(loseResponse&&['POST','DELETE'].includes(req.method)&&req.path.includes('/event-routing/')&&req.get('user-agent')==='OmniLodge-MCP/1'){
      const send=res.json.bind(res);res.json=data=>{if(res.statusCode!==200)return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after route commit'});};
    }next();});
    app.use('/api/counters',(await import('../src/routes/counterRoutes.ts')).default);
    app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const {assignCounterEventRoute}=await import('../src/services/eventRoutingService.ts');
    const count=async table=>Number((await sequelize.query(`SELECT count(*)::int AS count FROM ${table}`))[0][0].count);
    const input={counterId:Number(counter.id),bookingId:Number(late.id),routeKey:'coco',reason:'Synthetic whole reservation assignment'};
    const overview=await readCapability(owner,'counters.event_overview',{date:'2026-12-31',productId:Number(product.id)});
    assert.equal(overview.data.guests,152);assert.deepEqual(overview.data.departureRoutes,{'17:00':'coco'});
    assert.equal(overview.data.routes.find(route=>route.key==='coco').colours['17:00'].name,'Neon Blue');
    assert.equal(overview.data.routes.find(route=>route.key==='coco').colours['19:30'].name,'Yellow');
    assert.equal(overview.data.routes.find(route=>route.key==='aura').colours['19:30'].name,'Pink');
    assert.equal(await count('event_route_assignments'),0);
    await assert.rejects(prepareMcpOperation(volunteer,'counters.assign_event_route',input,'routing-role-denied'),/current role/);
    await assert.rejects(prepareMcpOperation(owner,'counters.release_event_route',{counterId:Number(counter.id),bookingId:Number(late.id),reason:'Synthetic release',confirmedNoWristbandsIssued:false},'routing-no-confirmation'),/Invalid capability input/);
    const prepared=await prepareMcpOperation(owner,'counters.assign_event_route',input,'routing-first');
    assert.equal(await count('event_route_assignments'),0);await approveOwnMcpOperation(prepared.id,1,true,prepared.previewHash);
    loseResponse=true;const uncertain=await executeMcpOperation(owner,prepared.id);loseResponse=false;
    assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));assert.equal(await count('event_route_assignments'),1);assert.equal(await count('mcp_business_receipts'),1);
    const recovered=await recoverMcpOperation(owner,prepared.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));assert.equal(recovered.result.data.colour.name,'Yellow');
    await executeMcpOperation(owner,prepared.id);assert.equal(await count('event_route_assignment_history'),1);
    // The early departure's fourteen places are protected even before it has
    // wristbands. A whole later reservation cannot exceed the shared 150.
    const full=await prepareMcpOperation(owner,'counters.assign_event_route',{...input,bookingId:Number(overflow.id)},'routing-over-capacity');
    await approveOwnMcpOperation(full.id,1,true,full.previewHash);const refused=await executeMcpOperation(owner,full.id);assert.equal(refused.status,'failed');assert.equal(refused.result.status,409);assert.equal(await count('mcp_business_receipts'),1);
    const aura=await prepareMcpOperation(owner,'counters.assign_event_route',{...input,bookingId:Number(overflow.id),routeKey:'aura'},'routing-overflow');
    await approveOwnMcpOperation(aura.id,1,true,aura.previewHash);const pink=await executeMcpOperation(owner,aura.id);assert.equal(pink.status,'succeeded');assert.equal(pink.result.data.colour.name,'Pink');
    const releaseInput={counterId:Number(counter.id),bookingId:Number(late.id),reason:'Synthetic all wristbands collected',confirmedNoWristbandsIssued:true};
    await late.update({attendedTotal:1});const attended=await prepareMcpOperation(owner,'counters.release_event_route',releaseInput,'routing-attended');
    await approveOwnMcpOperation(attended.id,1,true,attended.previewHash);const blocked=await executeMcpOperation(owner,attended.id);assert.equal(blocked.status,'failed');assert.equal(blocked.result.status,409);assert.equal(await count('mcp_business_receipts'),2);
    await late.update({attendedTotal:0});const release=await prepareMcpOperation(owner,'counters.release_event_route',releaseInput,'routing-release');
    await approveOwnMcpOperation(release.id,1,true,release.previewHash);loseResponse=true;const lost=await executeMcpOperation(owner,release.id);loseResponse=false;
    assert.equal(lost.status,'unknown');const released=await recoverMcpOperation(owner,release.id);assert.equal(released.status,'succeeded');assert.equal(released.result.data.released,true);
    assert.equal(await count('event_route_assignment_history'),3);await recoverMcpOperation(owner,release.id);assert.equal(await count('event_route_assignment_history'),3);
    // A forged operation context is not authority, even when called internally.
    await assert.rejects(assignCounterEventRoute(counter.id,late.id,1,{routeKey:'coco',reason:'Synthetic forged receipt'},undefined,{}),/verified delegated business request/);
    // Receipt failure must roll back both the route and its history.
    await sequelize.query(`CREATE FUNCTION synthetic_receipt_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic receipt failure'; END $$;
      CREATE TRIGGER synthetic_receipt_failure BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION synthetic_receipt_failure()`);
    const rollback=await prepareMcpOperation(owner,'counters.assign_event_route',{...input,reason:'Synthetic rollback route mutation'},'routing-receipt-rollback');await approveOwnMcpOperation(rollback.id,1,true,rollback.previewHash);
    const rollbackResult=await executeMcpOperation(owner,rollback.id);assert.equal(rollbackResult.status,'unknown');assert.equal(await count('event_route_assignment_history'),3);
    const assignment=(await sequelize.query('SELECT released_at FROM event_route_assignments WHERE booking_id=:id',{replacements:{id:late.id}}))[0][0];assert.ok(assignment.released_at);
    const noReceipt=await recoverMcpOperation(owner,rollback.id);assert.equal(noReceipt.status,'unknown');
    await sequelize.query('DROP TRIGGER synthetic_receipt_failure ON mcp_business_receipts; DROP FUNCTION synthetic_receipt_failure()');
    const prepProduct=await models.Product.create({name:'Synthetic sequential venue visits',price:250,productTypeId:700,createdBy:1,storefrontConfig:{timeZone:'Europe/Warsaw'}});
    const prepCounter=await models.Counter.create({date:'2026-12-31',departureTime:'19:30',departureTimeZone:'Europe/Warsaw',userId:1,productId:prepProduct.id,status:'reservations',createdBy:1});
    const prepRule={...rule,id:'synthetic-preparation',productIds:[prepProduct.id],capacityScope:'departure'};
    await models.ConfigValue.update({value:JSON.stringify([rule,prepRule])},{where:{key:'EVENT_ROUTING_RULES'}});
    await models.Booking.bulkCreate([
      {platform:'direct',platformBookingId:'PREP-EARLY',productId:prepProduct.id,experienceDate:'2026-12-31',experienceStartAt:'2026-12-31T16:00:00Z',partySizeTotal:146,status:'confirmed',paymentStatus:'paid'},
      {platform:'direct',platformBookingId:'PREP-LATE',productId:prepProduct.id,experienceDate:'2026-12-31',experienceStartAt:'2026-12-31T18:30:00Z',partySizeTotal:148,status:'confirmed',paymentStatus:'paid'},
      {platform:'direct',platformBookingId:'PREP-OVERFLOW',productId:prepProduct.id,experienceDate:'2026-12-31',experienceStartAt:'2026-12-31T18:30:00Z',partySizeTotal:3,status:'confirmed',paymentStatus:'paid'},
    ]);
    const prepInput={counterId:Number(prepCounter.id),reason:'Synthetic stable card colours before attendance'};
    const beforeHistory=await count('event_route_assignment_history'),beforeReceipts=await count('mcp_business_receipts');
    const prep=await prepareMcpOperation(owner,'counters.prepare_event_routes',prepInput,'preassign-reviewed-first');
    assert.equal(prep.change.assignments.length,2);assert.deepEqual(prep.change.assignments.map(a=>a.routeKey),['coco','aura']);
    assert.equal(await count('event_route_assignment_history'),beforeHistory,'Read-only review must not allocate any wristbands');
    await assert.rejects(executeMcpOperation(owner,prep.id),/Approve/);await approveOwnMcpOperation(prep.id,1,true,prep.previewHash);
    loseResponse=true;const prepLost=await executeMcpOperation(owner,prep.id);loseResponse=false;assert.equal(prepLost.status,'unknown',JSON.stringify(prepLost));
    const prepRecovered=await recoverMcpOperation(owner,prep.id);assert.equal(prepRecovered.status,'succeeded',JSON.stringify(prepRecovered));
    assert.equal(prepRecovered.result.data.assigned.length,2);assert.equal(await count('mcp_business_receipts'),beforeReceipts+1);
    await executeMcpOperation(owner,prep.id);assert.equal(await count('event_route_assignment_history'),beforeHistory+2);
    const extra=await models.Booking.create({platform:'direct',platformBookingId:'PREP-NEW',productId:prepProduct.id,experienceDate:'2026-12-31',experienceStartAt:'2026-12-31T18:30:00Z',partySizeTotal:1,status:'confirmed',paymentStatus:'paid'});
    const raced=await prepareMcpOperation(owner,'counters.prepare_event_routes',prepInput,'preassign-source-race');await approveOwnMcpOperation(raced.id,1,true,raced.previewHash);
    beforePreparation=async()=>models.Booking.update({partySizeTotal:2},{where:{id:extra.id}});
    const raceResult=await executeMcpOperation(owner,raced.id);assert.equal(raceResult.status,'failed');assert.equal(raceResult.result.status,409);assert.equal(await count('event_route_assignment_history'),beforeHistory+2);
    await sequelize.query(`CREATE FUNCTION synthetic_prep_receipt_failure() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic preparation receipt failure'; END $$;
      CREATE TRIGGER synthetic_prep_receipt_failure BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION synthetic_prep_receipt_failure()`);
    const prepRollback=await prepareMcpOperation(owner,'counters.prepare_event_routes',prepInput,'preassign-receipt-rollback');await approveOwnMcpOperation(prepRollback.id,1,true,prepRollback.previewHash);
    assert.equal((await executeMcpOperation(owner,prepRollback.id)).status,'unknown');assert.equal(await count('event_route_assignment_history'),beforeHistory+2);
    assert.equal((await recoverMcpOperation(owner,prepRollback.id)).status,'unknown');
    await sequelize.query('DROP TRIGGER synthetic_prep_receipt_failure ON mcp_business_receipts; DROP FUNCTION synthetic_prep_receipt_failure()');
    const {prepareCounterEventRoutes}=await import('../src/services/eventRoutingService.ts');
    const native=await prepareCounterEventRoutes(prepCounter.id,1);assert.equal(native.assigned.length,1);assert.equal(native.assigned[0].colour.name,'Yellow');
    const repeats=await Promise.all([prepareCounterEventRoutes(prepCounter.id,1),prepareCounterEventRoutes(prepCounter.id,1)]);assert.ok(repeats.every(r=>r.assigned.length===0));
    assert.equal(await count('event_route_assignment_history'),beforeHistory+3);
    assert.equal(Number((await models.Booking.findByPk(extra.id)).attendedTotal??0),0,'Preassignment does not check in a customer');
    // Shared events require permission for every product, not just this counter.
    const other=await models.Product.create({name:'Synthetic different scope',price:250,productTypeId:701,createdBy:1});rule.productIds.push(other.id);
    await models.ConfigValue.update({value:JSON.stringify([rule])},{where:{key:'EVENT_ROUTING_RULES'}});
    await assert.rejects(prepareMcpOperation(scoped,'counters.assign_event_route',input,'routing-other-scope'),/authorize|complete|scope/i);
    await assert.rejects(prepareMcpOperation(scoped,'counters.prepare_event_routes',{counterId:Number(counter.id),reason:'Synthetic unauthorized shared scope'},'preassign-other-scope'),/authorize|complete|scope/i);
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});
    await assert.rejects(prepareMcpOperation(owner,'counters.assign_event_route',input,'routing-page-revoked'),/page permission/);
    assert.equal(Number((await models.Booking.findByPk(early.id)).attendedTotal??0),0);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();
    await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
