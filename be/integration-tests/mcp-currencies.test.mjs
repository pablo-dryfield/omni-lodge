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

test('currency MCP preserves native rates, history, dependencies, permissions and atomic recovery',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_currency_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','RolePagePermission','RoleModulePermission','ConfigValue','Currency','CurrencyExchangeRate','ProductPrice']){
      models[name]=(await import(`../src/models/${name}.ts`)).default;await models[name].sync({withoutForeignKeyConstraints:true});
    }
    models.FinanceAccount=(await import('../src/finance/models/FinanceAccount.ts')).default;
    await models.FinanceAccount.sync({withoutForeignKeyConstraints:true});
    // Match the native currency migration's cascade/restrict rules, without
    // provisioning any unrelated business data in this disposable database.
    await sequelize.query(`ALTER TABLE currency_exchange_rates ADD CONSTRAINT fixture_rate_currency FOREIGN KEY(currency_code) REFERENCES currencies(code) ON DELETE CASCADE;
      ALTER TABLE product_prices ADD CONSTRAINT fixture_price_currency FOREIGN KEY(currency_code) REFERENCES currencies(code) ON DELETE RESTRICT;
      ALTER TABLE finance_accounts ADD CONSTRAINT fixture_account_currency FOREIGN KEY(currency) REFERENCES currencies(code) ON DELETE RESTRICT`);
    await up({context:sequelize.getQueryInterface()});await receiptUp({context:sequelize.getQueryInterface()});
    for(const [id,slug]of [[1,'admin'],[2,'food-tour-owner'],[3,'partner'],[4,'manager']]){
      await models.UserType.create({id,slug,name:slug,status:true});
      await models.User.create({id,username:'synthetic-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await models.UserTypeProductType.create({userTypeId:2,productTypeId:700});
    for(const slug of ['settings-product-prices','finance']){
      const page=await models.Page.create({slug,name:slug});
      for(const userTypeId of [1,2,3,4])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    }
    await models.Currency.create({code:'PLN',name:'Polish zloty',exchangeRateToPln:1,isActive:true,lastRateUpdatedAt:new Date()});
    const company=randomUUID(),resource=new URL('https://omni-lodge.com/api/mcp');
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',company]])await models.ConfigValue.create({key,value});
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic currency API',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-currency'],token_endpoint_auth_method:'none'});
    async function connect(userId){
      const verifier=randomBytes(32).toString('base64url');let redirect;
      await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read','app:write']},{setHeader(){},redirect(url){redirect=url;}});
      const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);
      return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;
    }
    const access=await connect(1),scoped=await connect(2),external=await connect(3),manager=await connect(4);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let pause=null,loseResponse=false;
    app.use(async(req,res,next)=>{
      if(req.get('user-agent')==='OmniLodge-MCP/1'&&req.method!=='GET'){
        if(loseResponse){const send=res.send.bind(res);res.send=body=>{if(res.statusCode>=200&&res.statusCode<300){loseResponse=false;res.status(500);return send('Synthetic lost acknowledgement after currency commit');}return send(body);};}
        if(pause&&req.method===pause.method&&req.path===pause.path){pause.enter();await pause.wait;}
      }
      next();
    });
    app.use('/api/currencies',(await import('../src/routes/currencyRoutes.ts')).default);
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const base='http://127.0.0.1:'+process.env.PORT,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600});
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const {readCapability,getCapability,parseCapabilityInput}=await import('../src/services/mcp/capabilities.ts');
    const count=async table=>Number((await sequelize.query(`SELECT count(*)::int AS n FROM ${table}`))[0][0].n);
    const approved=async(name,input,key)=>{const p=await prepareMcpOperation(access,name,input,key);await approveOwnMcpOperation(p.id,1,true,p.previewHash);return p;};
    const lost=async p=>{loseResponse=true;const uncertain=await executeMcpOperation(access,p.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));const recovered=await recoverMcpOperation(access,p.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));assert.equal(recovered.result.recovery.repeatedBusinessAction,false);await executeMcpOperation(access,p.id);return recovered;};
    const create=await approved('catalog.currencies.create',{code:'EUR',name:'Euro',exchangeRateToPln:4.2,isActive:true,reason:'Synthetic isolated currency creation'},'currency-create-eur');
    const created=await lost(create);assert.equal(created.result.status,201);assert.equal(created.result.data.code,'EUR');
    assert.equal(await count('currency_exchange_rates'),1);assert.equal(await count('mcp_business_receipts'),1);
    const update=await approved('catalog.currencies.update',{code:'EUR',changes:{exchangeRateToPln:4.200001},note:'Six-decimal rate change',reason:'Synthetic smallest stored rate change'},'currency-rate-eur');
    const updated=await lost(update);assert.equal(updated.result.status,200);assert.equal(Number(updated.result.data.exchangeRateToPln),4.200001);
    assert.equal(await count('currency_exchange_rates'),2,'A one-unit change at six decimal places must record history');
    const rateRow=await models.CurrencyExchangeRate.findOne({where:{currencyCode:'EUR'},order:[['id','DESC']]});assert.equal(rateRow.createdBy,1);assert.equal(rateRow.note,'Six-decimal rate change');
    const deactivate=await approved('catalog.currencies.update',{code:'EUR',changes:{isActive:false},reason:'Synthetic option availability change'},'currency-deactivate-eur');
    assert.equal((await executeMcpOperation(access,deactivate.id)).status,'succeeded');assert.equal(await count('currency_exchange_rates'),2);
    const optionsRead=await readCapability(manager,'catalog.currencies.options',{});assert.deepEqual(optionsRead.data.data.map(r=>r.code),['PLN']);
    const list=await readCapability(access,'catalog.currencies',{search:'eur',columns:['code','exchangeRateToPln'],pageSize:1});
    assert.equal(list.data.total,1);assert.deepEqual(Object.keys(list.data.rows[0]),['code','exchangeRateToPln']);
    const exported=await readCapability(access,'catalog.currencies.export',{filters:[{field:'isActive',operator:'equals',value:false}],columns:['code']});assert.equal(exported.data.rows,1);assert.match(exported.data.text,/EUR/);
    assert.equal((await readCapability(access,'catalog.currencies.details',{code:'EUR'})).data.name,'Euro');
    for(const token of [scoped,external,manager])await assert.rejects(readCapability(token,'catalog.currencies',{}));
    assert.throws(()=>parseCapabilityInput(getCapability('catalog.currencies.create'),{code:'EUR',name:'No actor forge',exchangeRateToPln:4,isActive:true,createdBy:7,reason:'Synthetic input refusal'}),/Invalid capability input/);
    const pln=await approved('catalog.currencies.update',{code:'PLN',changes:{exchangeRateToPln:9},reason:'Synthetic native PLN invariant'},'currency-pln-rate');
    assert.equal(pln.change.fields.exchangeRateToPln,1);assert.equal((await executeMcpOperation(access,pln.id)).status,'succeeded');assert.equal(Number((await models.Currency.findByPk('PLN')).exchangeRateToPln),1);
    await assert.rejects(prepareMcpOperation(access,'catalog.currencies.delete',{code:'PLN',reason:'Synthetic PLN deletion refusal'},'currency-pln-delete'),error=>error.status===409);
    // Native UI creation retains its object response, records native history,
    // and does not fabricate a delegated MCP receipt.
    const native=await fetch(base+'/api/currencies',{method:'POST',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({code:'USD',name:'Dollar',exchangeRateToPln:4,isActive:true})});
    assert.equal(native.status,201);assert.equal((await native.json()).code,'USD');assert.equal(await count('mcp_business_receipts'),4);
    await models.FinanceAccount.create({name:'Synthetic dollar account',type:'bank',currency:'USD'});
    await models.ProductPrice.create({productId:999,price:30,currencyCode:'USD',validFrom:'2026-01-01'});
    const blocked=await readCapability(access,'catalog.currencies.deletion_preview',{code:'USD'});assert.equal(blocked.data.financeAccounts,1);assert.equal(blocked.data.productPrices,1);assert.equal(blocked.data.canDelete,false);
    await assert.rejects(prepareMcpOperation(access,'catalog.currencies.delete',{code:'USD',reason:'Synthetic foreign-key refusal'},'currency-usd-delete'),error=>error.status===409);
    const nativeRefusal=await fetch(base+'/api/currencies/USD',{method:'DELETE',headers:{authorization:'Bearer '+session}});assert.equal(nativeRefusal.status,500);assert.ok(await models.Currency.findByPk('USD'));
    // Receipt failure must roll back both the native currency and rate history,
    // including cascading history deletion.
    const snapshot=async()=>JSON.stringify({currencies:await models.Currency.findAll({order:[['code','ASC']]}),rates:await models.CurrencyExchangeRate.findAll({order:[['id','ASC']]})});
    const before=await snapshot(),receiptCount=await count('mcp_business_receipts');
    await sequelize.query(`CREATE FUNCTION refuse_currency_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability LIKE 'catalog.currencies.%' THEN RAISE EXCEPTION 'synthetic currency receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_currency_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_currency_receipt()`);
    for(const [action,input]of [['create',{code:'GBP',name:'Pound',exchangeRateToPln:5,isActive:true}],['update',{code:'EUR',changes:{exchangeRateToPln:4.3}}],['delete',{code:'EUR'}]]){
      const p=await approved('catalog.currencies.'+action,{...input,reason:'Synthetic atomic rollback '+action},'currency-rollback-'+action);
      const result=await executeMcpOperation(access,p.id);assert.ok(['failed','unknown'].includes(result.status));assert.equal(await snapshot(),before);assert.equal(await count('mcp_business_receipts'),receiptCount);
      const recovery=await recoverMcpOperation(access,p.id);assert.notEqual(recovery.status,'succeeded');await executeMcpOperation(access,p.id);assert.equal(await snapshot(),before);
    }
    await sequelize.query('DROP TRIGGER refuse_currency_receipt ON mcp_business_receipts; DROP FUNCTION refuse_currency_receipt()');
    // A native edit between refreshed preview and API consumption must win.
    const stale=await approved('catalog.currencies.update',{code:'EUR',changes:{name:'MCP must not overwrite'},reason:'Synthetic concurrent currency editor'},'currency-stale-edit');
    let enter,release;const entry=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={method:'PUT',path:'/api/currencies/EUR',enter,wait};
    const executing=executeMcpOperation(access,stale.id);await entry;await models.Currency.update({name:'Other editor'},{where:{code:'EUR'}});pause=null;release();
    const rejected=await executing;assert.equal(rejected.status,'failed');assert.equal(rejected.result.status,409);assert.equal((await models.Currency.findByPk('EUR')).name,'Other editor');
    await models.CurrencyExchangeRate.bulkCreate(Array.from({length:205},()=>({currencyCode:'EUR',exchangeRateToPln:4.2,effectiveAt:new Date('2030-01-01T00:00:00Z'),source:'synthetic-fixture',createdBy:1})));
    const first=await readCapability(access,'catalog.currencies.history',{code:'EUR',limit:200});assert.equal(first.data.data.length,200);assert.equal(first.data.hasMore,true);assert.equal(first.data.nextOffset,200);
    const last=await readCapability(access,'catalog.currencies.history',{code:'EUR',limit:200,offset:200});assert.equal(last.data.data.length,7);assert.equal(last.data.hasMore,false);assert.equal(last.data.nextOffset,null);
    assert.equal(new Set([...first.data.data,...last.data.data].map(r=>r.id)).size,207);
    const removal=await approved('catalog.currencies.delete',{code:'EUR',reason:'Synthetic dependency revision refusal'},'currency-stale-dependency');
    let enterDelete,releaseDelete;const deleteEntry=new Promise(resolve=>{enterDelete=resolve;}),deleteWait=new Promise(resolve=>{releaseDelete=resolve;});pause={method:'DELETE',path:'/api/currencies/EUR',enter:enterDelete,wait:deleteWait};
    const removing=executeMcpOperation(access,removal.id);await deleteEntry;
    await models.CurrencyExchangeRate.create({currencyCode:'EUR',exchangeRateToPln:4.2,effectiveAt:new Date(),source:'synthetic-late-history'});pause=null;releaseDelete();
    const refused=await removing;assert.equal(refused.status,'failed');assert.equal(refused.result.status,409);assert.ok(await models.Currency.findByPk('EUR'));
    const final=await approved('catalog.currencies.delete',{code:'EUR',reason:'Remove isolated unused currency and its reviewed history'},'currency-final-delete');
    assert.equal(final.before.rateHistory,208);const deleted=await lost(final);assert.equal(deleted.result.status,204);assert.equal(deleted.result.data,null);
    assert.equal(await models.Currency.findByPk('EUR'),null);assert.equal(await models.CurrencyExchangeRate.count({where:{currencyCode:'EUR'}}),0);
    assert.equal(await count('mcp_business_receipts'),5);assert.equal(await count('finance_accounts'),1);assert.equal(await count('product_prices'),1);
    const fenced=await approved('catalog.currencies.update',{code:'USD',changes:{isActive:false},reason:'Synthetic currency commit fencing'},'currency-fenced-usd');
    const blocker=new pg.Client({...options,database}),probe=new pg.Client({...options,database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(access,fenced.id);
      let waiting=false;const deadline=Date.now()+10000;
      while(Date.now()<deadline){const r=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(r.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}
      assert.equal(waiting,true);await probe.query("SET lock_timeout='200ms'");
      await assert.rejects(probe.query("UPDATE currencies SET name='Must not race' WHERE code='USD'"),error=>error.code==='55P03');
      await assert.rejects(probe.query("INSERT INTO currency_exchange_rates(currency_code,exchange_rate_to_pln,effective_at,created_at,updated_at) VALUES('USD',4,NOW(),NOW(),NOW())"),error=>error.code==='55P03');
      const during=await recoverMcpOperation(access,fenced.id);assert.equal(during.recovery.state,'business-transaction-in-flight');
      await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');assert.equal(await count('mcp_business_receipts'),6);
    }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    // History failure also rolls back ordinary UI writes, not only MCP edits.
    const usdBefore=JSON.stringify(await models.Currency.findByPk('USD'));
    await sequelize.query(`CREATE FUNCTION refuse_currency_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic native history failure'; END $$; CREATE TRIGGER refuse_currency_history BEFORE INSERT ON currency_exchange_rates FOR EACH ROW EXECUTE FUNCTION refuse_currency_history()`);
    for(const [method,path,body]of [['POST','/api/currencies',{code:'GBP',name:'Pound',exchangeRateToPln:5,isActive:true}],['PUT','/api/currencies/USD',{name:'Dollar',exchangeRateToPln:4.5,isActive:false}]]){
      const r=await fetch(base+path,{method,headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify(body)});assert.equal(r.status,400);
    }
    assert.equal(await models.Currency.findByPk('GBP'),null);assert.equal(JSON.stringify(await models.Currency.findByPk('USD')),usdBefore);
    await sequelize.query('DROP TRIGGER refuse_currency_history ON currency_exchange_rates; DROP FUNCTION refuse_currency_history()');
    const revoked=await approved('catalog.currencies.update',{code:'USD',changes:{name:'Forbidden after permission change'},reason:'Synthetic permission revocation'},'currency-revoked-page');
    const settingsPage=await models.Page.findOne({where:{slug:'settings-product-prices'}});await models.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:settingsPage.id}});
    await assert.rejects(executeMcpOperation(access,revoked.id),/page permission/);assert.equal(JSON.stringify(await models.Currency.findByPk('USD')),usdBefore);assert.equal(await count('mcp_business_receipts'),6);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_currency_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
