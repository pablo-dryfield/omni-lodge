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
import {up as ledgerUp,down as ledgerDown} from '../src/migrations/202612310003-mcp-finance-ledger-drafts.ts';

test('finance ledger writes preserve native calculations, current authority, locked references and atomic paired recovery',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_fin_ledger_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    let remoteFetches=0;originalFetch=globalThis.fetch;globalThis.fetch=async(input,...args)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
      if(['127.0.0.1','localhost','[::1]'].includes(url.hostname)){const response=await originalFetch(input,...args);if(!response.ok)console.log('Synthetic native refusal',response.status,await response.clone().text());return response;}
      remoteFetches++;throw new Error('No external provider is permitted in a finance directory fixture');
    };
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    for(const model of [...new Set(Object.values(sequelize.models))]){
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});await receiptUp({context:sequelize.getQueryInterface()});await draftUp({context:sequelize.getQueryInterface()});await ledgerUp({context:sequelize.getQueryInterface()});
    const m={};for(const name of ['User','UserType','UserTypeProductType','Page','RolePagePermission','ConfigValue','Currency','Module','Action','RoleModulePermission'])m[name]=(await import(`../src/models/${name}.ts`)).default;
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
    const module=await m.Module.create({pageId:page.id,slug:'finance-transactions',name:'Synthetic ledger'});
    const actions={};for(const key of ['view','create','update']){actions[key]=await m.Action.create({key,name:key});for(const userTypeId of [1,2,3,4])await m.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:actions[key].id,allowed:true,status:true});}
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
    const snapshot=async()=>{const result={};for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog'])result[name]=(await m[name].findAll({order:[['id','ASC']]})).map(row=>row.toJSON());result.drafts=(await sequelize.query('SELECT * FROM mcp_finance_directory_drafts ORDER BY operation_id'))[0];return JSON.stringify(result);};
    let receipts=0;
    async function lost(operation,method,path,status){loseResponse={method,path};const uncertain=await executeMcpOperation(tokens[1],operation.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));assert.equal(await receiptCount(),++receipts);const business=await snapshot(),recovered=await recoverMcpOperation(tokens[1],operation.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));assert.equal(recovered.result.status,status);assert.equal(recovered.result.recovery.repeatedBusinessAction,false);assert.equal((await executeMcpOperation(tokens[1],operation.id)).status,'succeeded');assert.equal(await snapshot(),business);assert.equal(await receiptCount(),receipts);return recovered;}

    const account=await m.FinanceAccount.create({name:'Synthetic ordinary account',type:'cash',currency:'PLN'}),other=await m.FinanceAccount.create({name:'Synthetic receiving account',type:'bank',currency:'PLN'});
    const vendor=await m.FinanceVendor.create({name:'Synthetic vendor'}),clientRow=await m.FinanceClient.create({name:'Synthetic client'}),secondClient=await m.FinanceClient.create({name:'Synthetic second client'});
    const data={kind:'income',date:'2026-12-01',accountId:account.id,currency:'PLN',counterpartyType:'client',counterpartyId:clientRow.id,amountMinor:12345,fxRate:'1.000000',description:'Synthetic retained description'};
    const createInput={draftId:randomUUID(),data,reason:'Synthetic isolated ledger creation'};
    const beforePreview=await snapshot(),preview=await readCapability(tokens[1],'finance.transactions.create_preview',{data});
    assert.equal(preview.status,200);assert.equal(preview.data.previewOnly,true);assert.equal(preview.data.persistedLedger,false);assert.equal(preview.data.prepared.baseAmountMinor,12345);assert.equal(await snapshot(),beforePreview);
    const creation=await approved('finance.transactions.create',createInput,'ledger-create');assert.equal(await snapshot(),beforePreview);
    await assert.rejects(prepareMcpOperation(tokens[1],'finance.transactions.create',{...createInput,draftId:randomUUID(),data:{...data,fxRate:1,status:'planned'},reason:'Equivalent explicit defaults'},'ledger-duplicate-intent'),/identical action/);
    const created=await lost(creation,'POST','/api/finance/transactions',201),recordId=created.result.data.id;assert.equal(created.result.data.amountMinor,12345);assert.equal(created.result.data.baseAmountMinor,12345);assert.equal(await m.FinanceTransaction.count(),1);
    const patch={counterpartyType:'client',counterpartyId:secondClient.id,amountMinor:20000,fxRate:'1.125000'};
    const update=await approved('finance.transactions.update',{transactionId:recordId,changes:patch,reason:'Synthetic native partial edit'},'ledger-update');
    const changed=await lost(update,'PUT','/api/finance/transactions/'+recordId,200);assert.equal(changed.result.data.counterpartyId,secondClient.id);assert.equal(changed.result.data.description,data.description);assert.equal(changed.result.data.baseAmountMinor,22500);
    const transferData={fromAccountId:account.id,toAccountId:other.id,date:'2026-12-02',currency:'PLN',amountMinor:10000,fxRate:'1.25'};
    const transferInput={draftId:randomUUID(),data:transferData,reason:'Synthetic paired ledger transfer'};
    const beforeTransfer=await snapshot(),transferPreview=await readCapability(tokens[1],'finance.transfers.create_preview',{data:transferData});assert.equal(await snapshot(),beforeTransfer);assert.equal(transferPreview.data.prepared.debit.baseAmountMinor,12500);assert.equal(transferPreview.data.prepared.idsAssignedAtSave,true);
    const transfer=await approved('finance.transfers.create',transferInput,'ledger-transfer');
    const transferred=await lost(transfer,'POST','/api/finance/transfers',201),pair=transferred.result.data;assert.equal(pair.debit.meta.transfer_group_id,pair.credit.meta.transfer_group_id);assert.ok(pair.debit.meta.transfer_group_id);assert.equal(pair.debit.meta.direction,'out');assert.equal(pair.credit.meta.direction,'in');assert.equal(await m.FinanceTransaction.count(),3);
    for(const operation of [creation,transfer]){await sequelize.query("UPDATE mcp_operations SET finished_at=now()-interval '10 days' WHERE id=:id",{replacements:{id:operation.id}});const isTransfer=operation.id===transfer.id,name=isTransfer?'finance.transfers.create':'finance.transactions.create',input=isTransfer?transferInput:createInput;
      const repeated=await approved(name,input,'ledger-durable-'+isTransfer),before=await snapshot(),result=await executeMcpOperation(tokens[1],repeated.id);assert.equal(result.status,'failed');assert.equal(result.result.status,409);assert.equal(await snapshot(),before);}
    const audit=await m.FinanceAuditLog.findOne({where:{entityId:recordId,action:'mcp_reviewed_update'}});assert.equal(audit.performedBy,1);assert.equal(audit.metadata.before.amountMinor,12345);assert.equal(audit.metadata.after.amountMinor,20000);assert.equal(audit.metadata.operationId,update.id);
    const race=await approved('finance.transactions.update',{transactionId:recordId,changes:{description:'Must not overwrite native editor'},reason:'Synthetic locked race'},'ledger-race');let enter,release;const entry=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={method:'PUT',path:'/api/finance/transactions/'+recordId,enter,wait};
    const executing=executeMcpOperation(tokens[1],race.id);await entry;try{await m.FinanceTransaction.update({description:'Native editor wins'},{where:{id:recordId}});}finally{pause=null;release();}const raced=await executing;assert.equal(raced.status,'failed');assert.equal(raced.result.status,409);assert.equal((await m.FinanceTransaction.findByPk(recordId)).description,'Native editor wins');
    const reference=await approved('finance.transactions.create',{...createInput,draftId:randomUUID(),data:{...data,amountMinor:54321},reason:'Synthetic changed reference'},'ledger-reference');await m.FinanceAccount.update({name:'Changed account label'},{where:{id:account.id}});await assert.rejects(executeMcpOperation(tokens[1],reference.id),/underlying information changed/);assert.equal(await m.FinanceTransaction.count(),3);
    // Both transfer legs and both native audits must disappear on a receipt failure.
    await sequelize.query(`CREATE FUNCTION refuse_ledger_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability IN('finance.transactions.create','finance.transactions.update','finance.transfers.create') THEN RAISE EXCEPTION 'synthetic ledger receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_ledger_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_ledger_receipt()`);
    for(const [name,input,path,method] of [
      ['finance.transactions.create',{draftId:randomUUID(),data:{...data,amountMinor:11111},reason:'Synthetic create rollback'},'/api/finance/transactions','POST'],
      ['finance.transactions.update',{transactionId:recordId,changes:{amountMinor:11111},reason:'Synthetic update rollback'},'/api/finance/transactions/'+recordId,'PUT'],
      ['finance.transfers.create',{draftId:randomUUID(),data:{...transferData,amountMinor:11111},reason:'Synthetic paired rollback'},'/api/finance/transfers','POST']]){
      const op=await approved(name,input,'ledger-rollback-'+name.replaceAll('.','-')),before=await snapshot(),result=await executeMcpOperation(tokens[1],op.id);assert.equal(result.status,'unknown');assert.equal(await snapshot(),before);assert.equal(await receiptCount(),receipts);assert.equal((await recoverMcpOperation(tokens[1],op.id)).status,'unknown');assert.equal(await snapshot(),before);}
    await sequelize.query('DROP TRIGGER refuse_ledger_receipt ON mcp_business_receipts');
    const fenced=await approved('finance.transactions.update',{transactionId:recordId,changes:{description:'Synthetic receipt lock proof'},reason:'Synthetic durable lock fence'},'ledger-receipt-fence');
    const blocker=new pg.Client({...options,database}),probe=new pg.Client({...options,database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[1],fenced.id);
      let waiting=false;const deadline=Date.now()+10000;while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(waiting,true);
      await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query('UPDATE finance_transactions SET description=$1 WHERE id=$2',['Must not race receipt',recordId]),error=>error.code==='55P03');await assert.rejects(probe.query('UPDATE finance_accounts SET name=$1 WHERE id=$2',['Must not race reference',account.id]),error=>error.code==='55P03');
      const during=await recoverMcpOperation(tokens[1],fenced.id);assert.equal(during.recovery.state,'business-transaction-in-flight');assert.equal(await receiptCount(),receipts);await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');assert.equal(await receiptCount(),++receipts);
    }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    const unapproved=await prepareMcpOperation(tokens[2],'finance.transactions.create',{draftId:randomUUID(),data:{...data,amountMinor:33333},reason:'Synthetic own approval'},'ledger-unapproved');await assert.rejects(approveOwnMcpOperation(unapproved.id,1,true,unapproved.previewHash),error=>error.status===404);await assert.rejects(executeMcpOperation(tokens[2],unapproved.id),error=>error.status===409);
    const revoked=await approved('finance.transactions.update',{transactionId:recordId,changes:{amountMinor:40000},reason:'Synthetic module removal'},'ledger-module-revocation');await m.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:module.id,actionId:actions.update.id}});try{await assert.rejects(executeMcpOperation(tokens[1],revoked.id),error=>error.status===403);await assert.rejects(getMcpOperation(tokens[1],revoked.id),error=>error.status===403);}finally{await m.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:module.id,actionId:actions.update.id}});}
    for(const actor of [4,5])await assert.rejects(prepareMcpOperation(tokens[actor],'finance.transactions.create',{draftId:randomUUID(),data,reason:'Synthetic role/scope refusal'},'ledger-denied-'+actor),error=>error.status===403);
    const scoped=await approved('finance.transactions.update',{transactionId:recordId,changes:{description:'Scoped refusal'},reason:'Synthetic scope reduction'},'ledger-scope',3);await m.UserTypeProductType.create({userTypeId:3,productTypeId:700});await assert.rejects(executeMcpOperation(tokens[3],scoped.id),error=>error.status===403);
    // Native protected workflows remain unavailable even to an MCP administrator.
    const Fund=(await import('../src/finance/models/VolunteerFund.ts')).default,Profile=(await import('../src/models/StaffProfile.ts')).default;
    const fundAccount=await m.FinanceAccount.create({name:'Synthetic fund account',type:'cash',currency:'PLN'});await Fund.create({name:'Synthetic protected fund',slug:'synthetic-ledger-fund',currency:'PLN',linkedAccountId:fundAccount.id});
    const beforeProtected=await snapshot();await assert.rejects(readCapability(tokens[1],'finance.transfers.create_preview',{data:{...transferData,fromAccountId:fundAccount.id}}),error=>error.status===400);await assert.rejects(readCapability(tokens[1],'finance.transactions.create_preview',{data:{...data,invoiceFileId:999999}}),error=>error.status===400);
    await Profile.create({userId:2,staffType:'long_term',financeVendorId:vendor.id});await assert.rejects(readCapability(tokens[1],'finance.transactions.create_preview',{data:{...data,kind:'expense',status:'paid',counterpartyType:'vendor',counterpartyId:vendor.id}}),error=>error.status===400);assert.equal(await snapshot(),beforeProtected);assert.equal(await receiptCount(),receipts);
    const ui=await fetch(base+'/api/finance/transactions',{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({...data,amountMinor:700})});assert.equal(ui.status,201);assert.equal(await receiptCount(),receipts);assert.equal(remoteFetches,0);
    await assert.rejects(ledgerDown({context:sequelize.getQueryInterface()}),/Preserve it before rollback/);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(sequelize)await sequelize.close();
    if(!/^codex_mcp_fin_ledger_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable finance database');await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
