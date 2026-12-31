import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';

test('native partner tracking uses exact identities, current permissions, source revisions and atomic recovery without provider sends',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_partner_tracking_'+randomBytes(6).toString('hex');let sequelize,server,blocker,contender,pendingExecution;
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
      if(req.get('user-agent')==='OmniLodge-MCP/1'&&(req.method==='PUT'||req.method==='POST'&&req.path.endsWith('/tracking-links/enable'))){
        if(race){const change=race;race=undefined;await change(req);}
        if(loseResponse){const send=res.json.bind(res);res.json=data=>{if(![200,201].includes(res.statusCode))return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after Partner commit'});};}
      }next();
    }catch(error){next(error);}});
    app.use('/api/partners',(await import('../src/routes/partnerRoutes.ts')).default);
    app.use((error,_req,res,_next)=>{console.error('Synthetic partner settings refusal:',error.message);res.status(error.status??500).json({message:error.message});});
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {prepareMcpOperation,getMcpOperation,reviewOwnMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');

    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    await sequelize.query('CREATE UNIQUE INDEX fixture_partner_members_pair ON partner_members(partner_id,user_id)');
    await sequelize.query('ALTER TABLE partner_members ADD CONSTRAINT fixture_members_partner_fk FOREIGN KEY(partner_id) REFERENCES partner_profiles(id) ON DELETE RESTRICT');
    const partnerId=Number(own.id),reason='Synthetic reviewed tracking activation';
    const count=async table=>Number((await sequelize.query(`SELECT count(*)::int AS n FROM ${table}`))[0][0].n);
    const keys=new Map();
    async function prepared(name,input,token=adminToken){const key=randomUUID(),p=await prepareMcpOperation(token,name,input,key);keys.set(p.id,{key,name,input});return p;}
    async function approved(name,input,token=adminToken,userId=1){const p=await prepared(name,input,token);await approveOwnMcpOperation(p.id,userId,true,p.previewHash);return p;}
    async function recovered(p){const receipts=await count('mcp_business_receipts');loseResponse=true;let lost;try{lost=await executeMcpOperation(adminToken,p.id);}finally{loseResponse=false;}
      assert.equal(lost.status,'unknown',JSON.stringify(lost));assert.equal(await count('mcp_business_receipts'),receipts+1);
      const result=await recoverMcpOperation(adminToken,p.id);assert.equal(result.status,'succeeded',JSON.stringify(result));assert.equal(result.recovery.state,'committed-result-verified');assert.equal(result.result.recovery.repeatedBusinessAction,false);
      assert.equal((await executeMcpOperation(adminToken,p.id)).status,'succeeded');assert.equal(await count('mcp_business_receipts'),receipts+1);return result;}
    const scopedToken=await connect(6),activation={partnerId,userId:7,reason};
    const beforePure=await snapshot(),associationCount=await models.PartnerAffiliate.count();
    const pure=await readCapability(adminToken,'partners.tracking_activation_preview',{partnerId,userId:7});
    assert.equal(pure.status,200);assert.equal(pure.data.before.user.id,7);assert.equal(pure.data.before.member.role,'agent');assert.equal(pure.data.alreadyEnabled,false);
    assert.equal(await snapshot(),beforePure);assert.equal(await models.PartnerAffiliate.count(),associationCount);
    for(const userId of [1,3,4,5,6])await assert.rejects(readCapability(adminToken,'partners.tracking_activation_preview',{partnerId,userId}),error=>error.status===400);
    for(const token of [ownerToken,foreignToken,developerToken,agentToken,upgradedToken,scopedToken])await assert.rejects(readCapability(token,'partners.tracking_activation_preview',{partnerId,userId:7}),error=>error.status===403);
    await assert.rejects(prepared('partners.enable_tracking',activation,readOnly),error=>error.status===403);
    const managerPreview=await readCapability(managerToken,'partners.tracking_activation_preview',{partnerId,userId:7});assert.equal(managerPreview.status,200);
    await models.ConfigValue.create({key:'AFFILIATE_TAG_ASSIGNMENTS',value:JSON.stringify({rules:[{id:'foreign-tags',userId:3,utmSource:'shared',utmMedium:'affiliate',utmCampaign:'homepage'}]})});
    const tagCheck={partnerId,utmSource:'shared',utmMedium:'affiliate',utmCampaign:'homepage'};
    const conflict=await readCapability(ownerToken,'partners.check_tracking_link',tagCheck);assert.equal(conflict.status,200);assert.equal(conflict.data.available,false);assert.equal(conflict.data.conflictCount,1);assert.deepEqual(conflict.data.conflicts,[]);
    assert.ok(!JSON.stringify(conflict).includes('foreign-tags'));const available=await readCapability(ownerToken,'partners.check_tracking_link',{...tagCheck,utmSource:'unclaimed'});assert.equal(available.data.available,true);
    await assert.rejects(readCapability(ownerToken,'partners.check_tracking_link',{...tagCheck,userId:3}),error=>error.status===403);
    await assert.rejects(readCapability(foreignToken,'partners.check_tracking_link',tagCheck),error=>error.status===403);
    assert.equal(await models.PartnerAffiliate.count(),associationCount);assert.equal(await snapshot(),beforePure);
    const hook=await models.PartnerWebhook.create({partnerId,url:'https://synthetic.invalid/partner-hook',secret:'PRIVATE-TRACKING-HOOK',active:true,createdBy:1});
    await sequelize.query('ALTER TABLE partner_events ADD CONSTRAINT fixture_tracking_actor_fk FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE RESTRICT');
    await sequelize.query('ALTER TABLE partner_affiliates ADD CONSTRAINT fixture_tracking_user_fk FOREIGN KEY(user_id) REFERENCES users(id) ON DELETE RESTRICT');
    await sequelize.query('ALTER TABLE partner_affiliates ADD CONSTRAINT fixture_tracking_creator_fk FOREIGN KEY(created_by) REFERENCES users(id) ON DELETE RESTRICT');
    const nativeEvents=await models.PartnerEvent.count(),queued=await models.PartnerDelivery.count();
    const enable=await approved('partners.enable_tracking',activation);assert.ok(!JSON.stringify(enable).includes('PRIVATE-TRACKING-HOOK'));
    assert.equal((await models.PartnerAffiliate.findOne({where:{userId:7}})),null);
    await recovered(enable);const association=await models.PartnerAffiliate.findOne({where:{userId:7}});assert.equal(association.partnerId,partnerId);
    assert.equal(await models.PartnerEvent.count(),nativeEvents+1);assert.equal(await models.PartnerDelivery.count(),queued+1);
    const event=await models.PartnerEvent.findOne({where:{partnerId,type:'tracking_links.enabled'},order:[['id','DESC']]});assert.equal(event.actorId,1);assert.equal(event.data.userId,7);assert.deepEqual(event.data.agreement,agreement);
    assert.equal((await readCapability(agentToken,'partners.check_tracking_link',{...tagCheck,utmSource:'agent-unique'})).status,200);
    await assert.rejects(prepared('partners.enable_tracking',activation),error=>error.status===409);
    const fresh={partnerId,userId:8,reason};
    for(const id of [9,10,11]){
      await models.User.create({id,username:'synthetic-tracking-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-tracking-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:5});
      await models.PartnerMember.create({partnerId,userId:id,role:'owner',active:true});
    }
    const fixtureUserCount=await models.User.count();
    for(const change of [
      async()=>models.PartnerMember.update({role:'developer'},{where:{partnerId,userId:8}}),
      async()=>models.User.update({approved:false},{where:{id:8}}),
      async()=>hook.update({secret:'PRIVATE-ROTATED-HOOK'}),
    ]){
      const p=await approved('partners.enable_tracking',fresh),events=await models.PartnerEvent.count(),queue=await models.PartnerDelivery.count(),receipts=await count('mcp_business_receipts');race=change;
      assert.notEqual((await executeMcpOperation(adminToken,p.id)).status,'succeeded');assert.equal(await models.PartnerAffiliate.findOne({where:{userId:8}}),null);
      assert.equal(await models.PartnerEvent.count(),events);assert.equal(await models.PartnerDelivery.count(),queue);assert.equal(await count('mcp_business_receipts'),receipts);
      assert.notEqual((await recoverMcpOperation(adminToken,p.id)).status,'succeeded');
      await models.PartnerMember.update({role:'owner',active:true},{where:{partnerId,userId:8}});await models.User.update({approved:true},{where:{id:8}});await hook.update({secret:'PRIVATE-TRACKING-HOOK'});
    }
    const foreignAssociation=await approved('partners.enable_tracking',fresh);race=async()=>models.PartnerAffiliate.create({userId:8,partnerId:other.id,effectiveAt:new Date(),createdBy:1});
    assert.notEqual((await executeMcpOperation(adminToken,foreignAssociation.id)).status,'succeeded');assert.equal((await models.PartnerAffiliate.findOne({where:{userId:8}})).partnerId,other.id);await models.PartnerAffiliate.destroy({where:{userId:8}});
    // Failures after the association insert roll back its audit, webhook queue
    // and receipt, then remain uncertain rather than replaying automatically.
    for(const kind of ['audit','receipt']){
      const input={...fresh,userId:kind==='audit'?8:9};
      const p=await approved('partners.enable_tracking',input),events=await models.PartnerEvent.count(),queue=await models.PartnerDelivery.count(),receipts=await count('mcp_business_receipts');
      if(kind==='audit')models.PartnerEvent.addHook('beforeCreate','fixture_tracking_audit',()=>{throw new Error('Synthetic tracking audit refusal');});
      else await sequelize.query("ALTER TABLE mcp_business_receipts ADD CONSTRAINT fixture_tracking_receipt CHECK(capability <> 'partners.enable_tracking') NOT VALID");
      try{assert.equal((await executeMcpOperation(adminToken,p.id)).status,'unknown');}
      finally{if(kind==='audit')models.PartnerEvent.removeHook('beforeCreate','fixture_tracking_audit');else await sequelize.query('ALTER TABLE mcp_business_receipts DROP CONSTRAINT fixture_tracking_receipt');}
      assert.equal(await models.PartnerAffiliate.findOne({where:{userId:input.userId}}),null);assert.equal(await models.PartnerEvent.count(),events);assert.equal(await models.PartnerDelivery.count(),queue);assert.equal(await count('mcp_business_receipts'),receipts);
      assert.notEqual((await recoverMcpOperation(adminToken,p.id)).status,'succeeded');
      await assert.rejects(prepared('partners.enable_tracking',input),error=>error.status===409,'An uncertain action cannot be retried under a fresh key');
    }
    const demotion=await approved('partners.enable_tracking',{...fresh,userId:10});let demoted=false;
    models.User.addHook('beforeFind','fixture_tracking_demote',async options=>{if(options.transaction&&!demoted){demoted=true;await models.User.update({userTypeId:2},{where:{id:1}});}});
    try{await assert.rejects(executeMcpOperation(adminToken,demotion.id),error=>error.status===403);}finally{models.User.removeHook('beforeFind','fixture_tracking_demote');}
    assert.equal(await models.PartnerAffiliate.findOne({where:{userId:10}}),null);await models.User.update({userTypeId:1},{where:{id:1}});
    // Account and target-role changes are fenced before the partner lock,
    // avoiding a role/partner lock-order cycle with another owner's settings.
    const final=await approved('partners.enable_tracking',{...fresh,userId:11},managerToken,5);let announce,release,observed=false;const reached=new Promise(resolve=>{announce=resolve;}),gate=new Promise(resolve=>{release=resolve;});
    blocker=new pg.Client({...localPgOptions(),database});await blocker.connect();await blocker.query("SET lock_timeout='200ms'");
    models.PartnerProfile.addHook('afterFind','fixture_tracking_lock_fence',async(row,options)=>{if(options.transaction&&options.lock&&row&&Number(row.id)===partnerId&&!observed){observed=true;announce();await gate;}});
    const fallback=setTimeout(release,5000);
    pendingExecution=executeMcpOperation(managerToken,final.id);
    try{
      await Promise.race([reached,pendingExecution.then(()=>{throw new Error('Activation ended before reaching its native lock fence');})]);
      for(const sql of ["UPDATE users SET approved=false WHERE id=11","UPDATE \"userTypes\" SET slug='volunteer' WHERE id=5"])
        await assert.rejects(blocker.query(sql),error=>error.code==='55P03');
      release();assert.equal((await pendingExecution).status,'succeeded');pendingExecution=undefined;
    }finally{release();clearTimeout(fallback);models.PartnerProfile.removeHook('afterFind','fixture_tracking_lock_fence');}
    assert.equal(observed,true);assert.equal((await models.PartnerAffiliate.findOne({where:{userId:11}})).partnerId,partnerId);
    assert.equal((await models.PartnerEvent.findOne({where:{partnerId,type:'tracking_links.enabled'},order:[['id','DESC']]})).actorId,5);
    const entry=keys.get(enable.id);await models.PartnerMember.create({partnerId:other.id,userId:1,role:'owner',active:true});await models.User.update({userTypeId:2},{where:{id:1}});
    for(const check of [()=>getMcpOperation(adminToken,enable.id),()=>getMcpOperation(adminToken,entry.key,true),()=>reviewOwnMcpOperation(enable.id,1),()=>approveOwnMcpOperation(enable.id,1,true,enable.previewHash),()=>executeMcpOperation(adminToken,enable.id),()=>recoverMcpOperation(adminToken,enable.id),()=>prepareMcpOperation(adminToken,entry.name,entry.input,entry.key)])await assert.rejects(check,error=>error.status===403);
    await models.User.update({userTypeId:1},{where:{id:1}});assert.equal((await getMcpOperation(adminToken,enable.id)).status,'succeeded');
    const jwt=(await import('jsonwebtoken')).default,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600}),base='http://127.0.0.1:'+process.env.PORT;
    await own.reload();const receipts=await count('mcp_business_receipts'),events=await models.PartnerEvent.count();
    const response=await fetch(base+`/api/partners/${partnerId}/tracking-links/enable`,{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({userId:7,version:own.version,reason})});assert.equal(response.status,200,await response.clone().text());assert.equal((await response.json()).alreadyEnabled,true);
    assert.equal(await count('mcp_business_receipts'),receipts);assert.equal(await models.PartnerEvent.count(),events);
    assert.equal(await models.User.count(),fixtureUserCount);
    assert.equal(JSON.stringify((await models.PartnerBooking.findAll({order:[['id','ASC']]})).map(row=>row.toJSON())),JSON.stringify(JSON.parse(originalBusiness).bookings));
    assert.equal(await models.PartnerPayment.count(),0);assert.equal(await models.StorefrontOrder.count(),0);assert.equal(await models.PartnerEmailNotification.count(),0);assert.equal(await models.PartnerCredential.count(),0);
  }finally{
    if(blocker){await blocker.query('SELECT pg_advisory_unlock_all()').catch(()=>{});if(pendingExecution)await pendingExecution;await blocker.end();}if(contender)await contender.end();
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_partner_tracking_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
