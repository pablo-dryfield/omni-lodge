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
import {up as budgetUp,down as budgetDown} from '../src/migrations/202612310004-mcp-finance-budget-drafts.ts';

test('finance budgets preserve native month/category uniqueness, locked source, authority and atomic audit/recovery',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_fin_budget_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    let remoteFetches=0;originalFetch=globalThis.fetch;globalThis.fetch=async(input,...args)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
      if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return originalFetch(input,...args);
      remoteFetches++;throw new Error('No external provider is permitted in a finance directory fixture');
    };
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    for(const model of [...new Set(Object.values(sequelize.models))]){
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});await receiptUp({context:sequelize.getQueryInterface()});await draftUp({context:sequelize.getQueryInterface()});await ledgerUp({context:sequelize.getQueryInterface()});await budgetUp({context:sequelize.getQueryInterface()});
    const m={};for(const name of ['User','UserType','UserTypeProductType','Page','RolePagePermission','ConfigValue','Currency'])m[name]=(await import(`../src/models/${name}.ts`)).default;
    for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog','FinanceBudget'])m[name]=(await import(`../src/finance/models/${name}.ts`)).default;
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
    const {getCapability,parseCapabilityInput}=await import('../src/services/mcp/capabilities.ts');
    const approved=async(name,input,key,actor=1)=>{const operation=await prepareMcpOperation(tokens[actor],name,input,key);await approveOwnMcpOperation(operation.id,actor,true,operation.previewHash);return operation;};
    const receiptCount=async()=>Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_business_receipts'))[0][0].count);
    const snapshot=async()=>{const result={};for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog','FinanceBudget'])result[name]=(await m[name].findAll({order:[['id','ASC']]})).map(row=>row.toJSON());result.drafts=(await sequelize.query('SELECT * FROM mcp_finance_directory_drafts ORDER BY operation_id'))[0];return JSON.stringify(result);};
    let receipts=0;
    async function lost(operation,method,path,status){loseResponse={method,path};const uncertain=await executeMcpOperation(tokens[1],operation.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));assert.equal(await receiptCount(),++receipts);const business=await snapshot(),recovered=await recoverMcpOperation(tokens[1],operation.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));assert.equal(recovered.result.status,status);assert.equal(recovered.result.recovery.repeatedBusinessAction,false);assert.equal((await executeMcpOperation(tokens[1],operation.id)).status,'succeeded');assert.equal(await snapshot(),business);assert.equal(await receiptCount(),receipts);return recovered;}

    const data={period:'2027-01',categoryId:expense.id,currency:'PLN',amountMinor:12345},input={draftId:randomUUID(),data,reason:'Synthetic isolated monthly budget'};
    const beforeCreate=await snapshot(),creation=await approved('finance.budgets.create',input,'budget-create');assert.equal(await snapshot(),beforeCreate);
    await assert.rejects(prepareMcpOperation(tokens[1],'finance.budgets.create',{...input,draftId:randomUUID(),reason:'Different explanation'},'budget-semantic-duplicate'),/identical action/);
    const created=await lost(creation,'POST','/api/finance/budgets',201),budgetId=created.result.data.id;assert.equal(created.result.data.amountMinor,12345);assert.equal(await m.FinanceBudget.count(),1);
    await sequelize.query("UPDATE mcp_operations SET finished_at=now()-interval '10 days' WHERE id=:id",{replacements:{id:creation.id}});
    const repeated=await approved('finance.budgets.create',input,'budget-durable-draft'),beforeRepeat=await snapshot(),repeatResult=await executeMcpOperation(tokens[1],repeated.id);assert.equal(repeatResult.status,'failed');assert.equal(repeatResult.result.status,409);assert.equal(await snapshot(),beforeRepeat);
    const update=await approved('finance.budgets.update',{id:budgetId,changes:{amountMinor:23456},reason:'Synthetic partial budget edit'},'budget-update');
    const updated=await lost(update,'PUT','/api/finance/budgets/'+budgetId,200);assert.equal(updated.result.data.amountMinor,23456);assert.equal(updated.result.data.period,data.period);assert.equal(updated.result.data.currency,data.currency);assert.equal(updated.result.data.categoryId,data.categoryId);
    const audit=await m.FinanceAuditLog.findOne({where:{entity:'finance_budget',entityId:budgetId,action:'update'},order:[['id','DESC']]});assert.equal(audit.performedBy,1);assert.equal(audit.metadata.before.amountMinor,12345);assert.equal(audit.metadata.after.amountMinor,23456);assert.equal(audit.metadata.operationId,update.id);
    const temporary=await m.FinanceBudget.create({...data,period:'2027-02'}),deletion=await approved('finance.budgets.delete',{id:temporary.id,reason:'Synthetic exact budget deletion'},'budget-delete');await lost(deletion,'DELETE','/api/finance/budgets/'+temporary.id,204);assert.equal(await m.FinanceBudget.findByPk(temporary.id),null);
    const stale=await approved('finance.budgets.update',{id:budgetId,changes:{amountMinor:30000},reason:'Synthetic stale budget edit'},'budget-stale');await m.FinanceBudget.update({amountMinor:25000},{where:{id:budgetId}});await assert.rejects(executeMcpOperation(tokens[1],stale.id),/underlying information changed/);
    const race=await approved('finance.budgets.update',{id:budgetId,changes:{amountMinor:30001},reason:'Synthetic concurrent native editor'},'budget-race');let enter,release;const entry=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={method:'PUT',path:'/api/finance/budgets/'+budgetId,enter,wait};
    const executing=executeMcpOperation(tokens[1],race.id);await entry;try{await m.FinanceBudget.update({amountMinor:26000},{where:{id:budgetId}});}finally{pause=null;release();}const raced=await executing;assert.equal(raced.status,'failed');assert.equal(raced.result.status,409);assert.equal((await m.FinanceBudget.findByPk(budgetId)).amountMinor,26000);
    const fenced=await approved('finance.budgets.update',{id:budgetId,changes:{amountMinor:27000},reason:'Synthetic receipt lock'},'budget-receipt-fence');const blocker=new pg.Client({...options,database}),probe=new pg.Client({...options,database});await blocker.connect();await probe.connect();let inFlight;
    try{await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[1],fenced.id);let waiting=false;const deadline=Date.now()+10000;while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(waiting,true);await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query('UPDATE finance_budgets SET amount_minor=1 WHERE id=$1',[budgetId]),error=>error.code==='55P03');assert.equal((await recoverMcpOperation(tokens[1],fenced.id)).recovery.state,'business-transaction-in-flight');await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');assert.equal(await receiptCount(),++receipts);}finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    await sequelize.query(`CREATE FUNCTION refuse_budget_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability LIKE 'finance.budgets.%' THEN RAISE EXCEPTION 'synthetic budget receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_budget_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_budget_receipt()`);
    for(const action of ['create','update','delete']){const payload=action==='create'?{draftId:randomUUID(),data:{...data,period:'2027-03'}}:action==='update'?{id:budgetId,changes:{amountMinor:28000}}:{id:budgetId};const op=await approved('finance.budgets.'+action,{...payload,reason:'Synthetic atomic budget rollback'},'budget-rollback-'+action),before=await snapshot(),result=await executeMcpOperation(tokens[1],op.id);assert.equal(result.status,'unknown');assert.equal(await snapshot(),before);assert.equal(await receiptCount(),receipts);assert.equal((await recoverMcpOperation(tokens[1],op.id)).status,'unknown');assert.equal(await snapshot(),before);}
    await sequelize.query('DROP TRIGGER refuse_budget_receipt ON mcp_business_receipts');
    const duplicate=await approved('finance.budgets.create',{draftId:randomUUID(),data,reason:'Synthetic native unique constraint'},'budget-native-duplicate'),beforeDuplicate=await snapshot();assert.equal((await executeMcpOperation(tokens[1],duplicate.id)).status,'unknown');assert.equal(await snapshot(),beforeDuplicate);
    const missing=await approved('finance.budgets.create',{draftId:randomUUID(),data:{...data,period:'2027-04',categoryId:999999},reason:'Synthetic missing category'},'budget-missing-reference'),beforeMissing=await snapshot();assert.equal((await executeMcpOperation(tokens[1],missing.id)).status,'unknown');assert.equal(await snapshot(),beforeMissing);
    const revoked=await approved('finance.budgets.update',{id:budgetId,changes:{amountMinor:29000},reason:'Synthetic current page denial'},'budget-page-denial');await m.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});try{await assert.rejects(executeMcpOperation(tokens[1],revoked.id),error=>error.status===403);await assert.rejects(getMcpOperation(tokens[1],revoked.id),error=>error.status===403);}finally{await m.RolePagePermission.update({canView:true},{where:{userTypeId:1,pageId:page.id}});}
    for(const actor of [4,5])await assert.rejects(prepareMcpOperation(tokens[actor],'finance.budgets.create',{...input,draftId:randomUUID()},'budget-denied-'+actor),error=>error.status===403);
    const scoped=await approved('finance.budgets.update',{id:budgetId,changes:{amountMinor:30002},reason:'Synthetic current product scope'},'budget-scoped',3);await m.UserTypeProductType.create({userTypeId:3,productTypeId:700});await assert.rejects(executeMcpOperation(tokens[3],scoped.id),error=>error.status===403);
    const unapproved=await prepareMcpOperation(tokens[2],'finance.budgets.create',{draftId:randomUUID(),data:{...data,period:'2027-05'},reason:'Synthetic own approval'},'budget-unapproved');await assert.rejects(approveOwnMcpOperation(unapproved.id,1,true,unapproved.previewHash),error=>error.status===404);await assert.rejects(executeMcpOperation(tokens[2],unapproved.id),error=>error.status===409);
    const ui=await fetch(base+'/api/finance/budgets',{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({...data,period:'2027-06'})});assert.equal(ui.status,201);assert.equal(await receiptCount(),receipts);assert.equal(remoteFetches,0);
    await assert.rejects(budgetDown({context:sequelize.getQueryInterface()}),/Preserve it before rollback/);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(sequelize)await sequelize.close();
    if(!/^codex_mcp_fin_budget_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable finance database');await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
