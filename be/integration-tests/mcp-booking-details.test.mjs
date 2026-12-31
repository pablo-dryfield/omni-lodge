import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('booking detail reads preserve native product/action scope and business data without provider writes',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_booking_details_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ConfigValue','ProductType','Product','Guest','Booking','BookingEvent']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});
    await sequelize.query('CREATE TABLE booking_merges(source_booking_id bigint PRIMARY KEY,primary_booking_id bigint,reason text,created_at timestamptz NOT NULL DEFAULT now())');
    for(const [id,slug]of [[1,'admin'],[2,'manager'],[3,'assistant-manager'],[4,'partner']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-details-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-details-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await models.UserTypeProductType.create({userTypeId:3,productTypeId:700});
    const page=await models.Page.create({slug:'bookings',name:'Synthetic Bookings'}),module=await models.Module.create({pageId:page.id,slug:'booking-management',name:'Synthetic booking management'});
    const view=await models.Action.create({key:'view',name:'View'}),update=await models.Action.create({key:'update',name:'Update'});
    for(const userTypeId of [1,2,3,4]){
      await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
      await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:view.id,allowed:true,status:true});
      await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:update.id,allowed:userTypeId!==2,status:true});
    }
    for(const id of [1,700])await models.ProductType.create({id,name:id===1?'Pub Crawl':'Food Tour',createdBy:1});
    const pub=await models.Product.create({name:'Synthetic crawl',productTypeId:1,price:150,createdBy:1,status:true});
    const food=await models.Product.create({name:'Synthetic food',productTypeId:700,price:300,createdBy:1,status:true});
    const bookings=[];
    for(const product of [pub,food])bookings.push(await models.Booking.create({platform:'viator',platformBookingId:'BR-SYNTHETIC-'+product.id,productId:product.id,productName:product.name,guestFirstName:'Synthetic',guestLastName:'Customer',guestEmail:'synthetic@example.invalid',status:'confirmed',paymentStatus:'paid',paymentMethod:'platform',priceGross:'300.00',currency:'PLN',experienceDate:'2026-12-31',partySizeTotal:2,addonRefundActions:[{id:'synthetic-'+product.id,addonKey:'photos',quantity:1,status:'pending',reason:'Synthetic pending external refund'}]}));
    const bookingIds=bookings.map(booking=>Number(booking.id));
    await sequelize.query('INSERT INTO booking_merges(source_booking_id,primary_booking_id,reason) VALUES(:source,:primary,:reason)',{replacements:{source:bookingIds[1],primary:bookingIds[0],reason:'Synthetic retained merge history'}});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()]])await models.ConfigValue.create({key,value});
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const resource=new URL('https://omni-lodge.com/api/mcp'),client=await provider.clientsStore.registerClient({client_name:'Synthetic booking detail reader',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-booking-details'],token_endpoint_auth_method:'none'});
    async function connect(userId){
      const verifier=randomBytes(32).toString('base64url');let redirect;
      await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});
      const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);
      return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;
    }
    const access=await connect(1),viewer=await connect(2),scoped=await connect(3),external=await connect(4);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/bookings',(await import('../src/routes/bookingRoutes.ts')).default);
    app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const snapshot=async()=>JSON.stringify({bookings:await models.Booking.findAll({order:[['id','ASC']]}),products:await models.Product.findAll({order:[['id','ASC']]}),events:await models.BookingEvent.findAll({order:[['id','ASC']]}),merges:(await sequelize.query('SELECT * FROM booking_merges ORDER BY source_booking_id'))[0]});
    const before=await snapshot();
    const origins=await readCapability(access,'bookings.origin_rules',{});assert.equal(origins.status,200);assert.ok(Array.isArray(origins.data.rules));
    const merge=await readCapability(access,'bookings.merge_history',{bookingId:bookingIds[0]});assert.equal(merge.data.length,1);assert.equal(merge.data[0].reason,'Synthetic retained merge history');
    const choices=await readCapability(scoped,'bookings.amend_products',{bookingId:bookingIds[1]});assert.deepEqual(choices.data.products.map(r=>r.id),[food.id]);
    await assert.rejects(readCapability(viewer,'bookings.amend_products',{bookingId:bookingIds[0]}),/module permission/);
    const payments=await readCapability(access,'booking_payments.details',{bookingId:bookingIds[0]});assert.equal(payments.data.recorded.amount,'300.00');assert.equal(payments.data.state,'not_stripe');assert.equal(payments.data.payment,null);
    const pending=await readCapability(access,'bookings.pending_external_refunds',{limit:1,offset:0});assert.equal(pending.data.meta.totalBookings,2);assert.equal(pending.data.data.length,1);
    const pendingScoped=await readCapability(scoped,'bookings.pending_external_refunds',{limit:1,offset:0});assert.equal(pendingScoped.data.meta.totalBookings,1);assert.equal(pendingScoped.data.data[0].bookingId,bookingIds[1]);
    for(const capability of ['bookings.merge_history','bookings.amend_products','booking_payments.details','bookings.partial_refund_preview','bookings.ecwid_refund_preview','bookings.ecwid_amend_preview']){
      await assert.rejects(readCapability(scoped,capability,{bookingId:bookingIds[0]}),error=>error.status===403);
    }
    for(const capability of ['bookings.partial_refund_preview','bookings.ecwid_refund_preview','bookings.ecwid_amend_preview']){
      await assert.rejects(readCapability(access,capability,{bookingId:bookingIds[0]}),error=>error.status===400,'The native unsupported-platform refusal must remain authoritative');
    }
    await assert.rejects(readCapability(access,'booking_payments.history',{bookingId:bookingIds[0]}),error=>error.status===409,'Unlinked provider payment is not invented');
    await assert.rejects(readCapability(external,'bookings.origin_rules',{}),error=>error.status===403);
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});
    await assert.rejects(readCapability(access,'bookings.merge_history',{bookingId:bookingIds[0]}),/page permission/);
    assert.equal(await snapshot(),before,'Read adapters must preserve business records');
    assert.equal(Number((await sequelize.query('SELECT count(*)::int AS n FROM mcp_operations'))[0][0].n),0);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_booking_details_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
