import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('native partner MCP reads retain membership, preview, feature, customer privacy and payment-month boundaries without business writes',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_partners_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    async function syncModel(name,model){
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});models[name]=model;
    }
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ModuleAction','RoleModulePermission','RolePagePermission','ConfigValue','Product','ProductType','ProductAddon','Addon','ProductPrice','ChannelProductPrice','Currency','CurrencyExchangeRate','PaymentMethod','Channel','Guest','Booking','BookingAddon','BookingUtmCatalog','AffiliatePayoutLog','StorefrontOrder','StorefrontOrderItem'])await syncModel(name,(await import(`../src/models/${name}.ts`)).default);
    const partnerModels=await import('../src/models/Partner.ts');
    for(const name of ['PartnerProfile','PartnerMember','PartnerAffiliate','PartnerBooking','PartnerOffering','PartnerEvent','PartnerAmendment','PartnerPayment','PartnerCredential','PartnerWebhook','PartnerDelivery','PartnerNotificationPreference','PartnerEmailNotification'])await syncModel(name,partnerModels[name]);
    await syncModel('FinanceAccount',(await import('../src/finance/models/FinanceAccount.ts')).default);
    await up({context:sequelize.getQueryInterface()});
    for(const[id,slug]of [[1,'admin'],[2,'partner'],[3,'manager'],[4,'food-tour-owner'],[5,'affiliate']])await models.UserType.create({id,slug,name:slug,status:true});
    for(const[id,type]of [[1,1],[2,2],[3,2],[4,2],[5,3],[6,4],[7,2],[8,5]])await models.User.create({id,username:'synthetic-partner-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-partner-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:type});
    await models.UserTypeProductType.create({userTypeId:4,productTypeId:700});
    const page=await models.Page.create({slug:'partners',name:'Synthetic Partners'});
    for(const userTypeId of [1,2,3,4,5])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    for(const[key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()],['PARTNERS_API_REQUESTS_PER_MINUTE','1000']])await models.ConfigValue.create({key,value});
    await models.ProductType.create({id:700,name:'Synthetic type',createdBy:1,status:true});
    await models.Currency.create({code:'PLN',name:'Zloty',exchangeRateToPln:1,isActive:true,lastRateUpdatedAt:new Date()});
    const product=await models.Product.create({name:'Synthetic experience',price:321.98,productTypeId:700,createdBy:1,status:true,storefrontConfig:{timeZone:'Europe/Warsaw',startTimes:['19:30']}});
    const method=await models.PaymentMethod.create({name:'Synthetic online',createdBy:1,status:true});
    const channels=[];for(let i=0;i<2;i++)channels.push(await models.Channel.create({name:'Synthetic partner channel '+i,description:'Synthetic',apiKey:'synthetic-hidden-key',apiSecret:'synthetic-hidden-secret',paymentMethodId:method.id,createdBy:1,status:true}));
    const {defaultAgreement}=await import('../src/services/partners/partnerPolicy.ts');
    const agreement={...defaultAgreement,productIds:[Number(product.id)],allowBookingCreation:false,allowIntegrations:false,allowPackages:false};
    const partners=[];for(let i=0;i<2;i++)partners.push(await models.PartnerProfile.create({channelId:channels[i].id,publicCode:randomUUID(),name:'Synthetic partner '+i,status:'active',agreement,createdBy:1,version:1}));
    const own=partners[0],other=partners[1];
    for(const[partnerId,userId,role]of [[own.id,2,'owner'],[own.id,4,'developer'],[own.id,7,'agent'],[own.id,8,'owner'],[other.id,3,'owner']])await models.PartnerMember.create({partnerId,userId,role,active:true});
    await models.PartnerAffiliate.create({partnerId:own.id,userId:2,effectiveAt:new Date('2026-01-01T00:00:00Z'),createdBy:1});
    const selection={customer:{firstName:'PRIVATE-ALEX',lastName:'PRIVATE-CUSTOMER',email:'private-customer@example.invalid',phone:'+48123456789'},items:[{productId:Number(product.id),quantity:2,experienceDate:'2026-12-31',experienceTime:'19:30'}]};
    const booking=await models.PartnerBooking.create({partnerId:own.id,externalReference:'SYNTHETIC-OWN-REFERENCE',requestHash:'a'.repeat(64),status:'confirmed',paymentMode:'arrival',source:'portal',selection,snapshot:agreement,total:321.98,commission:70,settledAmount:26,paymentReceived:true,createdBy:1,createdAt:new Date('2026-12-15T10:00:00Z'),updatedAt:new Date('2026-12-15T10:00:00Z')});
    const foreignBooking=await models.PartnerBooking.create({partnerId:other.id,externalReference:'SYNTHETIC-FOREIGN-REFERENCE',requestHash:'b'.repeat(64),status:'confirmed',paymentMode:'arrival',source:'portal',selection,snapshot:agreement,total:999.98,commission:25,createdBy:1});
    for(let i=0;i<26;i++)await models.PartnerEvent.create({partnerId:own.id,bookingId:booking.id,actorId:1,type:'settlement.recorded',data:{direction:'platform_to_partner',amount:1,reference:'SYNTHETIC-PAY-'+i,reason:'Synthetic',paidDate:'2027-01-05'}});
    const snapshot=async()=>JSON.stringify({bookings:(await models.PartnerBooking.findAll({order:[['id','ASC']]})).map(r=>r.toJSON()),events:(await models.PartnerEvent.findAll({order:[['id','ASC']]})).map(r=>r.toJSON()),notifications:await models.PartnerEmailNotification.count(),preferences:await models.PartnerNotificationPreference.count(),orders:await models.StorefrontOrder.count(),payments:await models.PartnerPayment.count()});
    const originalBusiness=await snapshot();
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic partners API',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-partners'],token_endpoint_auth_method:'none'});
    const resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const access=await connect(1),owner=await connect(2),foreign=await connect(3),developer=await connect(4),manager=await connect(5),scoped=await connect(6),agent=await connect(7),upgradedAffiliate=await connect(8);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/partners',(await import('../src/routes/partnerRoutes.ts')).default);
    app.use((error,_req,res,_next)=>{console.error('Synthetic partner API refusal:',error.message);res.status(error.status??500).json({message:error.message});});
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const{readCapability}=await import('../src/services/mcp/capabilities.ts');
    const read=async(token,name,input)=>{const result=await readCapability(token,name,input);assert.equal(result.status,200);assert.ok(!JSON.stringify(result.data).includes('synthetic-hidden-secret'));assert.ok(!JSON.stringify(result.data).includes('synthetic-hidden-key'));return result.data;};
    const partnerId=Number(own.id),bookingId=Number(booking.id);
    assert.equal((await read(owner,'partners.list',{})).partners.length,1);assert.equal((await read(access,'partners.list',{})).partners.length,2);assert.equal((await read(scoped,'partners.list',{})).partners.length,0);
    assert.equal((await read(upgradedAffiliate,'partners.list',{})).partners.length,1);
    const upgradedOverview=await read(upgradedAffiliate,'partners.overview',{partnerId});assert.equal(upgradedOverview.admin,false);assert.equal(upgradedOverview.metrics.confirmedValue,undefined);
    const upgradedBookings=await read(upgradedAffiliate,'partners.bookings',{partnerId});assert.ok(!JSON.stringify(upgradedBookings).includes('private-customer@example.invalid'));assert.ok(!JSON.stringify(upgradedBookings).includes('321.98'));
    await assert.rejects(readCapability(upgradedAffiliate,'partners.overview',{partnerId:Number(other.id)}),error=>error.status===403);
    const overview=await read(owner,'partners.overview',{partnerId});assert.deepEqual(overview.capabilities,{createBookings:false,integrations:false,packages:false});assert.equal(overview.members.length,0);assert.equal(overview.metrics.confirmedValue,undefined);
    assert.ok((await read(access,'partners.overview',{partnerId})).members.length>0);
    const privateStrings=['PRIVATE-ALEX','PRIVATE-CUSTOMER','private-customer@example.invalid'];
    for(const name of ['partners.bookings','partners.booking','partners.statements']){
      const input=name==='partners.booking'?{partnerId,bookingId}:{partnerId};const external=await read(owner,name,input);for(const value of privateStrings)assert.ok(!JSON.stringify(external).includes(value));
      assert.ok(JSON.stringify(await read(access,name,input)).includes('321.98'));
    }
    await assert.rejects(readCapability(foreign,'partners.overview',{partnerId}),error=>error.status===403);await assert.rejects(readCapability(owner,'partners.booking',{partnerId,bookingId:Number(foreignBooking.id)}),error=>error.status===404);
    const preview=await read(access,'partners.overview',{partnerId,previewAsPartner:true,previewUserId:2});assert.equal(preview.admin,false);assert.equal(preview.members.length,0);assert.deepEqual(preview.capabilities,overview.capabilities);
    await assert.rejects(readCapability(owner,'partners.overview',{partnerId,previewAsPartner:true}),error=>error.status===403);
    const reportInput={partnerId,startDate:'2026-12-01',endDate:'2026-12-31'};
    const report=await read(owner,'partners.sales_report',reportInput);assert.equal(report.count,1);assert.equal(report.rows[0].total,undefined);for(const value of privateStrings)assert.ok(!JSON.stringify(report).includes(value));
    const hiddenSearch=await read(owner,'partners.sales_report',{...reportInput,search:'PRIVATE-ALEX'});assert.equal(hiddenSearch.count,0);
    const adminSearch=await read(access,'partners.sales_report',{...reportInput,search:'PRIVATE-ALEX'});assert.equal(adminSearch.count,1);
    assert.equal((await read(owner,'partners.sales_report',{...reportInput,search:'not-a-reference'})).dailySeries.length,report.dailySeries.length);
    const history=await read(owner,'partners.payment_history',{partnerId,month:'2026-12'});assert.equal(history.count,26);assert.equal(history.rows.length,25);assert.ok(history.rows.every(row=>row.date==='2027-01-05'));
    assert.equal((await read(owner,'partners.payment_history',{partnerId,month:'2026-12',page:2})).rows.length,1);
    assert.equal((await read(owner,'partners.tracking_links',{partnerId})).links.length,0);await read(owner,'partners.link_destinations',{partnerId});
    await assert.rejects(readCapability(owner,'partners.tracking_links',{partnerId,userId:3}),error=>error.status===403);
    const preferences=await read(owner,'partners.notifications',{partnerId});assert.equal(preferences.userId,2);assert.equal(preferences.preferences.version,0);assert.equal(await models.PartnerNotificationPreference.count(),0);
    await assert.rejects(readCapability(owner,'partners.notifications',{partnerId,userId:3}),error=>error.status===403);
    await read(owner,'partners.payment_details',{partnerId});await assert.rejects(readCapability(developer,'partners.payment_details',{partnerId}),error=>error.status===403);await assert.rejects(readCapability(agent,'partners.payment_details',{partnerId}),error=>error.status===403);
    for(const name of ['partners.sales_page','partners.connect_status'])await assert.rejects(readCapability(owner,name,{partnerId}),error=>error.status===403);
    await own.update({agreement:{...agreement,allowIntegrations:true}});
    await read(owner,'partners.sales_page',{partnerId});assert.equal((await read(owner,'partners.connect_status',{partnerId})).connected,false);
    await read(developer,'partners.sales_page',{partnerId});await assert.rejects(readCapability(agent,'partners.sales_page',{partnerId}),error=>error.status===403);
    await read(manager,'partners.activity',{partnerId});await assert.rejects(readCapability(owner,'partners.activity',{partnerId}),error=>error.status===403);
    const member=await models.PartnerMember.findOne({where:{partnerId,userId:2}});await member.update({active:false});await assert.rejects(readCapability(owner,'partners.bookings',{partnerId}),error=>error.status===403);await member.update({active:true});
    await models.RolePagePermission.update({canView:false},{where:{pageId:page.id,userTypeId:2}});await assert.rejects(readCapability(owner,'partners.overview',{partnerId}),/page permission/);
    assert.equal(await snapshot(),originalBusiness);assert.equal(Number((await sequelize.query('SELECT count(*)::int AS n FROM mcp_operations'))[0][0].n),0);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_partners_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
