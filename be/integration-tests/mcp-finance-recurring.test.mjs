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
import {up as recurringUp,down as recurringDown} from '../src/migrations/202612310005-mcp-finance-recurring-drafts.ts';

test('finance recurring workflows preserve native permissions, scheduling, protected occurrences and atomic recovery',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_fin_recurring_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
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
    const m={};for(const name of ['User','UserType','UserTypeProductType','Page','RolePagePermission','ConfigValue','Currency','Module','Action','RoleModulePermission'])m[name]=(await import(`../src/models/${name}.ts`)).default;
    for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog','FinanceBudget','FinanceRecurringRule'])m[name]=(await import(`../src/finance/models/${name}.ts`)).default;
    // Keep representative native database references enabled in this disposable
    // schema; deletion must not bypass dependency failures.
    await sequelize.query('ALTER TABLE finance_accounts ADD CONSTRAINT fixture_account_currency FOREIGN KEY(currency) REFERENCES currencies(code)');
    await sequelize.query('ALTER TABLE finance_vendors ADD CONSTRAINT fixture_vendor_category FOREIGN KEY(default_category_id) REFERENCES finance_categories(id) ON DELETE RESTRICT');
    await sequelize.query('ALTER TABLE finance_transactions ADD CONSTRAINT fixture_transaction_account FOREIGN KEY(account_id) REFERENCES finance_accounts(id) ON DELETE RESTRICT');
    for(const[id,slug]of [[1,'admin'],[2,'manager'],[3,'assistant-manager'],[4,'partner']]){
      await m.UserType.create({id,slug,name:'Synthetic '+id,status:true});await m.User.create({id,username:'synthetic-fin-dir-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-fin-dir-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await m.User.create({id:5,username:'synthetic-fin-dir-readonly',firstName:'Synthetic',lastName:'Readonly',email:'synthetic-fin-dir-readonly@example.invalid',password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:1});
    const page=await m.Page.create({name:'Finance',slug:'finance'});for(const userTypeId of [1,2,3,4])await m.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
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
    const tokens={};for(const id of [1,2,3,4,5])tokens[id]=await connect(id,id!==5);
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
    const snapshot=async()=>{const result={};for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog','FinanceBudget','FinanceRecurringRule'])result[name]=(await m[name].findAll({order:[['id','ASC']]})).map(row=>row.toJSON());result.drafts=(await sequelize.query('SELECT * FROM mcp_finance_directory_drafts ORDER BY operation_id'))[0];return JSON.stringify(result);};
    let receipts=0;
    async function lost(operation,method,path,status){loseResponse={method,path};const uncertain=await executeMcpOperation(tokens[1],operation.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));assert.equal(await receiptCount(),++receipts);const business=await snapshot(),recovered=await recoverMcpOperation(tokens[1],operation.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));assert.equal(recovered.result.status,status);assert.equal(recovered.result.recovery.repeatedBusinessAction,false);assert.equal((await executeMcpOperation(tokens[1],operation.id)).status,'succeeded');assert.equal(await snapshot(),business);assert.equal(await receiptCount(),receipts);return recovered;}


    const account=await m.FinanceAccount.create({name:'Synthetic recurring account',type:'cash',currency:'PLN'}),vendor=await m.FinanceVendor.create({name:'Synthetic recurring vendor'});
    const data={kind:'expense',templateJson:{kind:'expense',accountId:account.id,currency:'PLN',amountMinor:355500,categoryId:expense.id,counterpartyId:vendor.id,description:'Synthetic recurring rent'},frequency:'monthly',interval:1,byMonthDay:1,startDate:'2027-01-01',timezone:'UTC'};
    const input={draftId:randomUUID(),data,reason:'Synthetic isolated recurring creation'};
    const beforePreview=await snapshot(),preview=await readCapability(tokens[1],'finance.recurring_rules.preview',{mode:'create',data});assert.equal(preview.status,200);assert.equal(preview.data.previewOnly,true);assert.equal(preview.data.persistedRules,false);assert.equal(preview.data.persistedOccurrences,false);assert.equal(await snapshot(),beforePreview);
    const creation=await approved('finance.recurring_rules.create',input,'recurring-create');assert.equal(await snapshot(),beforePreview);
    await assert.rejects(prepareMcpOperation(tokens[1],'finance.recurring_rules.create',{...input,draftId:randomUUID(),data:{...data,status:'active',templateJson:{...data.templateJson,fxRate:'1.000000',status:'planned'}},reason:'Equivalent explicit defaults'},'recurring-duplicate-intent'),/identical action/);
    const created=await lost(creation,'POST','/api/finance/recurring-rules',201),ruleId=created.result.data.id;assert.equal(created.result.data.templateJson.amountMinor,355500);assert.equal(created.result.data.status,'active');assert.equal(await m.FinanceTransaction.count(),0);
    await m.FinanceRecurringRule.update({templateJson:{...created.result.data.templateJson,meta:{legacy:'Retain server-owned metadata'}}},{where:{id:ruleId}});
    const update=await approved('finance.recurring_rules.update',{ruleId,changes:{templateJson:{amountMinor:400000}},reason:'Synthetic partial recurring edit'},'recurring-update');const updated=await lost(update,'PUT','/api/finance/recurring-rules/'+ruleId,200);assert.equal(updated.result.data.templateJson.amountMinor,400000);assert.equal(updated.result.data.templateJson.meta.legacy,'Retain server-owned metadata');assert.equal(updated.result.data.templateJson.accountId,account.id);
    const {executeRecurringRules}=await import('../src/finance/services/recurringRuleService.ts');
    assert.equal((await executeRecurringRules(1,{now:new Date('2027-01-01T01:00:00Z'),maxCatchUpPerRule:1})).createdTransactions,1);assert.equal((await executeRecurringRules(1,{now:new Date('2027-02-01T01:00:00Z'),maxCatchUpPerRule:1})).createdTransactions,1);
    const occurrences=await m.FinanceTransaction.findAll({order:[['id','ASC']]});assert.equal(occurrences.length,2);
    const postInput={ruleId,transactionId:occurrences[0].id,reason:'Synthetic native occurrence post'},post=await approved('finance.recurring_occurrences.post',postInput,'recurring-post');const posted=await lost(post,'POST','/api/finance/recurring-rules/'+ruleId+'/occurrences/'+occurrences[0].id+'/post',200);assert.equal(posted.result.data.transaction.status,'paid');assert.equal(posted.result.data.changed,true);
    const voidInput={ruleId,transactionId:occurrences[1].id,reason:'Synthetic native occurrence void'},voided=await approved('finance.recurring_occurrences.void',voidInput,'recurring-void');const voidResult=await lost(voided,'POST','/api/finance/recurring-rules/'+ruleId+'/occurrences/'+occurrences[1].id+'/void',200);assert.equal(voidResult.result.data.transaction.status,'void');
    await m.FinanceAccount.update({isActive:false},{where:{id:account.id}});await m.FinanceVendor.update({isActive:false},{where:{id:vendor.id}});await m.FinanceRecurringRule.update({lastError:'Synthetic stale vendor',consecutiveFailures:4},{where:{id:ruleId}});
    const beforeStop=await snapshot(),stopPreview=await readCapability(tokens[1],'finance.recurring_rules.preview',{mode:'update',ruleId,changes:{status:'paused'}});assert.equal(stopPreview.data.lifecycleStopOnly,true);assert.equal(await snapshot(),beforeStop);
    const stop=await approved('finance.recurring_rules.update',{ruleId,changes:{status:'paused'},reason:'Synthetic lifecycle stop with stale references'},'recurring-stop');assert.equal((await executeMcpOperation(tokens[1],stop.id)).status,'succeeded');assert.equal(await receiptCount(),++receipts);const stopped=await m.FinanceRecurringRule.findByPk(ruleId);assert.equal(stopped.lastError,'Synthetic stale vendor');assert.equal(stopped.consecutiveFailures,4);
    const deletion=await approved('finance.recurring_rules.delete',{ruleId,reason:'Synthetic exact recurring deletion'},'recurring-delete');await lost(deletion,'DELETE','/api/finance/recurring-rules/'+ruleId,204);assert.equal(await m.FinanceRecurringRule.findByPk(ruleId),null);assert.equal(await m.FinanceTransaction.count(),2,'Rule deletion cannot erase its ledger occurrences');
    await m.FinanceAccount.update({isActive:true},{where:{id:account.id}});await m.FinanceVendor.update({isActive:true},{where:{id:vendor.id}});await sequelize.query("UPDATE mcp_operations SET finished_at=now()-interval '10 days' WHERE id=:id",{replacements:{id:creation.id}});
    const repeated=await approved('finance.recurring_rules.create',input,'recurring-durable-draft'),beforeRepeat=await snapshot(),repeatResult=await executeMcpOperation(tokens[1],repeated.id);assert.equal(repeatResult.status,'failed');assert.equal(repeatResult.result.status,409);assert.equal(await snapshot(),beforeRepeat);
    const service=await import('../src/finance/services/recurringRuleService.ts'),other=await service.createFinanceRecurringRule({...data,templateJson:{...data.templateJson,description:'Synthetic independent rule'}},1),otherId=other.id;
    assert.equal((await executeRecurringRules(1,{now:new Date('2027-02-01T01:00:00Z'),maxCatchUpPerRule:2})).createdTransactions,2);const otherOccurrences=(await m.FinanceTransaction.findAll({order:[['id','ASC']]})).filter(row=>Number(row.meta.recurring_rule_id)===otherId);assert.equal(otherOccurrences.length,2);
    const beforeMode=await snapshot();assert.equal((await readCapability(tokens[2],'finance.recurring_rules.preview',{mode:'create',data})).status,200);await assert.rejects(readCapability(tokens[2],'finance.recurring_rules.preview',{mode:'update',ruleId:otherId,changes:{status:'paused'}}),error=>error.status===403);await assert.rejects(readCapability(tokens[2],'finance.recurring_rules.preview',{mode:'post',ruleId:otherId,transactionId:otherOccurrences[0].id}),error=>error.status===403);assert.equal(await snapshot(),beforeMode);
    const unrelated=await m.FinanceTransaction.create({kind:'income',date:'2027-01-01',accountId:account.id,currency:'PLN',amountMinor:100,baseAmountMinor:100,status:'planned',createdBy:1});await assert.rejects(readCapability(tokens[1],'finance.recurring_rules.preview',{mode:'post',ruleId:otherId,transactionId:unrelated.id}),error=>error.status===404);
    const race=await approved('finance.recurring_rules.update',{ruleId:otherId,changes:{interval:2},reason:'Synthetic native recurring race'},'recurring-race');let enter,release;const entry=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={method:'PUT',path:'/api/finance/recurring-rules/'+otherId,enter,wait};const executing=executeMcpOperation(tokens[1],race.id);await entry;try{await m.FinanceRecurringRule.update({lastError:'Native editor wins'},{where:{id:otherId}});}finally{pause=null;release();}const raced=await executing;assert.equal(raced.status,'failed');assert.equal(raced.result.status,409);assert.equal((await m.FinanceRecurringRule.findByPk(otherId)).interval,1);
    await sequelize.query(`CREATE FUNCTION refuse_recurring_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability IN('finance.recurring_rules.create','finance.recurring_rules.update','finance.recurring_rules.delete','finance.recurring_occurrences.post','finance.recurring_occurrences.void') THEN RAISE EXCEPTION 'synthetic recurring receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_recurring_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_recurring_receipt()`);
    for(const [name,payload]of [
      ['finance.recurring_rules.create',{draftId:randomUUID(),data:{...data,templateJson:{...data.templateJson,description:'Synthetic rollback creation'}}}],
      ['finance.recurring_rules.update',{ruleId:otherId,changes:{interval:3}}],['finance.recurring_rules.delete',{ruleId:otherId}],
      ['finance.recurring_occurrences.post',{ruleId:otherId,transactionId:otherOccurrences[0].id}],['finance.recurring_occurrences.void',{ruleId:otherId,transactionId:otherOccurrences[1].id}]]){
      const op=await approved(name,{...payload,reason:'Synthetic atomic recurring rollback'},'recurring-rollback-'+name.replaceAll('.','-')),before=await snapshot(),result=await executeMcpOperation(tokens[1],op.id);assert.equal(result.status,'unknown');assert.equal(await snapshot(),before);assert.equal(await receiptCount(),receipts);assert.equal((await recoverMcpOperation(tokens[1],op.id)).status,'unknown');assert.equal(await snapshot(),before);}
    await sequelize.query('DROP TRIGGER refuse_recurring_receipt ON mcp_business_receipts');
    assert.equal((await executeRecurringRules(1,{now:new Date('2027-03-01T01:00:00Z'),maxCatchUpPerRule:1})).createdTransactions,1);
    const fencedOccurrence=await m.FinanceTransaction.findOne({order:[['id','DESC']]});
    const fenced=await approved('finance.recurring_occurrences.post',{ruleId:otherId,transactionId:fencedOccurrence.id,reason:'Synthetic durable recurring receipt lock'},'recurring-receipt-fence');
    const blocker=new pg.Client({...options,database}),probe=new pg.Client({...options,database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[1],fenced.id);
      let waiting=false;const deadline=Date.now()+10000;while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(waiting,true);
      await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query("UPDATE finance_recurring_rules SET status='paused' WHERE id=$1",[otherId]),error=>error.code==='55P03');await assert.rejects(probe.query('UPDATE finance_transactions SET description=$1 WHERE id=$2',['Must not race receipt',fencedOccurrence.id]),error=>error.code==='55P03');await assert.rejects(probe.query('UPDATE finance_accounts SET name=$1 WHERE id=$2',['Must not race reference',account.id]),error=>error.code==='55P03');
      assert.equal((await recoverMcpOperation(tokens[1],fenced.id)).recovery.state,'business-transaction-in-flight');assert.equal(await receiptCount(),receipts);await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');assert.equal(await receiptCount(),++receipts);
    }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    await sequelize.query(`CREATE FUNCTION refuse_recurring_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity='finance_recurring_rule' AND NEW.action LIKE 'mcp_reviewed_%' THEN RAISE EXCEPTION 'synthetic recurring audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_recurring_audit BEFORE INSERT ON finance_audit_logs FOR EACH ROW EXECUTE FUNCTION refuse_recurring_audit()`);
    const failedAudit=await approved('finance.recurring_rules.create',{draftId:randomUUID(),data:{...data,interval:9},reason:'Synthetic native/audit atomic rollback'},'recurring-audit-rollback'),beforeAudit=await snapshot();assert.equal((await executeMcpOperation(tokens[1],failedAudit.id)).status,'unknown');assert.equal(await snapshot(),beforeAudit);assert.equal(await receiptCount(),receipts);assert.equal((await recoverMcpOperation(tokens[1],failedAudit.id)).status,'unknown');await sequelize.query('DROP TRIGGER refuse_recurring_audit ON finance_audit_logs');
    const Profile=(await import('../src/models/StaffProfile.ts')).default;await Profile.create({userId:2,staffType:'long_term',financeVendorId:vendor.id});const beforeProtected=await snapshot();await assert.rejects(readCapability(tokens[1],'finance.recurring_rules.preview',{mode:'post',ruleId:otherId,transactionId:otherOccurrences[1].id}),error=>error.status===503);assert.equal(await snapshot(),beforeProtected,'Native staff-payment protection must refuse the preview without saving anything');
    const denied=await approved('finance.recurring_rules.update',{ruleId:otherId,changes:{interval:4},reason:'Synthetic current module revocation'},'recurring-permission-revoke');await m.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:modules['finance-recurring'].id,actionId:actions.update.id}});try{await assert.rejects(executeMcpOperation(tokens[1],denied.id),error=>error.status===403);await assert.rejects(getMcpOperation(tokens[1],denied.id),error=>error.status===403);}finally{await m.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:modules['finance-recurring'].id,actionId:actions.update.id}});}
    const scoped=await approved('finance.recurring_rules.update',{ruleId:otherId,changes:{interval:5},reason:'Synthetic product scope reduction'},'recurring-product-scope',3);await m.UserTypeProductType.create({userTypeId:3,productTypeId:700});await assert.rejects(executeMcpOperation(tokens[3],scoped.id),error=>error.status===403);
    for(const actor of [4,5])await assert.rejects(prepareMcpOperation(tokens[actor],'finance.recurring_rules.create',{...input,draftId:randomUUID()},'recurring-forbidden-'+actor),error=>error.status===403);
    const unapproved=await prepareMcpOperation(tokens[2],'finance.recurring_rules.create',{draftId:randomUUID(),data:{...data,interval:7},reason:'Synthetic own approval'},'recurring-unapproved');await assert.rejects(approveOwnMcpOperation(unapproved.id,1,true,unapproved.previewHash),error=>error.status===404);await assert.rejects(executeMcpOperation(tokens[2],unapproved.id),error=>error.status===409);
    const ui=await fetch(base+'/api/finance/recurring-rules',{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({...data,interval:8})});assert.equal(ui.status,201);assert.equal(await receiptCount(),receipts);assert.equal(remoteFetches,0);
    await assert.rejects(recurringDown({context:sequelize.getQueryInterface()}),/Preserve it before rollback/);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(sequelize)await sequelize.close();
    if(!/^codex_mcp_fin_recurring_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable finance database');await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
