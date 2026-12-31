import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';

test('reviewed native packages preserve exact company, feature, source, event, receipt and retained-history authority',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_partner_packages_'+randomBytes(6).toString('hex');let sequelize,server,blocker,contender,pendingExecution;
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
      if(req.method==='POST'&&req.path.endsWith('/offerings')&&req.get('user-agent')==='OmniLodge-MCP/1'){
        if(race){const change=race;race=undefined;await change(req);}
        if(loseResponse){const send=res.json.bind(res);res.json=data=>{if(res.statusCode!==200)return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after Partner commit'});};}
      }next();
    }catch(error){next(error);}});
    app.use('/api/partners',(await import('../src/routes/partnerRoutes.ts')).default);
    app.use((error,_req,res,_next)=>{console.error('Synthetic partner settings refusal:',error.message);res.status(error.status??500).json({message:error.message});});
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {prepareMcpOperation,getMcpOperation,reviewOwnMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');

    await sequelize.query('CREATE UNIQUE INDEX fixture_package_code_unique ON partner_offerings(partner_id,code)');
    await sequelize.query('ALTER TABLE partner_offerings ADD CONSTRAINT fixture_package_partner_fk FOREIGN KEY(partner_id) REFERENCES partner_profiles(id) ON DELETE RESTRICT');
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const partnerId=Number(own.id),reason='Synthetic reviewed package edit';
    const values={name:'Synthetic approved package',active:true,items:[{productId:Number(product.id),quantity:1,experienceTime:'19:30'}]};
    const fresh=(data=values)=>({partnerId,target:{type:'new',draftId:randomUUID()},data,reason});
    const count=async table=>Number((await sequelize.query('SELECT count(*)::int AS n FROM '+table))[0][0].n);
    async function approved(input,token=ownerToken,userId=2){const p=await prepareMcpOperation(token,'partners.save_package',input,randomUUID());await approveOwnMcpOperation(p.id,userId,true,p.previewHash);return p;}
    async function recovered(p){const n=await count('mcp_business_receipts');loseResponse=true;let lost;try{lost=await executeMcpOperation(ownerToken,p.id);}finally{loseResponse=false;}
      assert.equal(lost.status,'unknown',JSON.stringify(lost));const fixed=await recoverMcpOperation(ownerToken,p.id);assert.equal(fixed.status,'succeeded',JSON.stringify(fixed));
      assert.equal(fixed.result.recovery.repeatedBusinessAction,false);assert.equal(await count('mcp_business_receipts'),n+1);const events=await count('partner_events'),deliveries=await count('partner_deliveries');
      await executeMcpOperation(ownerToken,p.id);assert.equal(await count('partner_events'),events);assert.equal(await count('partner_deliveries'),deliveries);return fixed.result.data;}
    const previewInput=fresh();delete previewInput.reason;
    await assert.rejects(readCapability(ownerToken,'partners.package_preview',previewInput),error=>error.status===403);
    await own.update({agreement:{...own.agreement,allowPackages:true}});
    const hook=await models.PartnerWebhook.create({partnerId,url:'https://example.invalid/private-destination?hidden=value',secret:'synthetic-secret-cipher',active:true});
    const start={offerings:await count('partner_offerings'),events:await count('partner_events'),deliveries:await count('partner_deliveries')};
    const preview=await readCapability(ownerToken,'partners.package_preview',previewInput);
    assert.equal(preview.data.webhook.active,true);assert.equal(preview.data.webhook.detailsHidden,true);assert.equal(preview.data.webhook.origin,null);
    assert.equal(JSON.stringify(preview).includes('private-destination'),false);assert.equal(JSON.stringify(preview).includes('synthetic-secret-cipher'),false);
    assert.equal(await count('partner_offerings'),start.offerings);assert.equal(await count('partner_events'),start.events);assert.equal(await count('partner_deliveries'),start.deliveries);
    const input={...previewInput,reason},p=await approved(input),created=await recovered(p);
    assert.equal(created.code,'pkg_'+input.target.draftId.replaceAll('-',''));assert.equal(created.kind,'package');assert.equal(created.name,values.name);
    assert.equal(await count('partner_offerings'),start.offerings+1);assert.equal(await count('partner_events'),start.events+1);assert.equal(await count('partner_deliveries'),start.deliveries+1);
    await assert.rejects(prepareMcpOperation(ownerToken,'partners.save_package',fresh(),'synthetic-package-duplicate'),error=>error.status===409);
    const target={type:'existing',packageId:Number(created.id)};
    for(const data of [{...values,name:'Synthetic updated package',items:[{productId:Number(product.id),quantity:2}]},{...values,active:false},{...values,active:true}]){
      const saved=await recovered(await approved({partnerId,target,data,reason}));assert.equal(saved.id,created.id);assert.equal(saved.code,created.code);assert.equal(saved.active,data.active);assert.deepEqual(saved.items,data.items);
    }
    const unchanged=await readCapability(ownerToken,'partners.package_preview',{partnerId,target,data:values});assert.equal(unchanged.data.unchanged,true);
    await assert.rejects(prepareMcpOperation(ownerToken,'partners.save_package',{partnerId,target,data:values,reason},'synthetic-package-noop'),error=>error.status===409);
    const foreignOffering=await models.PartnerOffering.create({partnerId:other.id,code:'synthetic-foreign',kind:'package',...values});
    const voucher=await models.PartnerOffering.create({partnerId,code:'synthetic-retired-voucher',kind:'voucher',...values});
    for(const [token,bad]of [[foreignToken,{partnerId,target,data:values}],[developerToken,{partnerId,target,data:values}],[agentToken,{partnerId,target,data:values}],
      [ownerToken,{partnerId,target:{type:'existing',packageId:Number(foreignOffering.id)},data:values}],[ownerToken,{partnerId,target:{type:'existing',packageId:Number(voucher.id)},data:values}],
      [ownerToken,{...previewInput,data:{...values,items:[{productId:999999,quantity:1}]}}]])await assert.rejects(readCapability(token,'partners.package_preview',bad),error=>[403,404,409].includes(error.status));
    await assert.rejects(prepareMcpOperation(readOnly,'partners.save_package',fresh(),'synthetic-package-readonly'),error=>error.status===403);
    // Both native audit and receipt are part of the offering/event/queue commit.
    for(const kind of ['receipt','audit']){
      const candidate=await approved(fresh({...values,name:'Synthetic rollback '+kind}));const before=JSON.stringify({offerings:await models.PartnerOffering.findAll({order:[['id','ASC']]}),events:await count('partner_events'),deliveries:await count('partner_deliveries')});
      if(kind==='receipt')await sequelize.query("CREATE FUNCTION synthetic_package_fail() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic package receipt failure'; END; $$; CREATE TRIGGER synthetic_package_fail BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION synthetic_package_fail()");
      else models.PartnerEvent.addHook('beforeCreate','synthetic-package-audit',()=>{throw new Error('Synthetic package native audit failure');});
      try{assert.equal((await executeMcpOperation(ownerToken,candidate.id)).status,'unknown');}
      finally{if(kind==='receipt')await sequelize.query('DROP TRIGGER synthetic_package_fail ON mcp_business_receipts; DROP FUNCTION synthetic_package_fail()');else models.PartnerEvent.removeHook('beforeCreate','synthetic-package-audit');}
      assert.equal(JSON.stringify({offerings:await models.PartnerOffering.findAll({order:[['id','ASC']]}),events:await count('partner_events'),deliveries:await count('partner_deliveries')}),before);
      assert.equal((await recoverMcpOperation(ownerToken,candidate.id)).recovery.state,'no-verified-receipt');
    }
    const stale=await approved({partnerId,target,data:{...values,name:'Synthetic stale replacement'},reason});
    race=async()=>models.PartnerOffering.update({name:'Concurrent native package'},{where:{id:created.id}});
    assert.equal((await executeMcpOperation(ownerToken,stale.id)).status,'failed');assert.equal((await models.PartnerOffering.findByPk(created.id)).name,'Concurrent native package');
    const hookChange=await approved(fresh({...values,name:'Synthetic webhook revision'}));race=async()=>hook.update({url:'https://example.invalid/rotated-destination?hidden=new'});
    assert.equal((await executeMcpOperation(ownerToken,hookChange.id)).status,'failed');
    await models.PartnerMember.update({role:'agent'},{where:{partnerId,userId:2}});await assert.rejects(getMcpOperation(ownerToken,p.id),error=>error.status===403);
    await models.PartnerMember.update({role:'owner'},{where:{partnerId,userId:2}});assert.equal((await getMcpOperation(ownerToken,p.id)).status,'succeeded');
    await own.reload();await own.update({agreement:{...own.agreement,allowPackages:false}});await assert.rejects(getMcpOperation(ownerToken,p.id),error=>error.status===403);
    await own.update({agreement:{...own.agreement,allowPackages:true,allowIntegrations:true}});
    const visible=await approved(fresh({...values,name:'Synthetic visible integration metadata'}));assert.equal(visible.before.webhook.origin,'https://example.invalid');
    await own.update({agreement:{...own.agreement,allowIntegrations:false}});await assert.rejects(getMcpOperation(ownerToken,visible.id),error=>error.status===403);
    assert.equal((await getMcpOperation(ownerToken,p.id)).status,'succeeded','Hidden integration metadata does not require the disabled integration feature');
    const adminCandidate=await approved(fresh({...values,name:'Must not survive account authority change'}),adminToken,1);
    const offeringCount=await count('partner_offerings');let changedAdmin=false;
    models.PartnerProfile.addHook('beforeFind','synthetic-admin-authority-change',async options=>{
      if(options.transaction&&!changedAdmin){changedAdmin=true;await models.User.update({userTypeId:2},{where:{id:1}});}
    });
    try{await assert.rejects(executeMcpOperation(adminToken,adminCandidate.id),error=>error.status===403);}
    finally{models.PartnerProfile.removeHook('beforeFind','synthetic-admin-authority-change');}
    assert.equal(await count('partner_offerings'),offeringCount,'Account demotion after route authorization must refuse the business commit');
    await models.User.update({userTypeId:1},{where:{id:1}});
    const jwt=(await import('jsonwebtoken')).default,session=jwt.sign({id:2},process.env.JWT_SECRET,{expiresIn:600});const n=await count('mcp_business_receipts');
    const native=await fetch('http://127.0.0.1:'+process.env.PORT+'/api/partners/'+partnerId+'/offerings',{method:'POST',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({kind:'package',name:'Synthetic native UI package',items:values.items,active:true})});
    assert.equal(native.status,200);assert.equal((await native.json()).kind,'package');assert.equal(await count('mcp_business_receipts'),n);
    const final=JSON.parse(await snapshot()),original=JSON.parse(originalBusiness);
    assert.deepEqual(final.bookings,original.bookings);assert.equal(final.orders,0);assert.equal(final.payments,0);assert.equal(final.notifications,0);assert.equal(final.preferences,0);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_partner_packages_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query('DROP DATABASE IF EXISTS "'+database+'" WITH(FORCE)');await admin.end();
  }
});
