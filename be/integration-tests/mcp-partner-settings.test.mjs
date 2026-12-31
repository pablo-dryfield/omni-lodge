import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';

test('reviewed native partner settings preserve atomic audit, per-member authority, queued outcomes, lost acknowledgements and recovery',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_partner_settings_'+randomBytes(6).toString('hex');let sequelize,server,blocker,contender,pendingExecution;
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
    await sequelize.query('ALTER TABLE partner_email_notifications ADD CONSTRAINT fixture_notification_preference_fk FOREIGN KEY(preference_id) REFERENCES partner_notification_preferences(id) ON DELETE RESTRICT');
    await sequelize.query('ALTER TABLE partner_webhooks ADD CONSTRAINT fixture_webhook_partner_fk FOREIGN KEY(partner_id) REFERENCES partner_profiles(id) ON DELETE RESTRICT');
    await syncModel('FinanceAccount',(await import('../src/finance/models/FinanceAccount.ts')).default);
    await up({context:sequelize.getQueryInterface()});await receiptsUp({context:sequelize.getQueryInterface()});
    for(const[id,slug]of [[1,'admin'],[2,'partner'],[3,'manager'],[4,'food-tour-owner'],[5,'affiliate']])await models.UserType.create({id,slug,name:slug,status:true});
    for(const[id,type]of [[1,1],[2,2],[3,2],[4,2],[5,3],[6,4],[7,2],[8,5]])await models.User.create({id,username:'synthetic-partner-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-partner-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:type});
    await sequelize.query('ALTER TABLE user_type_product_types ADD CONSTRAINT fixture_scope_role_fk FOREIGN KEY(user_type_id) REFERENCES "userTypes"(id) ON DELETE CASCADE');
    await models.UserTypeProductType.create({userTypeId:4,productTypeId:700});
    const page=await models.Page.create({slug:'partners',name:'Synthetic Partners'});
    for(const userTypeId of [1,2,3,4,5])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    for(const[key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()],['PARTNERS_API_REQUESTS_PER_MINUTE','1000']])await models.ConfigValue.create({key,value});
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
    async function connect(userId,scopes=['app:read','app:write']){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const adminToken=await connect(1),ownerToken=await connect(2),foreignToken=await connect(3),developerToken=await connect(4),managerToken=await connect(5),agentToken=await connect(7),upgradedToken=await connect(8),readOnly=await connect(2,['app:read']);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let loseResponse=false,race;
    app.use(async(req,res,next)=>{try{
      if(req.method==='PUT'&&req.get('user-agent')==='OmniLodge-MCP/1'){
        if(race){const change=race;race=undefined;await change(req);}
        if(loseResponse){const send=res.json.bind(res);res.json=data=>{if(res.statusCode!==200)return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after Partner commit'});};}
      }next();
    }catch(error){next(error);}});
    app.use('/api/partners',(await import('../src/routes/partnerRoutes.ts')).default);
    app.use((error,_req,res,_next)=>{console.error('Synthetic partner settings refusal:',error.message);res.status(error.status??500).json({message:error.message});});
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {prepareMcpOperation,getMcpOperation,reviewOwnMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const partnerId=Number(own.id),reason='Synthetic reviewed preference change';
    const notifications=changes=>({partnerId,changes,reason}),billing=changes=>({partnerId,changes,reason});
    const count=async table=>Number((await sequelize.query(`SELECT count(*)::int AS n FROM ${table}`))[0][0].n);
    const preparedInputs=new Map();
    async function prepared(name,input,token=ownerToken){const key=randomUUID(),p=await prepareMcpOperation(token,name,input,key);preparedInputs.set(p.id,{key,name,input,token});return p;}
    async function approved(name,input,token=ownerToken,userId=2){const p=await prepared(name,input,token);await approveOwnMcpOperation(p.id,userId,true,p.previewHash);return p;}
    async function recovered(p,token=ownerToken){const receipts=await count('mcp_business_receipts');loseResponse=true;let lost;try{lost=await executeMcpOperation(token,p.id);}finally{loseResponse=false;}
      assert.equal(lost.status,'unknown',JSON.stringify(lost));assert.equal(await count('mcp_business_receipts'),receipts+1);
      const result=await recoverMcpOperation(token,p.id);assert.equal(result.status,'succeeded',JSON.stringify(result));assert.equal(result.recovery.state,'committed-result-verified');assert.equal(result.result.recovery.repeatedBusinessAction,false);
      const repeated=await executeMcpOperation(token,p.id);assert.equal(repeated.status,'succeeded');assert.equal(await count('mcp_business_receipts'),receipts+1);return result;
    }
    const n=await prepared('partners.update_notifications',notifications({trackingBookings:true,paymentsReceived:true}));
    assert.equal(n.change.deliveryEmail,'synthetic-partner-2@example.invalid');assert.equal(await models.PartnerNotificationPreference.count(),0);
    await assert.rejects(executeMcpOperation(ownerToken,n.id),/approv/i);
    await assert.rejects(prepared('partners.update_notifications',{...notifications({trackingBookings:true,paymentsReceived:true}),reason:'Another reason, same action'}),/identical action/);
    await approveOwnMcpOperation(n.id,2,true,n.previewHash);await recovered(n);
    const preference=await models.PartnerNotificationPreference.findOne({where:{partnerId,userId:2}});assert.equal(preference.version,1);assert.equal(preference.trackingBookings,true);assert.ok(preference.enabledSince.trackingBookings);assert.equal(await models.PartnerEmailNotification.count(),0);
    await models.PartnerEmailNotification.create({preferenceId:preference.id,sourceKey:'synthetic-pending-track',kind:'trackingBookings',payload:{},status:'pending'});
    const uncertain=await models.PartnerEmailNotification.create({preferenceId:preference.id,sourceKey:'synthetic-unknown-track',kind:'trackingBookings',payload:{},status:'unknown'});
    const inFlight=await models.PartnerEmailNotification.create({preferenceId:preference.id,sourceKey:'synthetic-sending-track',kind:'trackingBookings',payload:{},status:'sending',attemptedAt:new Date()});
    const disable=await approved('partners.update_notifications',notifications({trackingBookings:false,secondaryEmail:'alternate@example.invalid'}));assert.ok(disable.effects.some(text=>text.startsWith('1 currently pending')));
    await recovered(disable);await uncertain.reload();await inFlight.reload();assert.equal(uncertain.status,'unknown');assert.equal(inFlight.status,'sending');assert.equal(await models.PartnerEmailNotification.count({where:{status:'skipped'}}),1);
    const firstBilling=await approved('partners.update_payment_details',billing({individualName:'Synthetic Owner',companyName:'Synthetic Company',invoiceRequested:true}));
    assert.ok(firstBilling.effects.some(text=>text.includes('included in the agreed gross')));await recovered(firstBilling);await own.reload();assert.equal(own.billingDetails.version,1);assert.equal(own.billingDetails.companyName,'Synthetic Company');assert.equal(own.billingDetails.invoiceRequested,true);
    await assert.rejects(prepared('partners.save_sales_page',{partnerId,defaults:{title:'Blocked by feature'},reason}),error=>error.status===403);
    await own.update({agreement:{...agreement,allowIntegrations:true}});
    const {encryptSecret}=await import('../src/services/configEncryptionService.ts');
    const webhook=await models.PartnerWebhook.create({partnerId,url:'https://partner.example.invalid/events',secret:encryptSecret('synthetic-private-webhook-value'),active:true});
    const draftId=randomUUID(),sales=await approved('partners.save_sales_page',{partnerId,defaults:{title:'Synthetic public page'},links:[{draftId,name:'Synthetic booking page',active:true,overrides:{}}],reason});
    assert.ok(sales.effects.some(text=>text.includes('partner.example.invalid')));assert.ok(!JSON.stringify(sales).includes('synthetic-private-webhook-value'));
    await recovered(sales);assert.equal(await models.PartnerDelivery.count(),1);await own.reload();assert.equal(own.salesPageConfig.links.length,1);assert.equal(own.salesPageConfig.links[0].id,draftId);assert.match(own.salesPageConfig.links[0].code,/^[A-Za-z0-9_-]{43}$/);
    const {resolveSalesPresentation}=await import('../src/services/partners/partnerSalesPresentation.ts');assert.equal(resolveSalesPresentation(own.salesPageConfig,own.salesPageConfig.links[0].code).appearance.title,'Synthetic public page');
    const publicCode=own.salesPageConfig.links[0].code;
    for(const active of [false,true]){const p=await approved('partners.save_sales_page',{partnerId,links:[{id:draftId,name:'Updated booking page',active,overrides:{}}],reason});assert.equal((await executeMcpOperation(ownerToken,p.id)).status,'succeeded');await own.reload();assert.equal(own.salesPageConfig.links[0].code,publicCode);if(active)assert.equal(resolveSalesPresentation(own.salesPageConfig,publicCode).link.id,draftId);else assert.throws(()=>resolveSalesPresentation(own.salesPageConfig,publicCode),error=>error.status===404);}
    const removed=await approved('partners.save_sales_page',{partnerId,links:[],reason});assert.equal(removed.change.removedLinks.length,1);assert.equal((await executeMcpOperation(ownerToken,removed.id)).status,'succeeded');await own.reload();assert.equal(own.salesPageConfig.links.length,0);assert.equal(own.salesPageConfig.defaults.title,'Synthetic public page');assert.throws(()=>resolveSalesPresentation(own.salesPageConfig,publicCode),error=>error.status===404);
    // Both adapters roll back their native change and audit if receipt persistence fails.
    await sequelize.query(`CREATE FUNCTION fixture_fail_partner_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic receipt failure'; END $$;
      CREATE TRIGGER fixture_fail_partner_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION fixture_fail_partner_receipt()`);
    const businessState=async()=>JSON.stringify({profile:(await models.PartnerProfile.findByPk(partnerId)).toJSON(),preferences:(await models.PartnerNotificationPreference.findAll({order:[['id','ASC']]})).map(row=>row.toJSON()),queue:(await models.PartnerEmailNotification.findAll({order:[['id','ASC']]})).map(row=>row.toJSON()),events:(await models.PartnerEvent.findAll({order:[['id','ASC']]})).map(row=>row.toJSON()),deliveries:(await models.PartnerDelivery.findAll({order:[['id','ASC']]})).map(row=>row.toJSON())});
    for(const[name,input]of [['partners.update_notifications',notifications({paymentsReceived:false})],['partners.update_payment_details',billing({companyName:'Must roll back'})],['partners.save_sales_page',{partnerId,defaults:{title:'Must roll back'},reason}]]){
      const state=await businessState(),receipts=await count('mcp_business_receipts'),p=await approved(name,input);assert.equal((await executeMcpOperation(ownerToken,p.id)).status,'unknown');assert.equal(await businessState(),state);assert.equal(await count('mcp_business_receipts'),receipts);assert.equal((await recoverMcpOperation(ownerToken,p.id)).recovery.state,'no-verified-receipt');
    }
    await sequelize.query('DROP TRIGGER fixture_fail_partner_receipt ON mcp_business_receipts; DROP FUNCTION fixture_fail_partner_receipt()');
    await sequelize.query(`CREATE FUNCTION fixture_fail_partner_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic native audit failure'; END $$;
      CREATE TRIGGER fixture_fail_partner_audit BEFORE INSERT ON partner_events FOR EACH ROW EXECUTE FUNCTION fixture_fail_partner_audit()`);
    for(const[name,input]of [['partners.update_notifications',notifications({integrationBookings:true,secondaryEmail:'audit@example.invalid'})],['partners.update_payment_details',billing({companyName:'Audit must roll back'})],['partners.save_sales_page',{partnerId,defaults:{title:'Audit must roll back'},reason}]]){
      const state=await businessState(),receipts=await count('mcp_business_receipts'),p=await approved(name,input);assert.equal((await executeMcpOperation(ownerToken,p.id)).status,'unknown');assert.equal(await businessState(),state);assert.equal(await count('mcp_business_receipts'),receipts);assert.equal((await recoverMcpOperation(ownerToken,p.id)).recovery.state,'no-verified-receipt');
    }
    await sequelize.query('DROP TRIGGER fixture_fail_partner_audit ON partner_events; DROP FUNCTION fixture_fail_partner_audit()');
    // Queue, account email and preference changes after the fresh preview but
    // before native mutation must be refused without a receipt or settings edit.
    const queueRace=await approved('partners.update_notifications',notifications({paymentsReceived:false,secondaryEmail:'new@example.invalid'}));
    race=async()=>models.PartnerEmailNotification.create({preferenceId:preference.id,sourceKey:'synthetic-arrived-after-preview',kind:'paymentsReceived',payload:{},status:'pending'});
    assert.equal((await executeMcpOperation(ownerToken,queueRace.id)).status,'failed');await preference.reload();assert.equal(preference.paymentsReceived,true);
    const emailRace=await approved('partners.update_notifications',notifications({secondaryEmail:''}));race=async()=>models.User.update({email:'changed-account@example.invalid'},{where:{id:2}});assert.equal((await executeMcpOperation(ownerToken,emailRace.id)).status,'failed');await preference.reload();assert.equal(preference.secondaryEmail,'alternate@example.invalid');
    const billingRace=await approved('partners.update_payment_details',billing({companyName:'Stale proposed company'}));race=async()=>{await own.reload();await own.update({billingDetails:{...own.billingDetails,version:own.billingDetails.version+1,companyName:'Concurrent company'}});};assert.equal((await executeMcpOperation(ownerToken,billingRace.id)).status,'failed');await own.reload();assert.equal(own.billingDetails.companyName,'Concurrent company');
    const deliveriesBefore=await models.PartnerDelivery.count(),hookRace=await approved('partners.save_sales_page',{partnerId,defaults:{title:'Must not queue to changed webhook'},reason});race=async()=>webhook.update({url:'https://changed-partner.example.invalid/events'});assert.equal((await executeMcpOperation(ownerToken,hookRace.id)).status,'failed');assert.equal(await models.PartnerDelivery.count(),deliveriesBefore);await own.reload();assert.equal(own.salesPageConfig.defaults.title,'Synthetic public page');
    for(const token of [foreignToken,developerToken,agentToken])await assert.rejects(prepared('partners.update_payment_details',billing({companyName:'Forbidden'}),token),error=>error.status===403);
    await assert.rejects(prepared('partners.update_notifications',{...notifications({paymentsReceived:true}),userId:3}),error=>error.status===403);
    await assert.rejects(prepared('partners.update_notifications',notifications({trackingBookings:true}),readOnly),error=>error.status===403);
    await assert.rejects(prepared('partners.update_notifications',notifications({secondaryEmail:'a@example.invalid,b@example.invalid'})),error=>error.status===400);
    await assert.rejects(prepared('partners.update_payment_details',billing({useBankTransfer:true,accountNumber:'INVALID!'})),error=>error.status===400);
    const pendingPrivate=await prepared('partners.update_payment_details',billing({companyName:'Pending private edit'}));
    const revocation=await approved('partners.update_payment_details',billing({companyName:'Must not apply after demotion'}));race=async()=>models.PartnerMember.update({role:'agent'},{where:{partnerId,userId:2}});await assert.rejects(executeMcpOperation(ownerToken,revocation.id),error=>error.status===403);await own.reload();assert.equal(own.billingDetails.companyName,'Concurrent company');
    await assert.rejects(getMcpOperation(ownerToken,firstBilling.id),error=>error.status===403);
    await assert.rejects(reviewOwnMcpOperation(firstBilling.id,2),error=>error.status===403);
    assert.equal((await getMcpOperation(ownerToken,n.id)).status,'succeeded'); // Agents may still read/configure their own notifications.
    await assert.rejects(executeMcpOperation(ownerToken,firstBilling.id),error=>error.status===403);
    await assert.rejects(recoverMcpOperation(ownerToken,firstBilling.id),error=>error.status===403);
    await assert.rejects(getMcpOperation(ownerToken,pendingPrivate.id),error=>error.status===403);
    await assert.rejects(approveOwnMcpOperation(pendingPrivate.id,2,true,pendingPrivate.previewHash),error=>error.status===403);
    const retry=preparedInputs.get(firstBilling.id);await assert.rejects(prepareMcpOperation(retry.token,retry.name,retry.input,retry.key),error=>error.status===403);
    await models.PartnerMember.update({role:'owner'},{where:{partnerId,userId:2}});
    assert.equal((await getMcpOperation(ownerToken,firstBilling.id)).status,'succeeded');assert.equal((await getMcpOperation(ownerToken,pendingPrivate.id)).status,'prepared');
    await own.reload();await own.update({agreement:{...own.agreement,allowIntegrations:false}});
    await assert.rejects(getMcpOperation(ownerToken,sales.id),error=>error.status===403);await assert.rejects(reviewOwnMcpOperation(sales.id,2),error=>error.status===403);
    await own.update({agreement:{...own.agreement,allowIntegrations:true}});assert.equal((await getMcpOperation(ownerToken,sales.id)).status,'succeeded');
    const upgraded=await approved('partners.update_notifications',{partnerId,changes:{integrationBookings:true},reason},upgradedToken,8);assert.equal((await executeMcpOperation(upgradedToken,upgraded.id)).status,'succeeded');assert.equal((await models.PartnerNotificationPreference.findOne({where:{partnerId,userId:8}})).integrationBookings,true);
    const managerChange=await approved('partners.update_notifications',{partnerId,userId:2,changes:{integrationBookings:true},reason},adminToken,1);assert.equal((await executeMcpOperation(adminToken,managerChange.id)).status,'succeeded');
    // Hold the real mutation at receipt insertion. Recovery sees an in-flight
    // transaction; independent edits and queue insertions cannot pass its locks.
    await models.ProductType.create({id:701,name:'Synthetic second scope',createdBy:1,status:true});
    await models.UserTypeProductType.create({userTypeId:5,productTypeId:700});
    blocker=new pg.Client({...localPgOptions(),database});await blocker.connect();contender=new pg.Client({...localPgOptions(),database});await contender.connect();
    await blocker.query('SELECT pg_advisory_lock(814733,29)');
    await sequelize.query(`CREATE FUNCTION fixture_wait_partner_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN PERFORM pg_advisory_xact_lock(814733,29); RETURN NEW; END $$;
      CREATE TRIGGER fixture_wait_partner_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION fixture_wait_partner_receipt()`);
    const locked=await approved('partners.update_notifications',{partnerId,changes:{paymentsReceived:true},reason},upgradedToken,8);
    pendingExecution=executeMcpOperation(upgradedToken,locked.id).then(result=>({result}),error=>({error}));
    let waiting=false;for(let i=0;i<100;i++){const rows=await blocker.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory' AND classid=814733 AND objid=29 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())) AS waiting");if(rows.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,20));}assert.equal(waiting,true);
    assert.equal((await recoverMcpOperation(upgradedToken,locked.id)).recovery.state,'business-transaction-in-flight');
    await contender.query("SET lock_timeout='100ms'");
    const upgradedPreference=await models.PartnerNotificationPreference.findOne({where:{partnerId,userId:8}});
    for(const sql of ['UPDATE users SET "userTypeId"=2 WHERE id=8','UPDATE "userTypes" SET slug=slug WHERE id=5',
      'INSERT INTO user_type_product_types(user_type_id,product_type_id,created_at,updated_at) VALUES(5,701,now(),now())',
      'UPDATE user_type_product_types SET product_type_id=product_type_id WHERE user_type_id=5',
      'DELETE FROM user_type_product_types WHERE user_type_id=5',
      "UPDATE partner_profiles SET name=name WHERE id="+partnerId,"UPDATE partner_members SET active=false WHERE partner_id="+partnerId+' AND user_id=8',"UPDATE partner_notification_preferences SET version=version+1 WHERE id="+upgradedPreference.id,
      "INSERT INTO partner_email_notifications(preference_id,source_key,kind,payload,status,created_at,updated_at) VALUES("+upgradedPreference.id+",'synthetic-must-wait','paymentsReceived','{}','pending',now(),now())"]){await assert.rejects(contender.query(sql),error=>error.code==='55P03');}
    await blocker.query('SELECT pg_advisory_unlock(814733,29)');const completed=await pendingExecution;if(completed.error)throw completed.error;assert.equal(completed.result.status,'succeeded');pendingExecution=undefined;
    await sequelize.query('DROP TRIGGER fixture_wait_partner_receipt ON mcp_business_receipts; DROP FUNCTION fixture_wait_partner_receipt()');
    await models.UserTypeProductType.destroy({where:{userTypeId:5}});
    // Two internal managers can target each other across different partners.
    // Hold both partner locks before continuing, exercising shared user-lock order.
    await models.PartnerMember.create({partnerId,userId:5,role:'owner',active:true});await models.PartnerMember.create({partnerId:other.id,userId:1,role:'owner',active:true});
    const crossA=await approved('partners.update_notifications',{partnerId,userId:5,changes:{integrationBookings:true},reason},adminToken,1);
    const crossB=await approved('partners.update_notifications',{partnerId:Number(other.id),userId:1,changes:{paymentsReceived:true},reason},managerToken,5);
    let arrivals=0,releasePair;const pair=new Promise(resolve=>{releasePair=resolve;}),fallback=setTimeout(()=>releasePair(),3000);
    models.PartnerProfile.addHook('afterFind','fixture_partner_pair',async(row,options)=>{if(options.transaction&&options.lock&&row&&[partnerId,Number(other.id)].includes(Number(row.id))){arrivals++;if(arrivals===2)releasePair();await pair;}});
    try{const outcomes=await Promise.all([executeMcpOperation(adminToken,crossA.id),executeMcpOperation(managerToken,crossB.id)]);assert.equal(arrivals,2);assert.ok(outcomes.every(row=>row.status==='succeeded'),JSON.stringify(outcomes));}finally{clearTimeout(fallback);models.PartnerProfile.removeHook('afterFind','fixture_partner_pair');}
    const pageRevoked=await approved('partners.update_payment_details',billing({companyName:'Must not apply without page'}));
    await models.RolePagePermission.update({canView:false},{where:{pageId:page.id,userTypeId:2}});await assert.rejects(executeMcpOperation(ownerToken,pageRevoked.id),error=>error.status===403);await models.RolePagePermission.update({canView:true},{where:{pageId:page.id,userTypeId:2}});
    // Account authority may change after the route resolved an administrator
    // but before the business transaction acquires its actor lock.
    const accountChange=await approved('partners.update_payment_details',billing({companyName:'Must not survive account authority change'}),adminToken,1);
    await own.reload();const beforeAuthorityChange=own.billingDetails.companyName;let authorityChanged=false;
    models.PartnerProfile.addHook('beforeFind','synthetic-account-authority-change',async options=>{
      if(options.transaction&&!authorityChanged){authorityChanged=true;await models.User.update({userTypeId:2},{where:{id:1}});}
    });
    try{await assert.rejects(executeMcpOperation(adminToken,accountChange.id),error=>error.status===403);}
    finally{models.PartnerProfile.removeHook('beforeFind','synthetic-account-authority-change');}
    await own.reload();assert.equal(own.billingDetails.companyName,beforeAuthorityChange,'A demoted administrator must not commit with cached route authority');
    await models.User.update({userTypeId:1},{where:{id:1}});
    for(const kind of ['role-slug','role-status','product-scope']){
      const candidate=await approved('partners.update_payment_details',billing({companyName:'Must not survive '+kind}),adminToken,1);let changed=false;
      models.PartnerProfile.addHook('beforeFind','synthetic-current-role-change',async options=>{
        if(options.transaction&&!changed){changed=true;if(kind==='product-scope')await models.UserTypeProductType.create({userTypeId:1,productTypeId:700});
          else await models.UserType.update(kind==='role-status'?{status:false}:{slug:'volunteer'},{where:{id:1}});}
      });
      try{await assert.rejects(executeMcpOperation(adminToken,candidate.id),error=>error.status===403||kind==='role-status'&&error.name==='InvalidTokenError');}
      finally{models.PartnerProfile.removeHook('beforeFind','synthetic-current-role-change');}
      await own.reload();assert.equal(own.billingDetails.companyName,beforeAuthorityChange);
      await models.UserTypeProductType.destroy({where:{userTypeId:1}});await models.UserType.update({slug:'admin',status:true},{where:{id:1}});
    }
    // UI uses the same service, retains its JSON result, and never fabricates a receipt.
    const jwt=(await import('jsonwebtoken')).default,session=jwt.sign({id:2},process.env.JWT_SECRET,{expiresIn:600}),base='http://127.0.0.1:'+process.env.PORT;
    const receipts=await count('mcp_business_receipts');await preference.reload();
    const native=await fetch(base+`/api/partners/${partnerId}/notifications`,{method:'PUT',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({userId:2,version:preference.version,secondaryEmail:'',trackingBookings:false,integrationBookings:true,paymentsReceived:true})});assert.equal(native.status,200);assert.equal((await native.json()).preferences.secondaryEmail,'');assert.equal(await count('mcp_business_receipts'),receipts);
    await own.reload();const nativeBilling=await fetch(base+`/api/partners/${partnerId}/company-details`,{method:'PUT',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({...own.billingDetails,companyName:'Native UI company'})});assert.equal(nativeBilling.status,200);assert.equal((await nativeBilling.json()).details.companyName,'Native UI company');assert.equal(await count('mcp_business_receipts'),receipts);
    await own.reload();const forgedDraft=randomUUID();const nativePage=await fetch(base+`/api/partners/${partnerId}/sales-page`,{method:'PUT',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({version:own.version,defaults:{title:'Native UI page'},links:[{draftId:forgedDraft,name:'Native UI link',active:true,overrides:{}}],reason:'Synthetic native UI edit'})});assert.equal(nativePage.status,200);const nativePageData=await nativePage.json();assert.equal(nativePageData.defaults.title,'Native UI page');assert.notEqual(nativePageData.links[0].id,forgedDraft);assert.equal(await count('mcp_business_receipts'),receipts);
    await models.PartnerMember.create({partnerId:other.id,userId:2,role:'owner',active:true});
    await models.PartnerMember.update({active:false},{where:{partnerId,userId:2}});
    await assert.rejects(getMcpOperation(ownerToken,n.id),error=>error.status===403);await assert.rejects(reviewOwnMcpOperation(n.id,2),error=>error.status===403);
    await assert.rejects(getMcpOperation(adminToken,managerChange.id),error=>error.status===403);
    await models.PartnerMember.update({active:true},{where:{partnerId,userId:2}});assert.equal((await getMcpOperation(ownerToken,n.id)).status,'succeeded');
    // No booking/payment values or settlement audit entries changed, and no
    // queued/sending/unknown notification was transformed into a sent result.
    assert.equal(JSON.stringify((await models.PartnerBooking.findAll({order:[['id','ASC']]})).map(row=>row.toJSON())),JSON.stringify(JSON.parse(originalBusiness).bookings));
    assert.equal(await models.PartnerPayment.count(),0);assert.equal(await models.StorefrontOrder.count(),0);assert.equal(await models.PartnerEmailNotification.count({where:{status:'sent'}}),0);
    assert.equal(await models.PartnerEvent.count({where:{type:'settlement.recorded'}}),26);
  }finally{
    if(blocker){await blocker.query('SELECT pg_advisory_unlock_all()').catch(()=>{});if(pendingExecution)await pendingExecution;await blocker.end();}if(contender)await contender.end();
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_partner_settings_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
