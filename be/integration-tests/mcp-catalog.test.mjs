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

test('real account middleware and catalog routers enforce MCP permissions, business validation and atomic record revisions',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_catalog_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;process.env.APP_RUNTIME_MODE='dry-run';
    process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','RolePagePermission','RoleModulePermission','ConfigValue','Addon','ProductType','Venue','PaymentMethod']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      // Only this fresh synthetic database: current model columns provide the
      // real middleware's joins without provisioning unrelated business tables.
      await model.sync({withoutForeignKeyConstraints:true});
    }
    for(const name of ['FinanceVendor','FinanceClient']){models[name]=(await import(`../src/finance/models/${name}.ts`)).default;await models[name].sync({withoutForeignKeyConstraints:true});}
    await up({context:sequelize.getQueryInterface()});
    await receiptUp({context:sequelize.getQueryInterface()});
    for(const [id,slug]of [[1,'admin'],[2,'food-tour-owner'],[3,'partner']]){
      await models.UserType.create({id,slug,name:slug,status:true});
      await models.User.create({id,username:'synthetic-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await models.UserTypeProductType.create({userTypeId:2,productTypeId:700});
    const defs=[['addons','settings-addons','addon-management','Addon',{name:'Synthetic add-on',basePrice:25,taxRate:0.23,isActive:true}],
      ['venues','settings-venues','venue-directory','Venue',{name:'Synthetic venue',sortOrder:1,isActive:true}],
      ['payment_methods','settings-payment-methods','payment-method-management','PaymentMethod',{name:'Synthetic payment',description:'Keep this description'}],
      ['product_types','settings-product-types','product-taxonomy','ProductType',{name:'Synthetic product type',add:true}]];
    const actions={};for(const key of ['view','create','update','delete'])actions[key]=await models.Action.create({key,name:key});
    for(const [,slug,moduleSlug]of defs){
      const page=await models.Page.create({slug,name:slug}),module=await models.Module.create({pageId:page.id,slug:moduleSlug,name:moduleSlug});
      for(const userTypeId of [1,2,3]){
        await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
        for(const action of Object.values(actions))await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:action.id,allowed:true,status:true});
      }
    }
    const company=randomUUID(),resource=new URL('https://omni-lodge.com/api/mcp');
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',company]])await models.ConfigValue.create({key,value});
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic real API',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-catalog'],token_endpoint_auth_method:'none'});
    async function connect(userId){
      const verifier=randomBytes(32).toString('base64url');let redirect;
      await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read','app:write']},{setHeader(){},redirect(url){redirect=url;}});
      const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);
      return (await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;
    }
    const access=await connect(1),scopedAccess=await connect(2),externalAccess=await connect(3);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use((req,res,next)=>{const send=res.json.bind(res);res.json=data=>{if(res.statusCode>=400)console.error('Synthetic API refusal',req.method,req.path,res.statusCode,JSON.stringify(data));return send(data);};next();});
    let pause=null,loseResponse=null;
    app.use((req,res,next)=>{
      if(loseResponse&&req.method===loseResponse.method&&req.path===loseResponse.path&&req.get('user-agent')==='OmniLodge-MCP/1'){
        const send=res.send.bind(res);
        res.send=body=>{
          if(res.statusCode>=200&&res.statusCode<300){loseResponse=null;res.status(500);return send('Synthetic lost acknowledgement after business commit');}
          return send(body);
        };
      }
      next();
    });
    app.use(async(req,_res,next)=>{if(pause&&req.method===pause.method&&req.path===pause.path&&req.get('user-agent')==='OmniLodge-MCP/1'){pause.enter();await pause.wait;}next();});
    for(const [prefix,file]of [['addons','addonRoutes'],['venues','venueRoutes'],['paymentMethods','paymentMethodRoutes'],['productTypes','productTypeRoutes']])app.use('/api/'+prefix,(await import(`../src/routes/${file}.ts`)).default);
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const base='http://127.0.0.1:'+process.env.PORT,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:300});
    const initial=await fetch(base+'/api/addons?format=table',{headers:{authorization:'Bearer '+session}});
    assert.equal(initial.status,200,await initial.text());
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const {readCapability,getCapability,parseCapabilityInput}=await import('../src/services/mcp/capabilities.ts');
    const approved=async(name,input,key)=>{const p=await prepareMcpOperation(access,name,input,key);await approveOwnMcpOperation(p.id,1,true,p.previewHash);return p;};
    const receiptCount=async()=>Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_business_receipts'))[0][0].count);
    let expectedReceipts=0;
    const recoverLost=async(operation,method,path,status)=>{
      loseResponse={method,path};
      const uncertain=await executeMcpOperation(access,operation.id);
      assert.equal(uncertain.status,'unknown',operation.capability+' lost acknowledgement');
      assert.equal(await receiptCount(),++expectedReceipts);
      const recovered=await recoverMcpOperation(access,operation.id);
      assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));
      assert.equal(recovered.result.status,status);
      assert.equal(recovered.result.recovery.repeatedBusinessAction,false);
      assert.equal((await executeMcpOperation(access,operation.id)).status,'succeeded');
      assert.equal(await receiptCount(),expectedReceipts,'Recovery and replay must not repeat the mutation');
      return recovered;
    };
    const ids={};
    for(const [key,,,modelName,data]of defs){
      const prefix='catalog.'+key;
      const created=await approved(prefix+'.create',{data,reason:'Synthetic isolated catalog creation'},'catalog-create-'+key);
      const path=key==='payment_methods'?'/api/paymentMethods':key==='product_types'?'/api/productTypes':'/api/'+key;
      assert.equal(getCapability(prefix+'.create').recovery,'transactional-database-receipt-v1');
      const creation=await recoverLost(created,'POST',path,201);
      assert.equal(creation.result.data[0].name,data.name);
      await executeMcpOperation(access,created.id);assert.equal(await models[modelName].count({where:{name:data.name}}),1);
      const record=await models[modelName].findOne({where:{name:data.name}});ids[key]=record.id;
      const details=await readCapability(access,prefix+'.details',{id:record.id});assert.equal(details.status,200);
      const list=await readCapability(access,prefix,{search:data.name,columns:['id','name'],pageSize:1});
      assert.equal(list.data.total,1);assert.equal(list.data.rows.length,1);assert.deepEqual(Object.keys(list.data.rows[0]),['id','name']);
      const exported=await readCapability(access,prefix+'.export',{search:data.name,columns:['name']});
      assert.equal(exported.data.rows,1);assert.equal(exported.data.mimeType,'text/csv; charset=utf-8');assert.ok(exported.data.text.includes(data.name));
      const changes=key==='addons'?{basePrice:35,isActive:false}:{name:data.name+' updated'};
      const update=await approved(prefix+'.update',{id:record.id,changes,reason:'Synthetic exact catalog update'},'catalog-update-'+key);
      const updated=await recoverLost(update,'PUT',path+'/'+record.id,200);
      assert.equal(updated.result.data[0].id,record.id);
      await record.reload();assert.equal(key==='addons'?Number(record.basePrice):record.name,key==='addons'?35:data.name+' updated');
      if(key==='payment_methods')assert.equal(record.description,'Keep this description');
    }
    assert.throws(()=>parseCapabilityInput(getCapability('catalog.addons.create'),{data:{name:'Forbidden',password:'not accepted'},reason:'Synthetic rejected input'}),/Invalid capability input/);
    await assert.rejects(prepareMcpOperation(scopedAccess,'catalog.venues.create',{data:{name:'Scoped forbidden venue'},reason:'Synthetic scope refusal'},'catalog-scoped-refused'),/did not authorize/);
    await assert.rejects(prepareMcpOperation(externalAccess,'catalog.venues.create',{data:{name:'External forbidden venue'},reason:'Synthetic external refusal'},'catalog-external-refused'),/did not authorize/);
    assert.equal(await models.Venue.count(),1);
    const invalidVendor=await approved('catalog.venues.create',{data:{name:'Missing vendor must not create',financeVendorId:999999},reason:'Verify existing foreign-reference validation'},'catalog-invalid-vendor');
    const invalidResult=await executeMcpOperation(access,invalidVendor.id);
    assert.equal(invalidResult.status,'failed');assert.equal(await models.Venue.count(),1);
    assert.equal(await receiptCount(),expectedReceipts,'Native reference refusal must not record a success receipt');
    await models.Page.update({status:false},{where:{slug:'settings-venues'}});
    await assert.rejects(readCapability(access,'catalog.venues',{}),/page permission/);
    await models.Page.update({status:true},{where:{slug:'settings-venues'}});
    // A real UI edit wins after preview refresh but before the MCP mutation's
    // API handler. The row digest must be checked under lock inside the API.
    const conflict=await approved('catalog.venues.update',{id:ids.venues,changes:{name:'MCP must not overwrite'},reason:'Synthetic concurrent editor check'},'catalog-stale-venue');
    let entered,release;const entry=new Promise(resolve=>{entered=resolve;}),wait=new Promise(resolve=>{release=resolve;});
    pause={method:'PUT',path:'/api/venues/'+ids.venues,enter:entered,wait};
    const executing=executeMcpOperation(access,conflict.id);await entry;
    const other=await fetch(base+'/api/venues/'+ids.venues,{method:'PUT',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({name:'Other editor value'})});
    assert.equal(other.status,200);pause=null;release();
    const rejected=await executing;assert.equal(rejected.status,'failed');assert.equal(rejected.result.status,409);
    assert.equal((await models.Venue.findByPk(ids.venues)).name,'Other editor value');
    assert.equal(await receiptCount(),expectedReceipts);
    // A changed source also prevents a previously approved deletion.
    const deletion=await approved('catalog.payment_methods.delete',{id:ids.payment_methods,reason:'Synthetic stale deletion check'},'catalog-stale-delete');
    await models.PaymentMethod.update({description:'Changed after approval'},{where:{id:ids.payment_methods}});
    await assert.rejects(executeMcpOperation(access,deletion.id),/underlying information changed/);assert.ok(await models.PaymentMethod.findByPk(ids.payment_methods));
    // Hold receipt persistence and prove the operation and catalog row stay
    // locked until the same transaction can commit both records.
    const fenced=await approved('catalog.venues.update',{id:ids.venues,changes:{sortOrder:3},reason:'Synthetic source and receipt lock verification'},'catalog-fenced-venue');
    const blocker=new pg.Client({...options,database}),probe=new pg.Client({...options,database});
    await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');
      inFlight=executeMcpOperation(access,fenced.id);
      const deadline=Date.now()+10000;let waiting=false;
      while(Date.now()<deadline){
        const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");
        if(result.rows[0].waiting){waiting=true;break;}
        await new Promise(resolve=>setTimeout(resolve,25));
      }
      assert.equal(waiting,true,'The API should reach its receipt while retaining the source lock');
      await probe.query("SET lock_timeout='200ms'");
      await assert.rejects(probe.query('UPDATE venues SET name=$1 WHERE id=$2',['Must not race the receipt',ids.venues]),error=>error.code==='55P03');
      const during=await recoverMcpOperation(access,fenced.id);
      assert.equal(during.recovery.state,'business-transaction-in-flight');
      assert.equal(await receiptCount(),expectedReceipts);
      await blocker.query('COMMIT');
      const completed=await inFlight;assert.equal(completed.status,'succeeded',JSON.stringify(completed));
      assert.equal(await receiptCount(),++expectedReceipts);
      assert.equal((await models.Venue.findByPk(ids.venues)).sortOrder,3);
    }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    // A receipt failure must roll back each family of create/update/delete.
    // The test only owns this fresh synthetic database and never retries an
    // uncertain business action without verified evidence.
    await sequelize.query(`CREATE FUNCTION refuse_catalog_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability LIKE 'catalog.%' THEN RAISE EXCEPTION 'synthetic catalog receipt persistence failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_catalog_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_catalog_receipt()`);
    for(const [key,,,modelName,data]of defs){
      const Model=models[modelName];
      const before=JSON.stringify((await Model.findAll({order:[['id','ASC']]})).map(row=>row.toJSON()));
      for(const action of ['create','update','delete']){
        const input=action==='create'?{data:{...data,name:data.name+' rollback'}}:action==='update'?{id:ids[key],changes:{name:'Must roll back '+key}}:{id:ids[key]};
        const p=await approved('catalog.'+key+'.'+action,{...input,reason:'Synthetic receipt rollback '+key+' '+action},'catalog-rollback-'+key+'-'+action);
        const failed=await executeMcpOperation(access,p.id);assert.equal(failed.status,'unknown',JSON.stringify(failed));
        assert.equal(await receiptCount(),expectedReceipts);
        const snapshot=()=>Model.findAll({order:[['id','ASC']]}).then(rows=>JSON.stringify(rows.map(row=>row.toJSON())));
        assert.equal(await snapshot(),before,'The catalog row and its receipt must roll back together');
        const unresolved=await recoverMcpOperation(access,p.id);assert.equal(unresolved.status,'unknown');assert.equal(unresolved.recovery.state,'no-verified-receipt');
        await executeMcpOperation(access,p.id);assert.equal(await snapshot(),before);
      }
    }
    await sequelize.query('DROP TRIGGER refuse_catalog_receipt ON mcp_business_receipts; DROP FUNCTION refuse_catalog_receipt()');
    for(const [key,,,modelName]of defs){
      const remove=await approved('catalog.'+key+'.delete',{id:ids[key],reason:'Remove isolated synthetic catalog record'},'catalog-delete-'+key);
      const path=key==='payment_methods'?'/api/paymentMethods':key==='product_types'?'/api/productTypes':'/api/'+key;
      const removed=await recoverLost(remove,'DELETE',path+'/'+ids[key],204);assert.equal(removed.result.data,null);
      assert.equal(await models[modelName].findByPk(ids[key]),null);
    }
    assert.equal(await receiptCount(),13);
    const [audit]=await sequelize.query("SELECT count(*)::int AS count FROM mcp_audit_events WHERE event='operation.recovered'");assert.equal(audit[0].count,12);
    // A normal UI insertion returns its existing array response and does not
    // fabricate a delegated MCP receipt.
    const native=await fetch(base+'/api/venues',{method:'POST',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({name:'Synthetic native UI venue'})});
    assert.equal(native.status,201);const nativeRows=await native.json();assert.equal(nativeRows[0].name,'Synthetic native UI venue');
    assert.equal(await receiptCount(),13);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_catalog_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
