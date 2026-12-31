import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up as mcpUp} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';
import {up as deliveriesUp} from '../src/migrations/202611220001-website-enquiry-deliveries.ts';
import {up as inboxUp} from '../src/migrations/202611230001-customer-enquiries.ts';
import {up as removalUp} from '../src/migrations/202611260001-customer-enquiry-removal.ts';

test('all native enquiry operations preserve delivery identity, company permissions, reviewed versions and atomic recovery',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_enquiries_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ConfigValue']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    for(const [id,slug]of [[1,'admin'],[2,'manager'],[3,'assistant-manager'],[4,'partner']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-enquiries-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-enquiries-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    for(const key of ['view','update','delete'])await models.Action.create({key,name:key});
    const qi=sequelize.getQueryInterface();await mcpUp({context:qi});await receiptsUp({context:qi});await deliveriesUp({context:qi});await inboxUp({context:qi});await removalUp({context:qi});
    const Delivery=(await import('../src/models/WebsiteEnquiryDelivery.ts')).default,Event=(await import('../src/models/CustomerEnquiryEvent.ts')).default,Template=(await import('../src/models/CustomerEnquiryTemplate.ts')).default;
    const inbox=await models.Module.findOne({where:{slug:'customer-enquiries-inbox'}}),templates=await models.Module.findOne({where:{slug:'customer-enquiry-templates'}}),page=await models.Page.findOne({where:{slug:'customer-enquiries'}}),actions=Object.fromEntries((await models.Action.findAll()).map(action=>[action.key,action]));
    // Explicit synthetic grants let the real account/product/external boundaries
    // refuse otherwise-authorized users; the fixtures do not grant production access.
    for(const userTypeId of [2,3,4]){
      await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
      for(const moduleId of [inbox.id,templates.id])for(const action of Object.values(actions))await models.RoleModulePermission.create({userTypeId,moduleId,actionId:action.id,allowed:true,status:true});
    }
    await models.UserTypeProductType.create({userTypeId:3,productTypeId:700});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()],['STAGING_CUSTOMER_ENQUIRY_REMOVAL_ENABLED','false']])await models.ConfigValue.create({key,value});
    let serial=0;
    async function enquiry(values={}){
      const requestId=randomUUID();return Delivery.create({requestId,formId:'contact',payloadHash:createHash('sha256').update(requestId).digest('hex'),status:'sent',rfcMessageId:`<synthetic-${++serial}@example.invalid>`,providerMessageId:'abc123abcdef1234',sentAt:new Date(),customerName:'Synthetic Customer '+serial,customerEmail:`customer-${serial}@example.invalid`,subject:'Saved enquiry '+serial,handlingStatus:'new',staffNotes:'Original private note',enquiryData:{fields:{name:'Synthetic Customer',email:`customer-${serial}@example.invalid`,message:'Immutable original message'},fieldLabels:{message:'Message'},notification:{subject:'Saved notification',plainBody:'Immutable saved notification',to:'staff@example.invalid'},mailbox:'staff@example.invalid'},...values});
    }
    const first=await enquiry(),legacy=await enquiry({enquiryData:null});
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic enquiry tools',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-enquiries'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId,scopes=['app:read','app:write']){
      const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes},{setHeader(){},redirect(url){redirect=url;}});
      const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;
    }
    const tokens=[];for(let userId=1;userId<=4;userId++)tokens.push(await connect(userId));const readOnly=await connect(1,['app:read']);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json({limit:'1mb'}));app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let loseResponse=false,race;
    app.use(async(req,res,next)=>{try{
      if(['PATCH','PUT','POST'].includes(req.method)&&req.get('user-agent')==='OmniLodge-MCP/1'&&!req.path.endsWith('/preview')){
        if(race){const change=race;race=undefined;await change(req);}
        if(loseResponse){const send=res.json.bind(res);res.json=data=>{if(res.statusCode!==200)return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after enquiry commit'});};}
      }next();
    }catch(error){next(error);}});
    app.use('/api/customer-enquiries',(await import('../src/routes/customerEnquiryRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability,getCapability}=await import('../src/services/mcp/capabilities.ts');
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const count=async(table,where='')=>Number((await sequelize.query(`SELECT count(*)::int AS count FROM ${table}${where}`))[0][0].count);
    const prepare=(name,input,key=randomUUID())=>prepareMcpOperation(tokens[0],name,input,key);
    async function approve(operation){await approveOwnMcpOperation(operation.id,1,true,operation.previewHash);return operation;}
    async function run(name,input,key){const operation=await approve(await prepare(name,input,key));return executeMcpOperation(tokens[0],operation.id);}
    const followup={requestId:first.requestId,changes:{handlingStatus:'in_progress',assignedTo:2}},template={formId:'contact',subjectTemplate:'Hi %%name%%',bodyTemplate:'Message: %%message%%\nEmail: %%email%%',layout:'branded'};
    const removalInput=requestId=>({requestId,reason:'purpose_ended',reviewedRetention:true,understandsOtherCopies:true});
    const list=await readCapability(readOnly,'enquiries.search',{});assert.equal(list.data.count,1);assert.equal(list.data.rows[0].requestId,first.requestId);assert.equal('enquiryData'in list.data.rows[0],false);assert.equal('staffNotes'in list.data.rows[0],false);
    const withLegacy=await readCapability(readOnly,'enquiries.search',{includeLegacy:true,limit:1,offset:1});assert.equal(withLegacy.data.count,2);assert.equal(withLegacy.data.rows.length,1);
    const details=await readCapability(readOnly,'enquiries.details',{requestId:first.requestId});assert.equal(details.data.enquiryData.fields.message,'Immutable original message');assert.equal(details.data.deliveryStatus,'sent');assert.ok(details.data.gmailUrl.includes('abc123abcdef1234'));
    assert.equal((await readCapability(readOnly,'enquiries.details',{requestId:legacy.requestId})).data.enquiryData,null);
    const formList=await readCapability(readOnly,'enquiries.templates',{});assert.equal(formList.data.templates.length,7);assert.equal(formList.data.templates.find(form=>form.formId==='contact').version,0);
    const sample=await readCapability(readOnly,'enquiries.preview_template',template);assert.equal(sample.data.sample,true);assert.equal(sample.data.sent,false);assert.ok(sample.data.preview.htmlBody.includes('customer@example.test'));assert.equal(await count('customer_enquiry_templates'),0);assert.equal(await count('customer_enquiry_events'),0);
    for(const token of tokens.slice(2))for(const capability of ['enquiries.search','enquiries.templates','enquiries.details'])await assert.rejects(readCapability(token,capability,capability==='enquiries.details'?{requestId:first.requestId}:{}),error=>error.status===403);
    await assert.rejects(prepareMcpOperation(readOnly,'enquiries.update_followup',followup,randomUUID()),/allow|scope/);
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:templates.id,actionId:actions.view.id}});await assert.rejects(readCapability(tokens[1],'enquiries.templates',{}),error=>error.status===403);await models.RoleModulePermission.update({allowed:true},{where:{userTypeId:2,moduleId:templates.id,actionId:actions.view.id}});
    const originalIdentity=JSON.stringify(Object.fromEntries(['payloadHash','rfcMessageId','providerMessageId','status','sentAt','enquiryData','customerEmail','subject'].map(key=>[key,first[key]])));
    const staged=await prepare('enquiries.update_followup',followup);assert.equal(await count('customer_enquiry_events'),0);assert.equal(await count('mcp_business_receipts'),0);
    await assert.rejects(executeMcpOperation(tokens[0],staged.id),/approv/i);await approve(staged);const updated=await executeMcpOperation(tokens[0],staged.id);assert.equal(updated.status,'succeeded',JSON.stringify(updated));assert.equal(updated.result.data.assignedTo,2);assert.equal(updated.result.data.handlingStatus,'in_progress');
    await first.reload();assert.equal(first.version,2);assert.equal(first.staffNotes,'Original private note');assert.equal(JSON.stringify(Object.fromEntries(['payloadHash','rfcMessageId','providerMessageId','status','sentAt','enquiryData','customerEmail','subject'].map(key=>[key,first[key]]))),originalIdentity);
    await executeMcpOperation(tokens[0],staged.id);assert.equal(await count('customer_enquiry_events'),1);assert.equal(await count('mcp_business_receipts'),1);
    // Losing the response must recover the committed result, never repeat a write.
    for(const [capability,input]of [['enquiries.update_followup',{requestId:first.requestId,changes:{staffNotes:'Reviewed note'}}],['enquiries.update_template',template]]){
      const operation=await approve(await prepare(capability,input));loseResponse=true;const uncertain=await executeMcpOperation(tokens[0],operation.id);loseResponse=false;assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));const before=await count('customer_enquiry_events');
      const recovered=await recoverMcpOperation(tokens[0],operation.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));await executeMcpOperation(tokens[0],operation.id);assert.equal(await count('customer_enquiry_events'),before);
    }
    assert.equal(await count('mcp_business_receipts'),3);await first.reload();assert.equal(first.staffNotes,'Reviewed note');assert.equal(first.enquiryData.notification.plainBody,'Immutable saved notification');
    assert.equal((await Template.findByPk('contact')).version,1);
    // Changes between the final preview and API transaction must fail closed.
    const stale=await approve(await prepare('enquiries.update_followup',{requestId:first.requestId,changes:{handlingStatus:'replied'}}));race=async()=>{await first.update({version:first.version+1,staffNotes:'Concurrent staff edit'});};
    const staleResult=await executeMcpOperation(tokens[0],stale.id);assert.equal(staleResult.status,'failed');assert.equal(staleResult.result.status,409);assert.equal(await count('mcp_business_receipts'),3);
    const changedTemplate=await approve(await prepare('enquiries.update_template',{...template,subjectTemplate:'Changed %%name%%'}));race=async()=>{const current=await Template.findByPk('contact');await current.update({version:current.version+1,subjectTemplate:'Concurrent template'});};
    const templateRace=await executeMcpOperation(tokens[0],changedTemplate.id);assert.equal(templateRace.status,'failed');assert.equal(templateRace.result.status,409);assert.equal((await Template.findByPk('contact')).subjectTemplate,'Concurrent template');assert.equal(await count('mcp_business_receipts'),3);
    await assert.rejects(prepare('enquiries.remove_contents',removalInput(first.requestId)),/Close the enquiry/);
    const removable=await enquiry({handlingStatus:'closed',staffNotes:'REMOVE CONTENT ONLY'}),uncertain=await enquiry({handlingStatus:'closed',status:'uncertain',sentAt:null});
    assert.equal((await readCapability(readOnly,'enquiries.removal_preview',{requestId:removable.requestId})).data.canExecute,false);
    await models.ConfigValue.update({value:'true'},{where:{key:'STAGING_CUSTOMER_ENQUIRY_REMOVAL_ENABLED'}});
    await assert.rejects(prepare('enquiries.remove_contents',removalInput(uncertain.requestId)),/unconfirmed email delivery/);
    const removalPreview=await readCapability(readOnly,'enquiries.removal_preview',{requestId:removable.requestId});assert.equal(removalPreview.data.canExecute,true);assert.equal(JSON.stringify(removalPreview).includes('REMOVE CONTENT ONLY'),false);assert.equal(removalPreview.data.crossSystemComplete,false);
    const redaction=await approve(await prepare('enquiries.remove_contents',removalInput(removable.requestId)));loseResponse=true;const redactionUnknown=await executeMcpOperation(tokens[0],redaction.id);loseResponse=false;assert.equal(redactionUnknown.status,'unknown');assert.equal((await recoverMcpOperation(tokens[0],redaction.id)).status,'succeeded');await executeMcpOperation(tokens[0],redaction.id);
    await removable.reload();assert.ok(removable.redactedAt);assert.equal(removable.enquiryData,null);assert.equal(removable.staffNotes,'');assert.equal(removable.status,'sent');assert.equal(removable.providerMessageId,'abc123abcdef1234');assert.equal(await count('mcp_business_receipts'),4);
    await assert.rejects(prepare('enquiries.update_followup',{requestId:removable.requestId,changes:{staffNotes:'Restore'}}),/editable follow-up/);
    const removalRaceRow=await enquiry({handlingStatus:'closed'}),removalRace=await approve(await prepare('enquiries.remove_contents',removalInput(removalRaceRow.requestId)));
    race=async()=>{await Event.create({requestId:removalRaceRow.requestId,formId:'contact',kind:'enquiry.updated',actorId:1,changes:{deliveryReview:'Added after preview without version change'}});};
    const refusedRemoval=await executeMcpOperation(tokens[0],removalRace.id);assert.equal(refusedRemoval.status,'failed');assert.equal(refusedRemoval.result.status,409);await removalRaceRow.reload();assert.equal(removalRaceRow.redactedAt,null);assert.equal(await count('mcp_business_receipts'),4);
    // Revoking an operation's native module permission after human approval wins.
    const revoked=await approve(await prepare('enquiries.update_followup',{requestId:first.requestId,changes:{handlingStatus:'closed'}}));
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:inbox.id,actionId:actions.update.id}});await assert.rejects(executeMcpOperation(tokens[0],revoked.id),/module permission/);await models.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:inbox.id,actionId:actions.update.id}});
    // Every native write and audit must roll back if its atomic receipt fails.
    await sequelize.query(`CREATE FUNCTION refuse_enquiry_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability LIKE 'enquiries.%' THEN RAISE EXCEPTION 'synthetic enquiry receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_enquiry_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_enquiry_receipt()`);
    const rollbackRow=await enquiry({handlingStatus:'closed'});
    const snapshot=async()=>JSON.stringify({deliveries:await Delivery.findAll({order:[['requestId','ASC']],raw:true}),templates:await Template.findAll({order:[['formId','ASC']],raw:true}),events:await Event.findAll({order:[['id','ASC']],raw:true})});
    for(const [capability,input]of [['enquiries.update_followup',{requestId:first.requestId,changes:{staffNotes:'Must roll back'}}],['enquiries.update_template',{...template,subjectTemplate:'Must roll back'}],['enquiries.remove_contents',removalInput(rollbackRow.requestId)]]){
      const before=await snapshot(),operation=await approve(await prepare(capability,input)),result=await executeMcpOperation(tokens[0],operation.id);assert.equal(result.status,'unknown',JSON.stringify(result));assert.equal(await snapshot(),before);assert.equal((await recoverMcpOperation(tokens[0],operation.id)).status,'unknown');assert.equal(await snapshot(),before);assert.equal(await count('mcp_business_receipts'),4);
    }
    await sequelize.query('DROP TRIGGER refuse_enquiry_receipt ON mcp_business_receipts; DROP FUNCTION refuse_enquiry_receipt()');
    await assert.rejects(prepare('enquiries.remove_contents',removalInput(rollbackRow.requestId)),/identical action is already pending, uncertain/);
    const fencedRemoval=await enquiry({handlingStatus:'closed'});
    // Hold the final receipt to prove the assignee and the removal feature switch
    // cannot change between their validated snapshots and business commit.
    for(const [capability,input,blockedSql]of [
      ['enquiries.update_followup',{requestId:first.requestId,changes:{assignedTo:2,handlingStatus:'replied'}},'UPDATE users SET status=false WHERE id=2'],
      ['enquiries.remove_contents',removalInput(fencedRemoval.requestId),"UPDATE config_values SET value='false' WHERE key='STAGING_CUSTOMER_ENQUIRY_REMOVAL_ENABLED'"],
    ]){
      const operation=await approve(await prepare(capability,input)),blocker=new pg.Client({...localPgOptions(),database}),probe=new pg.Client({...localPgOptions(),database});await blocker.connect();await probe.connect();let inFlight;
      try{
        await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[0],operation.id);
        const deadline=Date.now()+5000;let waiting=false;while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}
        assert.equal(waiting,true,'The API reaches the receipt while retaining its source locks.');await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query(blockedSql),error=>error.code==='55P03');
        const during=await recoverMcpOperation(tokens[0],operation.id);assert.ok(['running','unknown'].includes(during.status));await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');
      }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    }
    assert.equal(await count('mcp_business_receipts'),6);assert.equal((await Delivery.findByPk(uncertain.requestId)).status,'uncertain');assert.equal((await Delivery.findByPk(legacy.requestId)).enquiryData,null);
    // Two first saves of a default template cannot both take version zero.
    const newForm=formList.data.templates.find(form=>form.formId!=='contact').formId;
    const competing=[];for(const label of ['First draft','Second draft'])competing.push(await approve(await prepare('enquiries.update_template',{formId:newForm,subjectTemplate:label,bodyTemplate:'Synthetic notification',layout:'plain_text'})));
    const competitors=await Promise.allSettled(competing.map(operation=>executeMcpOperation(tokens[0],operation.id)));
    assert.equal(competitors.filter(result=>result.status==='fulfilled'&&result.value.status==='succeeded').length,1);
    assert.equal((await Template.findByPk(newForm)).version,1);assert.equal(await count('mcp_business_receipts'),7);
    assert.equal(getCapability('enquiries.preview_template').risk,'read');
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
