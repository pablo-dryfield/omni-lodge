import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';

test('native partner link saves fence attribution, current membership and destinations with atomic history and recoverable results',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_partner_links_'+randomBytes(6).toString('hex');let sequelize,server,blocker,contender,pendingExecution;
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
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ModuleAction','RoleModulePermission','RolePagePermission','ConfigKey','ConfigValue','ConfigHistory','Product','ProductType','ProductAddon','Addon','ProductPrice','ChannelProductPrice','Currency','CurrencyExchangeRate','PaymentMethod','Channel','Guest','Booking','BookingAddon','BookingUtmCatalog','AffiliatePayoutLog','StorefrontOrder','StorefrontOrderItem'])await syncModel(name,(await import(`../src/models/${name}.ts`)).default);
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
      if(req.get('user-agent')==='OmniLodge-MCP/1'&&(req.method==='PUT'||req.method==='POST'&&/\/tracking-links$/.test(req.path))){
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
    async function recovered(p,token=adminToken){const receipts=await count('mcp_business_receipts');loseResponse=true;let lost;try{lost=await executeMcpOperation(token,p.id);}finally{loseResponse=false;}
      assert.equal(lost.status,'unknown',JSON.stringify(lost));assert.equal(await count('mcp_business_receipts'),receipts+1);
      const result=await recoverMcpOperation(token,p.id);assert.equal(result.status,'succeeded',JSON.stringify(result));assert.equal(result.recovery.state,'committed-result-verified');assert.equal(result.result.recovery.repeatedBusinessAction,false);
      assert.equal((await executeMcpOperation(token,p.id)).status,'succeeded');assert.equal(await count('mcp_business_receipts'),receipts+1);return result;}
    const scopedToken=await connect(6),name='partners.save_tracking_link';
    const {CONFIG_DEFINITION_MAP}=await import('../src/config/appConfigRegistry.ts');
    for(const key of ['AFFILIATE_TAG_ASSIGNMENTS','AFFILIATE_LINK_DESTINATIONS']){
      const d=CONFIG_DEFINITION_MAP.get(key);assert.ok(d);
      await models.ConfigKey.create({key,label:d.label,category:d.category,valueType:d.valueType,isEditable:true,isSecret:false});
    }
    const configService=await import('../src/services/configService.ts');
    const tags={utmSource:'synthetic-partner',utmMedium:'affiliate',utmCampaign:'homepage'};
    const draft=(overrides={})=>({partnerId,userId:2,draftId:randomUUID(),label:'Synthetic link',destinationUrl:'https://krawlthroughkrakow.com/?utm_source=OLD&utm_medium=OLD',...tags,reason,...overrides});
    const readInput=input=>{const{reason,...form}=input;return form;};
    const base=draft(),configBefore=await models.ConfigValue.findByPk('AFFILIATE_TAG_ASSIGNMENTS'),eventsBefore=await models.PartnerEvent.count();
    const preview=await readCapability(ownerToken,'partners.tracking_link_preview',readInput(base));
    assert.equal(preview.status,200);assert.equal(preview.data.before,null);assert.equal(preview.data.proposed.id,base.draftId);
    const url=new URL(preview.data.proposed.url);assert.equal(url.searchParams.get('utm_source'),tags.utmSource);assert.equal(url.searchParams.getAll('utm_source').length,1);
    assert.equal(await models.ConfigValue.findByPk('AFFILIATE_TAG_ASSIGNMENTS'),configBefore);assert.equal(await models.ConfigHistory.count(),0);assert.equal(await models.PartnerEvent.count(),eventsBefore);
    await assert.rejects(prepared(name,base,readOnly),error=>error.status===403);
    for(const token of [foreignToken,developerToken,agentToken,upgradedToken,scopedToken])await assert.rejects(readCapability(token,'partners.tracking_link_preview',readInput(base)),error=>error.status===403);
    await assert.rejects(prepared(name,{...base,userId:3},ownerToken),error=>error.status===403);
    await assert.rejects(prepared(name,{...base,destinationUrl:'https://unapproved.invalid/'},ownerToken),error=>error.status===400);
    await assert.rejects(prepared(name,{...base,utmSource:'bad,tag'},ownerToken),error=>error.status===400);
    await assert.rejects(prepared(name,{...base,draftId:undefined},ownerToken),error=>error.status===400);
    const p=await prepared(name,base,ownerToken);await assert.rejects(executeMcpOperation(ownerToken,p.id),/approv/i);
    await assert.rejects(prepared(name,{...base,reason:'Same link, another explanation'},ownerToken),error=>error.status===409);
    await assert.rejects(prepared(name,{...base,draftId:randomUUID()},ownerToken),error=>error.status===409);
    await approveOwnMcpOperation(p.id,2,true,p.previewHash);const saved=await recovered(p,ownerToken);
    assert.equal(saved.result.data.link.id,base.draftId);assert.ok(saved.result.data.link.validFrom);assert.ok(saved.result.data.link.version);
    let rules=configService.getConfigValue('AFFILIATE_TAG_ASSIGNMENTS').rules;assert.equal(rules.length,1);assert.equal(rules[0].id,base.draftId);
    assert.equal(await models.ConfigHistory.count(),1);assert.equal(await models.PartnerEvent.count(),eventsBefore+1);
    assert.equal((await models.ConfigHistory.findOne()).actorId,2);
    const event=await models.PartnerEvent.findOne({where:{type:'tracking_link.saved'}});assert.equal(event.actorId,2);assert.equal(event.data.before,null);
    await assert.rejects(prepared(name,base,ownerToken),error=>error.status===409);
    await assert.rejects(prepared(name,{...base,draftId:randomUUID()},ownerToken),error=>error.status===409);
    const existing=saved.result.data.link,{draftId,...withoutDraft}=base;
    const edit={...withoutDraft,id:existing.id,version:existing.version,label:'Renamed link'};
    const editP=await approved(name,edit,ownerToken,2);await recovered(editP,ownerToken);
    rules=configService.getConfigValue('AFFILIATE_TAG_ASSIGNMENTS').rules;assert.equal(rules.length,1);assert.equal(rules[0].label,'Renamed link');assert.equal(rules[0].validFrom,existing.validFrom);
    await assert.rejects(prepared(name,edit,ownerToken),error=>error.status===409);
    // Tags already used by bookings remain immutable; label/destination edits
    // do not rewrite or re-price the historical booking itself.
    const current=(await readCapability(ownerToken,'partners.tracking_links',{partnerId})).data.links[0];
    const booked=await models.Booking.create({platform:'OmniLodge',platformBookingId:'SYNTHETIC-LINK-BOOKING',guestName:'Synthetic guest',productId:product.id,partySizeTotal:1,status:'confirmed',...tags,sourceReceivedAt:new Date()});
    await assert.rejects(prepared(name,{...edit,version:current.version,utmCampaign:'changed'},ownerToken),error=>error.status===409);
    const bookedBefore=(await models.Booking.findByPk(booked.id,{raw:true}));
    const labelP=await approved(name,{...edit,version:current.version,label:'Keeps booking attribution'},ownerToken,2);await recovered(labelP,ownerToken);
    assert.deepEqual(await models.Booking.findByPk(booked.id,{raw:true}),bookedBefore);
    // Foreign combinations are rejected without revealing assignment IDs.
    await models.ConfigValue.update({value:JSON.stringify({rules:[...configService.getConfigValue('AFFILIATE_TAG_ASSIGNMENTS').rules,{id:'PRIVATE-OTHER-LINK',userId:3,...tags,utmSource:'foreign'}]})},{where:{key:'AFFILIATE_TAG_ASSIGNMENTS'}});
    await assert.rejects(prepared(name,draft({utmSource:'foreign'}),ownerToken),error=>error.status===409&&!error.message.includes('PRIVATE-OTHER-LINK'));
    await models.PartnerAffiliate.create({partnerId,userId:7,effectiveAt:new Date(),createdBy:1});
    const hook=await models.PartnerWebhook.create({partnerId,url:'https://synthetic.invalid/partner-hook',secret:'PRIVATE-LINK-HOOK',active:true,createdBy:1});
    await sequelize.query('ALTER TABLE partner_events ADD CONSTRAINT fixture_links_actor_fk FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE RESTRICT');
    await sequelize.query('ALTER TABLE config_history ADD CONSTRAINT fixture_links_history_actor_fk FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE RESTRICT');
    const agentP=await approved(name,draft({userId:7,utmSource:'agent'}),agentToken,7);assert.ok(!JSON.stringify(agentP).includes('PRIVATE-LINK-HOOK'));
    const queued=await models.PartnerDelivery.count();await recovered(agentP,agentToken);assert.equal(await models.PartnerDelivery.count(),queued+1);
    const adminSaved=await approved(name,draft({utmSource:'admin-retained-history'}));await recovered(adminSaved);
    await models.PartnerMember.update({active:false},{where:{partnerId,userId:2}});await own.update({status:'suspended'});
    assert.equal((await getMcpOperation(adminToken,adminSaved.id)).status,'succeeded');assert.equal((await executeMcpOperation(adminToken,adminSaved.id)).status,'succeeded');
    await models.PartnerMember.update({active:true},{where:{partnerId,userId:2}});await own.update({status:'active'});
    // Direct native edits and global destination changes invalidate the saved
    // preview after gateway authentication, before the delegated commit.
    for(const [kind,change]of [
      ['membership',()=>models.PartnerMember.update({active:false},{where:{partnerId,userId:2}})],
      ['hook',()=>hook.update({secret:'PRIVATE-CHANGED-HOOK'})],
      ['destination',()=>configService.updateConfigValue({key:'AFFILIATE_LINK_DESTINATIONS',value:{destinations:[{label:'Food',url:'https://foodtourkrakow.com/'}]},actorId:1,reason:'Synthetic destination change'})],
      ['assignment',()=>configService.updateConfigValue({key:'AFFILIATE_TAG_ASSIGNMENTS',value:{rules:[...configService.getConfigValue('AFFILIATE_TAG_ASSIGNMENTS').rules,{id:randomUUID(),userId:3,utmSource:randomUUID(),utmMedium:'affiliate',utmCampaign:'other'}]},actorId:1,reason:'Synthetic independent assignment'})],
    ]){
      const input=draft({utmSource:'race-'+kind}),operation=await approved(name,input,ownerToken,2),beforeAssignments=(await models.ConfigValue.findByPk('AFFILIATE_TAG_ASSIGNMENTS')).value;
      race=change;
      if(kind==='membership')await assert.rejects(executeMcpOperation(ownerToken,operation.id),error=>error.status===403);
      else assert.notEqual((await executeMcpOperation(ownerToken,operation.id)).status,'succeeded');
      const afterRules=JSON.parse((await models.ConfigValue.findByPk('AFFILIATE_TAG_ASSIGNMENTS')).value).rules;assert.ok(!afterRules.some(rule=>rule.id===input.draftId));
      if(kind!=='assignment')assert.equal((await models.ConfigValue.findByPk('AFFILIATE_TAG_ASSIGNMENTS')).value,beforeAssignments);
      await models.PartnerMember.update({active:true},{where:{partnerId,userId:2}});await hook.update({secret:'PRIVATE-LINK-HOOK'});
      if(kind==='destination')await configService.updateConfigValue({key:'AFFILIATE_LINK_DESTINATIONS',value:{destinations:[{label:'KTK',url:'https://krawlthroughkrakow.com/'},{label:'Food',url:'https://foodtourkrakow.com/'}]},actorId:1,reason:'Restore synthetic destinations'});
    }
    for(const failure of ['audit','receipt']){
      const input=draft({utmSource:'failure-'+failure}),operation=await approved(name,input,ownerToken,2);
      const before=(await models.ConfigValue.findByPk('AFFILIATE_TAG_ASSIGNMENTS')).value,history=await models.ConfigHistory.count(),events=await models.PartnerEvent.count(),queue=await models.PartnerDelivery.count();
      if(failure==='audit')models.PartnerEvent.addHook('beforeCreate','fixture_link_failure',()=>{throw new Error('Synthetic link audit failure');});
      else await sequelize.query("ALTER TABLE mcp_business_receipts ADD CONSTRAINT fixture_link_receipt CHECK(capability <> 'partners.save_tracking_link') NOT VALID");
      try{assert.equal((await executeMcpOperation(ownerToken,operation.id)).status,'unknown');}finally{models.PartnerEvent.removeHook('beforeCreate','fixture_link_failure');if(failure==='receipt')await sequelize.query('ALTER TABLE mcp_business_receipts DROP CONSTRAINT fixture_link_receipt');}
      assert.equal((await models.ConfigValue.findByPk('AFFILIATE_TAG_ASSIGNMENTS')).value,before);assert.equal(JSON.stringify(configService.getConfigValue('AFFILIATE_TAG_ASSIGNMENTS')),JSON.stringify(JSON.parse(before)));
      assert.equal(await models.ConfigHistory.count(),history);assert.equal(await models.PartnerEvent.count(),events);assert.equal(await models.PartnerDelivery.count(),queue);
      assert.notEqual((await recoverMcpOperation(ownerToken,operation.id)).status,'succeeded');await assert.rejects(prepared(name,input,ownerToken),error=>error.status===409);
    }
    const fenced=await approved(name,draft({utmSource:'locked-fence'}),ownerToken,2);
    let announce,release,observed=false;const reached=new Promise(resolve=>{announce=resolve;}),gate=new Promise(resolve=>{release=resolve;});
    blocker=new pg.Client({...localPgOptions(),database});await blocker.connect();await blocker.query("SET lock_timeout='200ms'");
    models.PartnerWebhook.addHook('afterFind','fixture_link_fence',async(rows,options)=>{if(options.transaction&&options.lock&&!observed){observed=true;announce();await gate;}});
    const fallback=setTimeout(release,5000);pendingExecution=executeMcpOperation(ownerToken,fenced.id);
    try{
      await Promise.race([reached,pendingExecution.then(()=>{throw new Error('Link save ended before its authority fence');})]);
      for(const sql of ["UPDATE users SET approved=false WHERE id=2","UPDATE partner_members SET active=false WHERE user_id=2","DELETE FROM partner_affiliates WHERE user_id=2",'UPDATE "userTypes" SET status=false WHERE id=2'])await assert.rejects(blocker.query(sql),error=>error.code==='55P03');
      const lock=(await blocker.query("SELECT pg_try_advisory_xact_lock(hashtext('omnilodge.system-management.config')) AS locked")).rows[0];assert.equal(lock.locked,false);
      release();assert.equal((await pendingExecution).status,'succeeded');pendingExecution=undefined;
    }finally{release();clearTimeout(fallback);models.PartnerWebhook.removeHook('afterFind','fixture_link_fence');}
    assert.equal(observed,true);
    const revoke=draft({utmSource:'revoke'}),op=await approved(name,revoke,ownerToken,2);
    await models.PartnerMember.update({active:false},{where:{partnerId,userId:2}});
    const entry=keys.get(op.id);
    for(const check of [()=>getMcpOperation(ownerToken,op.id),()=>getMcpOperation(ownerToken,entry.key,true),()=>reviewOwnMcpOperation(op.id,2),()=>approveOwnMcpOperation(op.id,2,true,op.previewHash),()=>executeMcpOperation(ownerToken,op.id),()=>recoverMcpOperation(ownerToken,op.id),()=>prepareMcpOperation(ownerToken,name,revoke,entry.key)])await assert.rejects(check,error=>error.status===403);
    await models.PartnerMember.update({active:true},{where:{partnerId,userId:2}});
    const demotion=await approved(name,draft({utmSource:'demotion'}),adminToken);let demoted=false;
    models.User.addHook('beforeFind','fixture_link_demote',async options=>{if(options.transaction&&!demoted){demoted=true;await models.User.update({userTypeId:2},{where:{id:1}});}});
    try{await assert.rejects(executeMcpOperation(adminToken,demotion.id),error=>error.status===403);}finally{models.User.removeHook('beforeFind','fixture_link_demote');await models.User.update({userTypeId:1},{where:{id:1}});}
    assert.equal(configService.getConfigValue('AFFILIATE_TAG_ASSIGNMENTS').rules.some(rule=>rule.utmSource==='demotion'),false);
    // A native UI save still returns its existing own-account projection, with
    // no fabricated MCP receipt, and shares the same tag validation service.
    const jwt=(await import('jsonwebtoken')).default,session=jwt.sign({id:2},process.env.JWT_SECRET,{expiresIn:600}),receipts=await count('mcp_business_receipts');
    const native=await fetch('http://127.0.0.1:'+process.env.PORT+`/api/partners/${partnerId}/tracking-links`,{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({userId:2,label:'Native form',destinationUrl:'https://krawlthroughkrakow.com/',...tags,utmSource:'native'})});
    assert.equal(native.status,200,await native.clone().text());assert.ok(Array.isArray((await native.json()).links));assert.equal(await count('mcp_business_receipts'),receipts);
    assert.equal(await models.PartnerPayment.count(),0);assert.equal(await models.StorefrontOrder.count(),0);assert.equal(await models.PartnerEmailNotification.count(),0);assert.equal(await models.PartnerCredential.count(),0);
    assert.equal(JSON.stringify((await models.PartnerBooking.findAll({order:[['id','ASC']]})).map(row=>row.toJSON())),JSON.stringify(JSON.parse(originalBusiness).bookings));
  }finally{
    if(blocker){await blocker.query('SELECT pg_advisory_unlock_all()').catch(()=>{});if(pendingExecution)await pendingExecution;await blocker.end();}if(contender)await contender.end();
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_partner_links_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
