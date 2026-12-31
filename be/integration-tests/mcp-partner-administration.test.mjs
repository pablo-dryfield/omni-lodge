import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';

test('native partner administration binds companies, agreements and team access to current authority, source revisions and atomic recovery',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_partner_admin_'+randomBytes(6).toString('hex');let sequelize,server,blocker,contender,pendingExecution;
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
      if(req.get('user-agent')==='OmniLodge-MCP/1'&&(req.method==='PUT'||req.method==='POST'&&(req.path==='/api/partners'||req.path.endsWith('/members')))){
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
    const partnerId=Number(own.id),reason='Synthetic reviewed company administration';
    const count=async table=>Number((await sequelize.query(`SELECT count(*)::int AS n FROM ${table}`))[0][0].n);
    const keys=new Map();
    async function prepared(name,input,token=adminToken){const key=randomUUID(),p=await prepareMcpOperation(token,name,input,key);keys.set(p.id,{key,name,input});return p;}
    async function approved(name,input,token=adminToken,userId=1){const p=await prepared(name,input,token);await approveOwnMcpOperation(p.id,userId,true,p.previewHash);return p;}
    async function recovered(p){const receipts=await count('mcp_business_receipts');loseResponse=true;let lost;try{lost=await executeMcpOperation(adminToken,p.id);}finally{loseResponse=false;}
      assert.equal(lost.status,'unknown',JSON.stringify(lost));assert.equal(await count('mcp_business_receipts'),receipts+1);
      const result=await recoverMcpOperation(adminToken,p.id);assert.equal(result.status,'succeeded',JSON.stringify(result));assert.equal(result.recovery.state,'committed-result-verified');assert.equal(result.result.recovery.repeatedBusinessAction,false);
      assert.equal((await executeMcpOperation(adminToken,p.id)).status,'succeeded');assert.equal(await count('mcp_business_receipts'),receipts+1);return result;}
    const scopedToken=await connect(6);
    const channel=await models.Channel.create({name:'Synthetic new company channel',description:'Synthetic',apiKey:'PRIVATE-CHANNEL-API-KEY',apiSecret:'PRIVATE-CHANNEL-API-SECRET',paymentMethodId:method.id,createdBy:1});
    const create={channelId:Number(channel.id),draftId:randomUUID(),agreement:{productIds:[Number(product.id)],allowPackages:true,commissionPercent:10},reason};
    const companyCount=await models.PartnerProfile.count(),eventCount=await models.PartnerEvent.count();
    const pure=await readCapability(adminToken,'partners.creation_preview',createInput(create));
    assert.equal(pure.status,200);assert.equal(pure.data.proposed.agreement.paymentModes[0],'platform');
    assert.equal(await models.PartnerProfile.count(),companyCount);assert.equal(await models.PartnerEvent.count(),eventCount);
    assert.ok(!JSON.stringify(pure).includes('PRIVATE-CHANNEL-API'));
    function createInput(value){const{reason,...input}=value;return input;}
    for(const token of [ownerToken,foreignToken,developerToken,agentToken,upgradedToken,scopedToken]){
      await assert.rejects(prepared('partners.create_company',create,token),error=>error.status===403);
      await assert.rejects(readCapability(token,'partners.creation_preview',createInput(create)),error=>error.status===403);
    }
    await assert.rejects(prepared('partners.create_company',{...create,createdBy:2}),error=>error.status===400);
    await assert.rejects(prepared('partners.create_company',{...create,agreement:{...create.agreement,unknownProviderSecret:'forbidden'}}),error=>error.status===400);
    const creation=await prepared('partners.create_company',create);
    await assert.rejects(executeMcpOperation(adminToken,creation.id),/approv/i);
    await assert.rejects(prepared('partners.create_company',{...create,draftId:randomUUID(),reason:'Different reason, identical company'}),/identical action/);
    await approveOwnMcpOperation(creation.id,1,true,creation.previewHash);const created=await recovered(creation);
    const createdId=Number(created.result.data.id),company=await models.PartnerProfile.findByPk(createdId);
    assert.ok(company);assert.equal(company.channelId,Number(channel.id));assert.equal(company.createdBy,1);assert.equal(company.name,channel.name);
    assert.equal(company.publicCode,creation.before.publicCode);assert.equal(company.agreement.allowPackages,true);
    assert.equal(await models.PartnerProfile.count(),companyCount+1);assert.equal(await models.PartnerMember.count({where:{partnerId:createdId}}),0);
    assert.equal(await models.PartnerCredential.count(),0);assert.equal(await models.PartnerDelivery.count(),0);
    await assert.rejects(prepared('partners.create_company',{...create,draftId:randomUUID()}),error=>error.status===409);
    const {encryptSecret}=await import('../src/services/configEncryptionService.ts');
    const webhook=await models.PartnerWebhook.create({partnerId,url:'https://partner.example.invalid/events',secret:encryptSecret('PRIVATE-HOOK-SIGNING-KEY'),active:true});
    const otherProduct=await models.Product.create({name:'Second synthetic experience',price:222,productTypeId:700,createdBy:1,status:true});
    const agreementChange={partnerId,changes:{productIds:[Number(product.id),Number(otherProduct.id)],commissionRule:{type:'percentage',basis:'booking',value:18},
      productCommissions:[{productId:Number(otherProduct.id),rule:{type:'fixed',basis:'person',value:25}}],commissionPercent:12,creditLimit:5000,paymentModes:['platform','partner','arrival'],connectSplit:true,
      allowBookingCreation:true,allowIntegrations:true,allowPackages:true,allowCancellation:true,allowAmendment:true,allowRefunds:true,cancellationHours:12,allowedOrigins:['https://partner.example.invalid']},status:'suspended',reason};
    const agreementPreview=await readCapability(adminToken,'partners.agreement_preview',(({reason,...input})=>input)(agreementChange));assert.equal(agreementPreview.status,200);
    assert.equal(agreementPreview.data.before.partner.version,1);assert.ok(!JSON.stringify(agreementPreview).includes('PRIVATE-HOOK-SIGNING-KEY'));
    const agreementSave=await approved('partners.update_agreement',agreementChange);assert.ok(agreementSave.effects.some(x=>x.includes('partner.example.invalid')));
    const queueBefore=await models.PartnerDelivery.count();await recovered(agreementSave);await own.reload();
    assert.equal(own.status,'suspended');assert.equal(own.version,2);assert.equal(own.agreement.creditLimit,5000);assert.deepEqual(own.agreement.productCommissions,agreementChange.changes.productCommissions);
    assert.equal(await models.PartnerDelivery.count(),queueBefore+1);
    const {affiliatePartnerLinks}=await import('../src/services/partners/partnerAffiliateService.ts');
    const history=(await affiliatePartnerLinks([2],undefined,true)).get(2).history;
    assert.deepEqual(history.at(-1).agreement,own.agreement);assert.equal(history.at(-1).status,'suspended');
    const active=await approved('partners.update_agreement',{partnerId,status:'active',reason});assert.equal((await executeMcpOperation(adminToken,active.id)).status,'succeeded');await own.reload();
    assert.equal(own.status,'active');assert.equal(own.agreement.creditLimit,5000);
    await assert.rejects(prepared('partners.update_agreement',{partnerId,status:'active',reason}),error=>error.status===409);
    for(const input of [{changes:{commissionRule:{type:'percentage',basis:'booking',value:101}}},{changes:{allowedOrigins:['http://insecure.example.invalid']}},{changes:{productIds:[999999]}}])
      await assert.rejects(prepared('partners.update_agreement',{partnerId,...input,reason}),error=>error.status===400);
    for(const token of [ownerToken,developerToken,agentToken,scopedToken])await assert.rejects(prepared('partners.update_agreement',{partnerId,status:'suspended',reason},token),error=>error.status===403);
    await models.User.create({id:9,username:'synthetic-unapproved-login',firstName:'Synthetic',lastName:'Unapproved',email:'target@example.invalid',password:randomBytes(32).toString('base64url'),status:true,approved:false,userTypeId:2});
    const memberInput={partnerId,target:{type:'email',email:'target@example.invalid'},role:'developer',active:true,reason};
    const member=await approved('partners.save_member',memberInput);assert.equal(member.change.userId,9);assert.ok(member.effects.some(x=>x.includes('not approved')));await recovered(member);
    assert.equal(await models.PartnerMember.count({where:{partnerId,userId:9}}),1);assert.equal((await models.User.findByPk(9)).approved,false);
    for(const[role,enabled]of [['agent',false],['owner',true]]){const p=await approved('partners.save_member',{partnerId,target:{type:'userId',userId:9},role,active:enabled,reason});assert.equal((await executeMcpOperation(adminToken,p.id)).status,'succeeded');
      const m=await models.PartnerMember.findOne({where:{partnerId,userId:9}});assert.equal(m.role,role);assert.equal(m.active,enabled);}
    await assert.rejects(prepared('partners.save_member',{partnerId,target:{type:'userId',userId:9},role:'owner',active:true,reason}),error=>error.status===409);
    for(const token of [ownerToken,foreignToken,developerToken,agentToken,scopedToken])await assert.rejects(prepared('partners.save_member',{...memberInput,active:false},token),error=>error.status===403);
    // Exact user identity remains bound if its email changes after review.
    const emailRace=await approved('partners.save_member',{...memberInput,active:false});race=async()=>models.User.update({email:'changed-target@example.invalid'},{where:{id:9}});
    assert.equal((await executeMcpOperation(adminToken,emailRace.id)).status,'failed');assert.equal((await models.PartnerMember.findOne({where:{partnerId,userId:9}})).active,true);
    const inactiveRace=await approved('partners.save_member',{partnerId,target:{type:'userId',userId:9},role:'agent',active:false,reason});
    race=async()=>models.User.update({status:false},{where:{id:9}});assert.equal((await executeMcpOperation(adminToken,inactiveRace.id)).status,'failed');
    assert.equal((await models.PartnerMember.findOne({where:{partnerId,userId:9}})).active,true);await models.User.update({status:true},{where:{id:9}});
    const hookRace=await approved('partners.update_agreement',{partnerId,changes:{creditLimit:6000},reason}),beforeHookQueue=await models.PartnerDelivery.count();
    race=async()=>webhook.update({url:'https://changed-partner.example.invalid/events'});assert.equal((await executeMcpOperation(adminToken,hookRace.id)).status,'failed');await own.reload();assert.equal(own.agreement.creditLimit,5000);assert.equal(await models.PartnerDelivery.count(),beforeHookQueue);
    const staleChannel=await models.Channel.create({name:'Synthetic stale channel',description:'Synthetic',apiKey:'hidden',apiSecret:'hidden',paymentMethodId:method.id,createdBy:1});
    const staleCreate=await approved('partners.create_company',{...create,channelId:Number(staleChannel.id),draftId:randomUUID()});race=async()=>staleChannel.update({name:'Concurrent channel name'});
    assert.equal((await executeMcpOperation(adminToken,staleCreate.id)).status,'failed');assert.equal(await models.PartnerProfile.count({where:{channelId:staleChannel.id}}),0);
    // Creation and existing-company changes both reject authority cached before demotion.
    const authorityCreate=await approved('partners.create_company',{...create,channelId:Number(staleChannel.id),draftId:randomUUID()});let actorChanged=false;
    models.User.addHook('beforeFind','fixture_admin_create_demoted',async options=>{if(options.transaction&&!actorChanged){actorChanged=true;await models.User.update({userTypeId:2},{where:{id:1}});}});
    try{await assert.rejects(executeMcpOperation(adminToken,authorityCreate.id),error=>error.status===403);}finally{models.User.removeHook('beforeFind','fixture_admin_create_demoted');}
    assert.equal(actorChanged,true);assert.equal(await models.PartnerProfile.count({where:{channelId:staleChannel.id}}),0);await models.User.update({userTypeId:1},{where:{id:1}});
    const authorityAgreement=await approved('partners.update_agreement',{partnerId,changes:{creditLimit:7000},reason});let changed=false;
    models.User.addHook('beforeFind','fixture_admin_agreement_demoted',async options=>{if(options.transaction&&!changed){changed=true;await models.User.update({userTypeId:2},{where:{id:1}});}});
    try{await assert.rejects(executeMcpOperation(adminToken,authorityAgreement.id),error=>error.status===403);}finally{models.User.removeHook('beforeFind','fixture_admin_agreement_demoted');}
    await own.reload();assert.equal(own.agreement.creditLimit,5000);await models.User.update({userTypeId:1},{where:{id:1}});
    const rollback=await approved('partners.save_member',{partnerId,target:{type:'userId',userId:9},role:'developer',active:false,reason});
    const beforeRollbackEvents=await models.PartnerEvent.count(),beforeRollbackQueue=await models.PartnerDelivery.count(),beforeRollbackReceipts=await count('mcp_business_receipts');
    models.PartnerEvent.addHook('beforeCreate','fixture_admin_audit_failure',()=>{throw new Error('Synthetic native audit persistence failure');});
    try{assert.equal((await executeMcpOperation(adminToken,rollback.id)).status,'unknown');}finally{models.PartnerEvent.removeHook('beforeCreate','fixture_admin_audit_failure');}
    assert.equal((await models.PartnerMember.findOne({where:{partnerId,userId:9}})).active,true);assert.equal(await models.PartnerEvent.count(),beforeRollbackEvents);assert.equal(await models.PartnerDelivery.count(),beforeRollbackQueue);assert.equal(await count('mcp_business_receipts'),beforeRollbackReceipts);
    assert.notEqual((await recoverMcpOperation(adminToken,rollback.id)).status,'succeeded');
    // A receipt failure happens after native writes/audit/queue work. All three
    // families must roll back together and remain uncertain without replay.
    const receiptCases=[
      ['partners.create_company',{...create,channelId:Number(staleChannel.id),draftId:randomUUID()}],
      ['partners.update_agreement',{partnerId,changes:{creditLimit:8888},reason}],
      ['partners.save_member',{partnerId,target:{type:'userId',userId:9},role:'agent',active:false,reason}],
    ];
    await sequelize.query("ALTER TABLE mcp_business_receipts ADD CONSTRAINT fixture_admin_receipt_reject CHECK(capability NOT IN ('partners.create_company','partners.update_agreement','partners.save_member')) NOT VALID");
    try{
      for(const[name,input]of receiptCases){
        const p=await approved(name,input),events=await models.PartnerEvent.count(),queued=await models.PartnerDelivery.count(),receipts=await count('mcp_business_receipts');
        assert.equal((await executeMcpOperation(adminToken,p.id)).status,'unknown');
        assert.equal(await models.PartnerProfile.count({where:{channelId:staleChannel.id}}),0);await own.reload();assert.equal(own.agreement.creditLimit,5000);
        const m=await models.PartnerMember.findOne({where:{partnerId,userId:9}});assert.equal(m.role,'owner');assert.equal(m.active,true);
        assert.equal(await models.PartnerEvent.count(),events);assert.equal(await models.PartnerDelivery.count(),queued);assert.equal(await count('mcp_business_receipts'),receipts);
        assert.notEqual((await recoverMcpOperation(adminToken,p.id)).status,'succeeded');
      }
    }finally{await sequelize.query('ALTER TABLE mcp_business_receipts DROP CONSTRAINT fixture_admin_receipt_reject');}
    // Match the native migration's audit-actor FK. Concurrent native tracking
    // changes must not deadlock a delegated owner or administrator settings save.
    await sequelize.query('ALTER TABLE partner_events ADD CONSTRAINT fixture_admin_actor_fk FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE RESTRICT');
    const concurrencyJwt=(await import('jsonwebtoken')).default,concurrencySession=concurrencyJwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600});
    const nativeBase='http://127.0.0.1:'+process.env.PORT;
    for(const mode of ['owner-tracking','administrator-audit-fk']){
      const ownerMode=mode==='owner-tracking',token=ownerMode?ownerToken:adminToken,actorId=ownerMode?2:1;
      const config=await prepared('partners.update_payment_details',{partnerId,changes:{companyName:'Concurrent native '+mode},reason},token);await approveOwnMcpOperation(config.id,actorId,true,config.previewHash);
      let signalParent,signalUser,parentObserved=false,userObserved=false;
      const parentHeld=new Promise(resolve=>{signalParent=resolve;}),userHeld=new Promise(resolve=>{signalUser=resolve;});
      const fallback=setTimeout(()=>{signalParent();signalUser();},3000);
      models.PartnerProfile.addHook('afterFind','fixture_concurrent_parent',async(row,options)=>{
        if(options.transaction&&options.lock&&row&&Number(row.id)===partnerId&&!parentObserved){parentObserved=true;signalParent();await userHeld;}
      });
      models.User.addHook('afterFind','fixture_concurrent_user',async(row,options)=>{
        if(!options.transaction||!options.lock||!row)return;
        const selected=Array.isArray(row)?row:[row];
        if(selected.some(u=>Number(u.id)===(ownerMode?2:1))&&!userObserved){userObserved=true;signalUser();}
      });
      try{
        await own.reload();
        const nativeCall=()=>fetch(nativeBase+`/api/partners/${partnerId}/tracking-links/enable`,{method:'POST',headers:{authorization:'Bearer '+concurrencySession,'content-type':'application/json'},
          body:JSON.stringify({userId:ownerMode?2:7,version:own.version,reason})});
        let delegated,native;
        if(ownerMode){delegated=executeMcpOperation(token,config.id);await parentHeld;native=nativeCall();}
        else{native=nativeCall();await parentHeld;delegated=executeMcpOperation(token,config.id);}
        const[result,response]=await Promise.all([delegated,native]);
        assert.equal(response.status,200,await response.clone().text());assert.equal(result.status,'succeeded',JSON.stringify(result));assert.equal(parentObserved,true);assert.equal(userObserved,true);
      }finally{clearTimeout(fallback);models.PartnerProfile.removeHook('afterFind','fixture_concurrent_parent');models.User.removeHook('afterFind','fixture_concurrent_user');}
    }
    // Stored creation/agreement/member data is inaccessible after authority loss,
    // even when the account retains the Partners page and another company membership.
    await models.PartnerMember.create({partnerId:Number(other.id),userId:1,role:'owner',active:true});await models.User.update({userTypeId:2},{where:{id:1}});
    for(const saved of [creation,agreementSave,member]){
      const entry=keys.get(saved.id);
      for(const check of [()=>getMcpOperation(adminToken,saved.id),()=>getMcpOperation(adminToken,entry.key,true),()=>reviewOwnMcpOperation(saved.id,1),()=>approveOwnMcpOperation(saved.id,1,true,saved.previewHash),()=>executeMcpOperation(adminToken,saved.id),()=>recoverMcpOperation(adminToken,saved.id),()=>prepareMcpOperation(adminToken,entry.name,entry.input,entry.key)])await assert.rejects(check,error=>error.status===403);
    }
    await models.User.update({userTypeId:1},{where:{id:1}});assert.equal((await getMcpOperation(adminToken,creation.id)).status,'succeeded');
    await models.UserTypeProductType.create({userTypeId:1,productTypeId:700});await assert.rejects(getMcpOperation(adminToken,agreementSave.id),error=>error.status===403);await models.UserTypeProductType.destroy({where:{userTypeId:1}});
    // Current native UI contracts retain their authenticated identity, ordinary
    // public-code generation and no delegated receipt.
    const jwt=(await import('jsonwebtoken')).default,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600}),base='http://127.0.0.1:'+process.env.PORT;
    const nativeChannel=await models.Channel.create({name:'Native UI company',description:'Synthetic',apiKey:'hidden',apiSecret:'hidden',paymentMethodId:method.id,createdBy:1});
    const receipts=await count('mcp_business_receipts');
    const native=await fetch(base+'/api/partners',{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({channelId:Number(nativeChannel.id),agreement,draftId:randomUUID(),createdBy:2})});
    assert.equal(native.status,201,await native.clone().text());const nativeId=(await native.json()).id;assert.equal((await models.PartnerProfile.findByPk(nativeId)).createdBy,1);assert.equal(await count('mcp_business_receipts'),receipts);
    const nativeMember=await fetch(base+`/api/partners/${nativeId}/members`,{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({userId:9,role:'agent',active:true})});assert.equal(nativeMember.status,200,await nativeMember.clone().text());assert.equal(await count('mcp_business_receipts'),receipts);
    assert.equal(JSON.stringify((await models.PartnerBooking.findAll({order:[['id','ASC']]})).map(row=>row.toJSON())),JSON.stringify(JSON.parse(originalBusiness).bookings));
    assert.equal(await models.PartnerPayment.count(),0);assert.equal(await models.StorefrontOrder.count(),0);assert.equal(await models.PartnerEmailNotification.count(),0);assert.equal(await models.PartnerCredential.count(),0);
  }finally{
    if(blocker){await blocker.query('SELECT pg_advisory_unlock_all()').catch(()=>{});if(pendingExecution)await pendingExecution;await blocker.end();}if(contender)await contender.end();
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_partner_admin_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
