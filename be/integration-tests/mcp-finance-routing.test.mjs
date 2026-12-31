import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';
import {up as draftUp} from '../src/migrations/202612310002-mcp-finance-directory-drafts.ts';
import {up as ledgerUp} from '../src/migrations/202612310003-mcp-finance-ledger-drafts.ts';
import {up as budgetUp} from '../src/migrations/202612310004-mcp-finance-budget-drafts.ts';
import {up as recurringUp} from '../src/migrations/202612310005-mcp-finance-recurring-drafts.ts';

test('finance routing preserves native history, sequential batches, authority and atomic recovery',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_fin_routing_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    let remoteFetches=0;originalFetch=globalThis.fetch;globalThis.fetch=async(input,...args)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
      if(['127.0.0.1','localhost','[::1]'].includes(url.hostname)){const response=await originalFetch(input,...args);if(!response.ok)console.log('Synthetic recurring refusal',response.status,await response.clone().text());return response;}
      remoteFetches++;throw new Error('No external provider is permitted in a finance directory fixture');
    };
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    for(const model of [...new Set(Object.values(sequelize.models))]){
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});await receiptUp({context:sequelize.getQueryInterface()});await draftUp({context:sequelize.getQueryInterface()});await ledgerUp({context:sequelize.getQueryInterface()});await budgetUp({context:sequelize.getQueryInterface()});await recurringUp({context:sequelize.getQueryInterface()});
    const {up:routingUp,down:routingDown}=await import('../src/migrations/202612310006-mcp-finance-routing-drafts.ts');await routingUp({context:sequelize.getQueryInterface()});
    const m={};for(const name of ['User','UserType','UserTypeProductType','Page','RolePagePermission','ConfigValue','Currency','Module','Action','RoleModulePermission','CompensationSettlementRule','CompensationComponent'])m[name]=(await import(`../src/models/${name}.ts`)).default;
    for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog','FinanceBudget','FinanceRecurringRule','VolunteerFund'])m[name]=(await import(`../src/finance/models/${name}.ts`)).default;
    // Keep representative native database references enabled in this disposable
    // schema; deletion must not bypass dependency failures.
    await sequelize.query('ALTER TABLE finance_accounts ADD CONSTRAINT fixture_account_currency FOREIGN KEY(currency) REFERENCES currencies(code)');
    await sequelize.query('ALTER TABLE finance_vendors ADD CONSTRAINT fixture_vendor_category FOREIGN KEY(default_category_id) REFERENCES finance_categories(id) ON DELETE RESTRICT');
    await sequelize.query('ALTER TABLE finance_transactions ADD CONSTRAINT fixture_transaction_account FOREIGN KEY(account_id) REFERENCES finance_accounts(id) ON DELETE RESTRICT');
    for(const[id,slug]of [[1,'admin'],[2,'manager'],[3,'assistant-manager'],[4,'partner'],[6,'owner']]){
      await m.UserType.create({id,slug,name:'Synthetic '+id,status:true});await m.User.create({id,username:'synthetic-fin-dir-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-fin-dir-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await m.User.create({id:5,username:'synthetic-fin-dir-readonly',firstName:'Synthetic',lastName:'Readonly',email:'synthetic-fin-dir-readonly@example.invalid',password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:1});
    const page=await m.Page.create({name:'Finance',slug:'finance'});for(const userTypeId of [1,2,3,4,6])await m.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    for(const[key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()]])await m.ConfigValue.create({key,value});
    await m.Currency.create({code:'PLN',name:'Synthetic PLN'});
    const expense=await m.FinanceCategory.create({kind:'expense',name:'Synthetic reference expense'}),income=await m.FinanceCategory.create({kind:'income',name:'Synthetic reference income'});
    const defs=[['accounts','FinanceAccount',{name:'Synthetic cash',type:'cash',currency:'PLN',openingBalanceMinor:12345,bankTransferInstructions:'Retain these instructions'}],
      ['categories','FinanceCategory',{name:'Synthetic expense',kind:'expense',parentId:expense.id}],
      ['vendors','FinanceVendor',{name:'Synthetic supplier',defaultCategoryId:expense.id,notes:'Retain these vendor notes'}],
      ['clients','FinanceClient',{name:'Synthetic client',defaultCategoryId:income.id,notes:'Retain these client notes'}]];
    await sequelize.query('ALTER TABLE finance_budgets ADD CONSTRAINT fixture_budget_category FOREIGN KEY(category_id) REFERENCES finance_categories(id) ON DELETE RESTRICT');
    const modules={};for(const slug of ['finance-recurring','finance-transactions'])modules[slug]=await m.Module.create({pageId:page.id,slug,name:slug});
    const actions={};for(const key of ['view','create','update','delete']){actions[key]=await m.Action.create({key,name:key});for(const userTypeId of [1,2,3,4])for(const slug of Object.keys(modules)){if(userTypeId===2&&(slug!=='finance-recurring'||key!=='create'))continue;await m.RoleModulePermission.create({userTypeId,moduleId:modules[slug].id,actionId:actions[key].id,allowed:true,status:true});}}
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic finance directory',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-finance-directory'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId,write=true){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:write?['app:read','app:write']:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens={};for(const id of [1,2,3,4,5,6])tokens[id]=await connect(id,id!==5);
    let pause=null,loseResponse=null;
    const app=express();app.use(express.json());app.use(cookieParser());const {runInRequestContext}=await import('../src/services/requestContextService.ts');app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use((req,res,next)=>{if(loseResponse&&req.method===loseResponse.method&&req.path===loseResponse.path&&req.get('user-agent')==='OmniLodge-MCP/1'){const send=res.send.bind(res);res.send=body=>{if(res.statusCode>=200&&res.statusCode<300){loseResponse=null;res.status(500);return send('Synthetic lost acknowledgement after business commit');}return send(body);};}next();});
    app.use(async(req,_res,next)=>{if(pause&&req.method===pause.method&&req.path===pause.path&&req.get('user-agent')==='OmniLodge-MCP/1'){pause.enter();await pause.wait;}next();});
    app.use('/api/finance',(await import('../src/finance/routes/financeRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const base='http://127.0.0.1:'+process.env.PORT,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600});
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation,getMcpOperation}=await import('../src/services/mcp/operations.ts');
    const {getCapability,parseCapabilityInput,readCapability}=await import('../src/services/mcp/capabilities.ts');
    const approved=async(name,input,key,actor=1)=>{const operation=await prepareMcpOperation(tokens[actor],name,input,key);await approveOwnMcpOperation(operation.id,actor,true,operation.previewHash);return operation;};
    const receiptCount=async()=>Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_business_receipts'))[0][0].count);
    const snapshot=async()=>{const result={};for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog','FinanceBudget','FinanceRecurringRule','VolunteerFund','CompensationSettlementRule'])result[name]=(await m[name].findAll({order:[['id','ASC']]})).map(row=>row.toJSON());result.drafts=(await sequelize.query('SELECT * FROM mcp_finance_directory_drafts ORDER BY operation_id'))[0];return JSON.stringify(result);};
    let receipts=0;
    async function lost(operation,method,path,status){loseResponse={method,path};const uncertain=await executeMcpOperation(tokens[1],operation.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));assert.equal(await receiptCount(),++receipts);const business=await snapshot(),recovered=await recoverMcpOperation(tokens[1],operation.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));assert.equal(recovered.result.status,status);assert.equal(recovered.result.recovery.repeatedBusinessAction,false);assert.equal((await executeMcpOperation(tokens[1],operation.id)).status,'succeeded');assert.equal(await snapshot(),business);assert.equal(await receiptCount(),receipts);return recovered;}


    const now=new Date(),future=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+2,1)).toISOString().slice(0,10),futureEnd=new Date(Date.UTC(now.getUTCFullYear(),now.getUTCMonth()+3,0)).toISOString().slice(0,10);
    const data={targetScope:'staff_type',staffType:'volunteer',matchKind:'default',destination:'staff_vendor',effectiveStart:future};
    const input={draftId:randomUUID(),data,reason:'Synthetic prospective routing'};
    const beforePreview=await snapshot(),preview=await readCapability(tokens[1],'finance.settlement_rules.preview',{mode:'create',data});assert.equal(preview.data.previewOnly,true);assert.equal(preview.data.persistedRules,false);assert.equal(preview.data.persistedPayments,false);assert.equal(await snapshot(),beforePreview);
    const creation=await approved('finance.settlement_rules.create',input,'routing-create');
    await assert.rejects(prepareMcpOperation(tokens[1],'finance.settlement_rules.create',{...input,draftId:randomUUID(),data:{...data,isActive:true,userId:null,componentId:null,fundId:null},reason:'Equivalent explicit defaults'},'routing-duplicate'),/identical action/);
    const created=await lost(creation,'POST','/api/finance/settlement-rules',201),ruleId=created.result.data.id;assert.equal(created.result.data.staffType,'volunteer');assert.equal(await m.FinanceTransaction.count(),0);
    const update=await approved('finance.settlement_rules.update',{ruleId,changes:{effectiveEnd:futureEnd},reason:'Synthetic exact routing edit'},'routing-update');assert.equal((await lost(update,'PUT','/api/finance/settlement-rules/'+ruleId,200)).result.data.effectiveEnd,futureEnd);
    const service=await import('../src/finance/services/compensationSettlementRuleService.ts');
    const other=await service.createSettlementRule({targetScope:'user',userId:2,matchKind:'default',destination:'staff_vendor',effectiveStart:future},1),otherId=other.id;
    const bulk=await approved('finance.settlement_rules.bulk_update',{ruleIds:[ruleId,otherId],changes:{destination:'excluded'},reason:'Synthetic sequential atomic routing batch'},'routing-bulk');const bulkResult=await lost(bulk,'PUT','/api/finance/settlement-rules/bulk',200);assert.equal(bulkResult.result.data.length,2);assert.ok(bulkResult.result.data.every(row=>row.destination==='excluded'));
    const deactivate=await approved('finance.settlement_rules.deactivate',{ruleId,reason:'Synthetic future-only deactivation'},'routing-deactivate');assert.equal((await lost(deactivate,'DELETE','/api/finance/settlement-rules/'+ruleId,200)).result.data.isActive,false);assert.ok(await m.CompensationSettlementRule.findByPk(ruleId));
    await m.CompensationSettlementRule.destroy({where:{id:ruleId}});await sequelize.query("UPDATE mcp_operations SET finished_at=now()-interval '10 days' WHERE id=:id",{replacements:{id:creation.id}});const repeated=await approved('finance.settlement_rules.create',input,'routing-retained-draft'),beforeRepeat=await snapshot(),repeatResult=await executeMcpOperation(tokens[1],repeated.id);assert.equal(repeatResult.status,'failed');assert.equal(repeatResult.result.status,409);assert.equal(await snapshot(),beforeRepeat);
    const begun=await m.CompensationSettlementRule.create({targetScope:'global',matchKind:'default',destination:'staff_vendor',effectiveStart:'2020-01-01',isActive:true});const beforeBegun=await snapshot();await assert.rejects(readCapability(tokens[1],'finance.settlement_rules.preview',{mode:'deactivate',ruleId:begun.id}),error=>error.status===409);assert.equal(await snapshot(),beforeBegun);
    for(const actor of [2,3,4]){await assert.rejects(readCapability(tokens[actor],'finance.settlement_rules.preview',{mode:'create',data}),error=>error.status===403);await assert.rejects(prepareMcpOperation(tokens[actor],'finance.settlement_rules.create',{...input,draftId:randomUUID()},'routing-role-'+actor),error=>error.status===403);}
    assert.equal((await readCapability(tokens[6],'finance.settlement_rules.preview',{mode:'create',data:{...data,staffType:'guide'}})).status,200);
    const race=await approved('finance.settlement_rules.update',{ruleId:otherId,changes:{destination:'staff_vendor'},reason:'Synthetic native routing edit race'},'routing-race');let enter,release;const entry=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={method:'PUT',path:'/api/finance/settlement-rules/'+otherId,enter,wait};const executing=executeMcpOperation(tokens[1],race.id);await entry;try{await service.updateSettlementRule(otherId,{effectiveEnd:futureEnd},1);}finally{pause=null;release();}const raced=await executing;assert.equal(raced.status,'failed');assert.equal(raced.result.status,409);assert.equal((await m.CompensationSettlementRule.findByPk(otherId)).destination,'excluded');
    const peer=await service.createSettlementRule({targetScope:'user',userId:3,matchKind:'default',destination:'excluded',effectiveStart:future},1),peerId=peer.id;
    const conflicting={mode:'bulk_update',ruleIds:[otherId,peerId],changes:{userId:4}},beforeConflict=await snapshot();await assert.rejects(readCapability(tokens[1],'finance.settlement_rules.preview',conflicting),error=>error.status===409);assert.equal(await snapshot(),beforeConflict);
    const nativeConflict=await fetch(base+'/api/finance/settlement-rules/bulk',{method:'PUT',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({ruleIds:conflicting.ruleIds,changes:conflicting.changes})});assert.equal(nativeConflict.status,409);assert.equal(await snapshot(),beforeConflict,'A sequential native conflict must roll back the first changed rule and audit');
    await sequelize.query(`CREATE FUNCTION refuse_routing_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability LIKE 'finance.settlement_rules.%' THEN RAISE EXCEPTION 'synthetic routing receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_routing_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_routing_receipt()`);
    for(const [name,payload]of [
      ['create',{draftId:randomUUID(),data:{...data,staffType:'manager'}}],['update',{ruleId:otherId,changes:{effectiveEnd:null}}],
      ['deactivate',{ruleId:otherId}],['bulk_update',{ruleIds:[otherId,peerId],changes:{destination:'staff_vendor'}}]]){
      const op=await approved('finance.settlement_rules.'+name,{...payload,reason:'Synthetic atomic routing rollback'},'routing-rollback-'+name),before=await snapshot(),result=await executeMcpOperation(tokens[1],op.id);assert.equal(result.status,'unknown');assert.equal(await snapshot(),before);assert.equal(await receiptCount(),receipts);assert.equal((await recoverMcpOperation(tokens[1],op.id)).status,'unknown');assert.equal(await snapshot(),before);}
    await sequelize.query('DROP TRIGGER refuse_routing_receipt ON mcp_business_receipts');
    await sequelize.query(`CREATE FUNCTION refuse_second_routing_row() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity='compensation_settlement_rule' AND NEW.entity_id=${peerId} AND NEW.action='deactivate' THEN RAISE EXCEPTION 'synthetic second routing row failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_second_routing_row BEFORE INSERT ON finance_audit_logs FOR EACH ROW EXECUTE FUNCTION refuse_second_routing_row()`);
    const partial=await approved('finance.settlement_rules.bulk_update',{ruleIds:[otherId,peerId],changes:{isActive:false},reason:'Synthetic second-row batch rollback'},'routing-second-row'),beforePartial=await snapshot();assert.equal((await executeMcpOperation(tokens[1],partial.id)).status,'unknown');assert.equal(await snapshot(),beforePartial);assert.equal((await recoverMcpOperation(tokens[1],partial.id)).status,'unknown');await sequelize.query('DROP TRIGGER refuse_second_routing_row ON finance_audit_logs');
    const fund=await m.VolunteerFund.create({name:'Synthetic future routing fund',slug:'synthetic-routing',currency:'PLN',isActive:true});
    const locked=await approved('finance.settlement_rules.create',{draftId:randomUUID(),data:{...data,staffType:'guide',destination:'volunteer_fund',fundId:fund.id},reason:'Synthetic native routing table and reference lock'},'routing-receipt-fence');
    const blocker=new pg.Client({...options,database}),probe=new pg.Client({...options,database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[1],locked.id);
      let waiting=false;const deadline=Date.now()+10000;while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(waiting,true);
      await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query("UPDATE compensation_settlement_rules SET destination='staff_vendor' WHERE id=$1",[otherId]),error=>error.code==='55P03');await assert.rejects(probe.query("UPDATE volunteer_funds SET currency='EUR' WHERE id=$1",[fund.id]),error=>error.code==='55P03');
      assert.equal((await recoverMcpOperation(tokens[1],locked.id)).recovery.state,'business-transaction-in-flight');assert.equal(await receiptCount(),receipts);await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');assert.equal(await receiptCount(),++receipts);
    }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    await sequelize.query(`CREATE FUNCTION refuse_routing_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity='compensation_settlement_rule' AND NEW.action LIKE 'mcp_reviewed_%' THEN RAISE EXCEPTION 'synthetic routing audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_routing_audit BEFORE INSERT ON finance_audit_logs FOR EACH ROW EXECUTE FUNCTION refuse_routing_audit()`);
    const failedAudit=await approved('finance.settlement_rules.create',{draftId:randomUUID(),data:{...data,staffType:'long_term'},reason:'Synthetic routing audit rollback'},'routing-audit-rollback'),beforeAudit=await snapshot();assert.equal((await executeMcpOperation(tokens[1],failedAudit.id)).status,'unknown');assert.equal(await snapshot(),beforeAudit);assert.equal(await receiptCount(),receipts);assert.equal((await recoverMcpOperation(tokens[1],failedAudit.id)).status,'unknown');await sequelize.query('DROP TRIGGER refuse_routing_audit ON finance_audit_logs');
    const denied=await approved('finance.settlement_rules.update',{ruleId:otherId,changes:{effectiveEnd:null},reason:'Synthetic current Finance page revocation'},'routing-page-revoke');await m.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});try{await assert.rejects(executeMcpOperation(tokens[1],denied.id),error=>error.status===403);await assert.rejects(getMcpOperation(tokens[1],denied.id),error=>error.status===403);}finally{await m.RolePagePermission.update({canView:true},{where:{userTypeId:1,pageId:page.id}});}
    const scoped=await approved('finance.settlement_rules.create',{draftId:randomUUID(),data:{...data,staffType:'assistant_manager'},reason:'Synthetic owner product scope reduction'},'routing-product-scope',6);await m.UserTypeProductType.create({userTypeId:6,productTypeId:700});await assert.rejects(executeMcpOperation(tokens[6],scoped.id),error=>error.status===403);
    await assert.rejects(prepareMcpOperation(tokens[5],'finance.settlement_rules.create',{...input,draftId:randomUUID()},'routing-readonly-oauth'),error=>error.status===403);
    const unapproved=await prepareMcpOperation(tokens[1],'finance.settlement_rules.create',{draftId:randomUUID(),data:{...data,staffType:'assistant_manager'},reason:'Synthetic own approval'},'routing-unapproved');await assert.rejects(approveOwnMcpOperation(unapproved.id,2,true,unapproved.previewHash),error=>error.status===404);await assert.rejects(executeMcpOperation(tokens[1],unapproved.id),error=>error.status===409);
    const ui=await fetch(base+'/api/finance/settlement-rules',{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({targetScope:'user',userId:4,matchKind:'default',destination:'staff_vendor',effectiveStart:future})});assert.equal(ui.status,201);assert.equal(await receiptCount(),receipts);assert.equal(remoteFetches,0);assert.equal(await m.FinanceTransaction.count(),0);
    await assert.rejects(routingDown({context:sequelize.getQueryInterface()}),/Preserve it before rollback/);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(sequelize)await sequelize.close();
    if(!/^codex_mcp_fin_routing_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable finance database');await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
