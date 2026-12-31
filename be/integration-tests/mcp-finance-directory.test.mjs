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
import {up as draftUp,down as draftDown} from '../src/migrations/202612310002-mcp-finance-directory-drafts.ts';

test('finance directory MCP writes preserve native validation, current authority, locked revisions and atomic audit/recovery',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_fin_dir_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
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
    await up({context:sequelize.getQueryInterface()});await receiptUp({context:sequelize.getQueryInterface()});await draftUp({context:sequelize.getQueryInterface()});
    const m={};for(const name of ['User','UserType','UserTypeProductType','Page','RolePagePermission','ConfigValue','Currency'])m[name]=(await import(`../src/models/${name}.ts`)).default;
    for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog'])m[name]=(await import(`../src/finance/models/${name}.ts`)).default;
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
    const snapshot=async()=>{const result={};for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog'])result[name]=(await m[name].findAll({order:[['id','ASC']]})).map(row=>row.toJSON());result.drafts=(await sequelize.query('SELECT * FROM mcp_finance_directory_drafts ORDER BY operation_id'))[0];return JSON.stringify(result);};
    let receipts=0;
    async function lost(operation,method,path,status){loseResponse={method,path};const uncertain=await executeMcpOperation(tokens[1],operation.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));assert.equal(await receiptCount(),++receipts);const business=await snapshot(),recovered=await recoverMcpOperation(tokens[1],operation.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));assert.equal(recovered.result.status,status);assert.equal(recovered.result.recovery.repeatedBusinessAction,false);assert.equal((await executeMcpOperation(tokens[1],operation.id)).status,'succeeded');assert.equal(await snapshot(),business);assert.equal(await receiptCount(),receipts);return recovered;}
    const ids={};
    for(const[resource,modelName,data]of defs){
      const prefix='finance.'+resource,path='/api/finance/'+resource,input={draftId:randomUUID(),data,reason:'Synthetic isolated finance creation'};
      const before=await snapshot(),created=await approved(prefix+'.create',input,'finance-create-'+resource);assert.equal(await snapshot(),before,'Preparation/approval cannot mutate finance records');assert.equal(getCapability(prefix+'.create').recovery,'transactional-database-receipt-v1');
      await assert.rejects(prepareMcpOperation(tokens[1],prefix+'.create',{...input,draftId:input.draftId.toUpperCase(),reason:'Different reason cannot duplicate the same draft'},'finance-create-duplicate-'+resource),/identical action/);
      await assert.rejects(prepareMcpOperation(tokens[1],prefix+'.create',{...input,draftId:randomUUID()},'finance-create-new-draft-duplicate-'+resource),/identical action/);
      const creation=await lost(created,'POST',path,201);ids[resource]=creation.result.data.id;assert.equal(creation.result.data.name,data.name);assert.equal(await m[modelName].count({where:{name:data.name}}),1);
      await sequelize.query("UPDATE mcp_operations SET finished_at=now()-interval '10 days' WHERE id=:id",{replacements:{id:created.id}});
      const repeated=await approved(prefix+'.create',{...input,reason:'Synthetic durable draft reuse'},'finance-old-draft-'+resource),beforeRepeated=await snapshot(),repeatResult=await executeMcpOperation(tokens[1],repeated.id);assert.equal(repeatResult.status,'failed');assert.equal(repeatResult.result.status,409);assert.equal(await snapshot(),beforeRepeated,'The persistent draft fence outlives the generic duplicate window');assert.equal(await receiptCount(),receipts);
      const row=await m[modelName].findByPk(ids[resource]),update=await approved(prefix+'.update',{id:row.id,changes:{name:data.name+' updated'},reason:'Synthetic partial finance update'},'finance-update-'+resource);
      const changed=await lost(update,'PUT',path+'/'+row.id,200);assert.equal(changed.result.data.name,data.name+' updated');await row.reload();if(data.notes)assert.equal(row.notes,data.notes);if(data.bankTransferInstructions)assert.equal(row.bankTransferInstructions,data.bankTransferInstructions);if(data.defaultCategoryId)assert.equal(row.defaultCategoryId,data.defaultCategoryId);
      const audit=await m.FinanceAuditLog.findOne({where:{entity:'finance_'+resource.replace(/ies$/,'y').replace(/s$/,''),entityId:row.id,action:'update'},order:[['id','DESC']]});assert.equal(audit.performedBy,1);assert.equal(audit.metadata.before.name,data.name);assert.equal(audit.metadata.after.name,data.name+' updated');assert.equal(audit.metadata.operationId,update.id);
      const disposable=await m[modelName].create({...data,name:'Synthetic delete '+resource}),deletion=await approved(prefix+'.delete',{id:disposable.id,reason:'Synthetic exact finance deletion'},'finance-delete-'+resource);
      await lost(deletion,'DELETE',path+'/'+disposable.id,204);assert.equal(await m[modelName].findByPk(disposable.id),null);
      for(const actor of [4,5])await assert.rejects(prepareMcpOperation(tokens[actor],prefix+'.create',{...input,draftId:randomUUID()},'finance-forbidden-'+resource+'-'+actor),error=>error.status===403);
      assert.throws(()=>parseCapabilityInput(getCapability(prefix+'.update'),{id:row.id,changes:{id:99},reason:'Synthetic ID injection'}),/Invalid capability input/);
    }
    const invalid=await approved('finance.vendors.create',{draftId:randomUUID(),data:{name:'Synthetic invalid vendor',defaultCategoryId:income.id},reason:'Synthetic native validation'},'finance-invalid-vendor');const invalidResult=await executeMcpOperation(tokens[1],invalid.id);assert.equal(invalidResult.status,'failed');assert.equal(invalidResult.result.status,400);assert.equal(await m.FinanceVendor.count({where:{name:'Synthetic invalid vendor'}}),0);assert.equal(await receiptCount(),receipts);
    const sourceChanged=await approved('finance.clients.delete',{id:ids.clients,reason:'Synthetic changed source'},'finance-stale-client-delete');await m.FinanceClient.update({notes:'Changed after approval'},{where:{id:ids.clients}});await assert.rejects(executeMcpOperation(tokens[1],sourceChanged.id),/underlying information changed/);assert.ok(await m.FinanceClient.findByPk(ids.clients));
    const race=await approved('finance.accounts.update',{id:ids.accounts,changes:{name:'Must not overwrite editor'},reason:'Synthetic native revision race'},'finance-account-race');let entered,release;const entry=new Promise(resolve=>{entered=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={method:'PUT',path:'/api/finance/accounts/'+ids.accounts,enter:entered,wait};
    const executing=executeMcpOperation(tokens[1],race.id);await entry;
    try{const edit=await fetch(base+'/api/finance/accounts/'+ids.accounts,{method:'PUT',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({name:'Native editor wins'})});assert.equal(edit.status,200);}finally{pause=null;release();}
    const raceResult=await executing;assert.equal(raceResult.status,'failed');assert.equal(raceResult.result.status,409);assert.equal((await m.FinanceAccount.findByPk(ids.accounts)).name,'Native editor wins');assert.equal(await receiptCount(),receipts);
    const fenced=await approved('finance.accounts.update',{id:ids.accounts,changes:{bankName:'Synthetic reviewed bank'},reason:'Synthetic receipt fence'},'finance-receipt-fence');
    const blocker=new pg.Client({...options,database}),probe=new pg.Client({...options,database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[1],fenced.id);
      const deadline=Date.now()+10000;let waiting=false;while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}
      assert.equal(waiting,true);await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query('UPDATE finance_accounts SET name=$1 WHERE id=$2',['Must not race the receipt',ids.accounts]),error=>error.code==='55P03');
      const during=await recoverMcpOperation(tokens[1],fenced.id);assert.equal(during.recovery.state,'business-transaction-in-flight');assert.equal(await receiptCount(),receipts);
      await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');assert.equal(await receiptCount(),++receipts);assert.equal((await m.FinanceAccount.findByPk(ids.accounts)).bankName,'Synthetic reviewed bank');
    }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    // Finance row, retained native audit and receipt must all roll back together.
    await sequelize.query(`CREATE FUNCTION refuse_finance_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability LIKE 'finance.%' THEN RAISE EXCEPTION 'synthetic finance receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_finance_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_finance_receipt()`);
    for(const[resource,,data]of defs)for(const action of ['create','update','delete']){
      const input=action==='create'?{draftId:randomUUID(),data:{...data,name:'Synthetic rollback '+resource}}:action==='update'?{id:ids[resource],changes:{name:'Synthetic rollback update '+resource}}:{id:ids[resource]};
      const operation=await approved('finance.'+resource+'.'+action,{...input,reason:'Synthetic atomic finance rollback'},'finance-rollback-'+resource+'-'+action),before=await snapshot();const result=await executeMcpOperation(tokens[1],operation.id);assert.equal(result.status,'unknown');assert.equal(await snapshot(),before,'A receipt failure must also roll back the row and its native finance audit');assert.equal(await receiptCount(),receipts);
      const recovery=await recoverMcpOperation(tokens[1],operation.id);assert.equal(recovery.status,'unknown');assert.equal(await snapshot(),before);
    }
    await sequelize.query('DROP TRIGGER refuse_finance_receipt ON mcp_business_receipts');
    const denied=await approved('finance.categories.update',{id:ids.categories,changes:{name:'Must not bypass revoked page'},reason:'Synthetic live page revocation'},'finance-page-revocation');await m.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});
    try{await assert.rejects(executeMcpOperation(tokens[1],denied.id),error=>error.status===403);await assert.rejects(getMcpOperation(tokens[1],denied.id),error=>error.status===403);}finally{await m.RolePagePermission.update({canView:true},{where:{userTypeId:1,pageId:page.id}});}
    const scoped=await approved('finance.clients.create',{draftId:randomUUID(),data:{name:'Synthetic scoped refusal'},reason:'Synthetic scope reduction'},'finance-scoped-refusal',3);await m.UserTypeProductType.create({userTypeId:3,productTypeId:700});await assert.rejects(executeMcpOperation(tokens[3],scoped.id),error=>error.status===403);await assert.rejects(getMcpOperation(tokens[3],scoped.id),error=>error.status===403);
    const foreignOwned=await prepareMcpOperation(tokens[2],'finance.clients.create',{draftId:randomUUID(),data:{name:'Synthetic manager draft'},reason:'Synthetic ownership'},'finance-owner-check');await assert.rejects(approveOwnMcpOperation(foreignOwned.id,1,true,foreignOwned.previewHash),error=>error.status===404);
    await assert.rejects(executeMcpOperation(tokens[2],foreignOwned.id),error=>error.status===409&&/Approve/.test(error.message));assert.equal(await m.FinanceClient.count({where:{name:'Synthetic manager draft'}}),0);
    // A native reference still blocks deletion; no ledger transaction disappears.
    const linked=await m.FinanceAccount.create({name:'Synthetic referenced account',type:'cash',currency:'PLN'});await m.FinanceTransaction.create({kind:'income',date:'2026-12-01',accountId:linked.id,currency:'PLN',amountMinor:100,baseAmountMinor:100,status:'paid',createdBy:1});const blocked=await approved('finance.accounts.delete',{id:linked.id,reason:'Synthetic referenced deletion'},'finance-linked-deletion'),beforeBlocked=await snapshot();assert.equal((await executeMcpOperation(tokens[1],blocked.id)).status,'unknown');assert.equal(await snapshot(),beforeBlocked);
    // Original UI calls do not require an MCP digest or create MCP receipts.
    const ui=await fetch(base+'/api/finance/clients',{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({name:'Synthetic original UI client'})});assert.equal(ui.status,201);const uiClient=await ui.json();assert.ok(await m.FinanceClient.findByPk(uiClient.id));assert.equal(await receiptCount(),receipts);assert.equal(remoteFetches,0);
    await assert.rejects(draftDown({context:sequelize.getQueryInterface()}),/Preserve it before rollback/);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(sequelize)await sequelize.close();
    if(!/^codex_mcp_fin_dir_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable finance database');await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
