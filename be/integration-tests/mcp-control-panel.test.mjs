import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up as mcpUp} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';

test('Control Panel MCP preserves native validation, credential masking, reviewed sources and atomic configuration recovery',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_config_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    process.env.WHATSAPP_META_APP_SECRET='synthetic-environment-credential-not-for-mcp';
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ConfigKey','ConfigValue','ConfigHistory','ConfigSeedRun']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    for(const [id,slug]of [[1,'admin'],[2,'manager'],[3,'partner'],[4,'administrator']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-config-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-config-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({slug:'settings-control-panel',name:'Control Panel',status:true});
    for(const userTypeId of [1,2,3,4])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    await models.UserTypeProductType.create({userTypeId:4,productTypeId:700});
    const qi=sequelize.getQueryInterface();await mcpUp({context:qi});await receiptsUp({context:qi});
    const {CONFIG_DEFINITION_MAP}=await import('../src/config/appConfigRegistry.ts');
    const keys=['MCP_INTEGRATION_ENABLED','MCP_WRITES_ENABLED','MCP_COMPANY_ID','COUNTER_DEFAULT_TIMEZONE','WHATSAPP_RETENTION_DAYS','WHATSAPP_META_APP_SECRET','GOOGLE_ADS_LOGIN_CUSTOMER_ID','GOOGLE_ADS_CUSTOMER_ID'];
    for(const key of keys){const d=CONFIG_DEFINITION_MAP.get(key);assert.ok(d);await models.ConfigKey.create({key,label:d.label,description:d.description??null,category:d.category,valueType:d.valueType,defaultValue:d.defaultValue===null?null:String(d.defaultValue),validationRules:d.validation??null,isSecret:d.isSecret??false,isEditable:d.isEditable??true,isRevealable:d.isRevealable??true,isSystemManaged:d.isSystemManaged??false,impact:d.impact??'low'});}
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()],['WHATSAPP_RETENTION_DAYS','3'],['GOOGLE_ADS_LOGIN_CUSTOMER_ID','1234567890']])await models.ConfigValue.create({key,value});
    const configService=await import('../src/services/configService.ts');
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic Control Panel tools',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-config'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId,scopes=['app:read','app:write']){
      const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes},{setHeader(){},redirect(url){redirect=url;}});
      const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;
    }
    const tokens=[];for(let userId=1;userId<=4;userId++)tokens.push(await connect(userId));const readOnly=await connect(1,['app:read']);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json({limit:'1mb'}));app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let loseResponse=false,race;
    app.use(async(req,res,next)=>{try{
      if(req.method==='POST'&&req.get('user-agent')==='OmniLodge-MCP/1'&&!req.path.endsWith('/change-preview')){
        if(race){const change=race;race=undefined;await change(req);}
        if(loseResponse){const send=res.json.bind(res);res.json=data=>{if(res.statusCode!==200)return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after config commit'});};}
      }next();
    }catch(error){next(error);}});
    app.use('/api/config',(await import('../src/routes/configRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability,getCapability}=await import('../src/services/mcp/capabilities.ts');
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const prepare=(input,key=randomUUID())=>prepareMcpOperation(tokens[0],'settings.update_config',input,key);
    async function approve(operation){await approveOwnMcpOperation(operation.id,1,true,operation.previewHash);return operation;}
    const count=async table=>Number((await sequelize.query(`SELECT count(*)::int AS count FROM ${table}`))[0][0].count);
    const change=(key,value)=>({key,value,reason:'Synthetic isolated verification'});
    const current=await readCapability(readOnly,'settings.config_search',{q:'timezone',limit:1});assert.equal(current.data.count,1);assert.equal(current.data.configs[0].key,'COUNTER_DEFAULT_TIMEZONE');assert.equal(current.data.hasMore,false);
    const paged=await readCapability(readOnly,'settings.config_search',{limit:2,offset:2});assert.equal(paged.data.count,8);assert.equal(paged.data.configs.length,2);assert.equal(paged.data.hasMore,true);
    const secret=await readCapability(readOnly,'settings.config_details',{key:'WHATSAPP_META_APP_SECRET'});assert.equal(secret.data.config.isSecret,true);assert.ok(!JSON.stringify(secret).includes(process.env.WHATSAPP_META_APP_SECRET));
    const encrypted=(await import('../src/services/configEncryptionService.ts')).encryptSecret('synthetic-stored-provider-credential');
    await models.ConfigValue.create({key:'WHATSAPP_META_APP_SECRET',value:null,encryptedValue:encrypted.encryptedValue,encryptionIv:encrypted.iv,encryptionTag:encrypted.tag});
    await models.ConfigKey.update({isSecret:false,defaultValue:'synthetic-stale-definition-credential'},{where:{key:'WHATSAPP_META_APP_SECRET'}});
    for(const [capability,input]of [['settings.config_details',{key:'WHATSAPP_META_APP_SECRET'}],['settings.config_search',{q:'WHATSAPP_META_APP_SECRET'}]]){
      const protectedMetadata=await readCapability(readOnly,capability,input);assert.ok(!JSON.stringify(protectedMetadata).includes('synthetic-stored-provider-credential'));assert.ok(!JSON.stringify(protectedMetadata).includes('synthetic-stale-definition-credential'));
    }
    await models.ConfigHistory.create({key:'WHATSAPP_META_APP_SECRET',actorId:1,isSecret:false,oldValue:'synthetic-old-credential',newValue:'synthetic-new-credential',reason:'Synthetic legacy record'});
    const secretHistory=await readCapability(readOnly,'settings.config_history',{key:'WHATSAPP_META_APP_SECRET'});assert.ok(!JSON.stringify(secretHistory).includes('synthetic-old-credential'));assert.ok(!JSON.stringify(secretHistory).includes('synthetic-new-credential'));
    const seedCatalog=await readCapability(readOnly,'settings.seed_catalog',{});assert.ok(seedCatalog.data.seeds.length>0);const seedPreview=await readCapability(readOnly,'settings.seed_preview',{seedKey:'roles'});assert.equal(typeof seedPreview.data.preview.supported,'boolean');assert.equal(await count('config_seed_runs'),0);
    for(const token of tokens.slice(1))await assert.rejects(readCapability(token,'settings.config_search',{}),error=>error.status===403);
    await assert.rejects(prepareMcpOperation(readOnly,'settings.update_config',change('COUNTER_DEFAULT_TIMEZONE','Europe/Paris'),randomUUID()),/allow|scope/);
    await assert.rejects(readCapability(readOnly,'settings.preview_config_change',{key:'WHATSAPP_META_APP_SECRET',value:'synthetic-do-not-use'}),error=>error.status===403);
    await assert.rejects(readCapability(readOnly,'settings.preview_config_change',{key:'COUNTER_DEFAULT_TIMEZONE',value:'Not/A-Timezone'}),error=>error.status===400);
    const rawGuard=await fetch(`http://127.0.0.1:${process.env.PORT}/api/config/COUNTER_DEFAULT_TIMEZONE`,{method:'POST',headers:{authorization:'Bearer '+jwt.sign({id:1},process.env.JWT_SECRET),'content-type':'application/json'},body:JSON.stringify({value:'Europe/Paris',reason:'Cannot forge an MCP binding',reviewedSourceHash:'a'.repeat(64)})});assert.equal(rawGuard.status,403);assert.equal(await models.ConfigValue.findByPk('COUNTER_DEFAULT_TIMEZONE'),null);
    const reviewed=await readCapability(readOnly,'settings.preview_config_change',{key:'COUNTER_DEFAULT_TIMEZONE',value:'Europe/Paris'});assert.equal(reviewed.data.before.stored,false);assert.equal(reviewed.data.before.effectiveValue,'Europe/Warsaw');assert.equal(await models.ConfigValue.findByPk('COUNTER_DEFAULT_TIMEZONE'),null);
    const first=await prepare(change('COUNTER_DEFAULT_TIMEZONE','Europe/Paris'));await assert.rejects(executeMcpOperation(tokens[0],first.id),/approv/i);await approve(first);
    const changed=await executeMcpOperation(tokens[0],first.id);assert.equal(changed.status,'succeeded',JSON.stringify(changed));assert.equal(configService.getConfigValue('COUNTER_DEFAULT_TIMEZONE'),'Europe/Paris');assert.equal(await count('mcp_business_receipts'),1);
    const historyAfterFirst=await count('config_history');await executeMcpOperation(tokens[0],first.id);assert.equal(await count('config_history'),historyAfterFirst);
    const lost=await approve(await prepare(change('WHATSAPP_RETENTION_DAYS',4)));loseResponse=true;assert.equal((await executeMcpOperation(tokens[0],lost.id)).status,'unknown');loseResponse=false;
    assert.equal((await recoverMcpOperation(tokens[0],lost.id)).status,'succeeded');const historyAfterLost=await count('config_history');await executeMcpOperation(tokens[0],lost.id);assert.equal(await count('config_history'),historyAfterLost);assert.equal(await count('mcp_business_receipts'),2);
    const stale=await approve(await prepare(change('WHATSAPP_RETENTION_DAYS',5)));await models.ConfigValue.update({value:'6'},{where:{key:'WHATSAPP_RETENTION_DAYS'}});await assert.rejects(executeMcpOperation(tokens[0],stale.id),/changed/);assert.equal((await models.ConfigValue.findByPk('WHATSAPP_RETENTION_DAYS')).value,'6');
    const raced=await approve(await prepare(change('WHATSAPP_RETENTION_DAYS',5)));race=()=>models.ConfigValue.update({value:'2'},{where:{key:'WHATSAPP_RETENTION_DAYS'}});const refused=await executeMcpOperation(tokens[0],raced.id);assert.equal(refused.status,'failed');assert.equal(refused.result.status,409);assert.equal((await models.ConfigValue.findByPk('WHATSAPP_RETENTION_DAYS')).value,'2');assert.equal(await count('mcp_business_receipts'),2);
    const revoked=await approve(await prepare(change('WHATSAPP_RETENTION_DAYS',5)));await models.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});await assert.rejects(executeMcpOperation(tokens[0],revoked.id),/page/);await models.RolePagePermission.update({canView:true},{where:{userTypeId:1,pageId:page.id}});
    await assert.rejects(prepare(change('WHATSAPP_RETENTION_DAYS',null)),error=>error.status===400,'A required native setting cannot be cleared.');
    const unset=await approve(await prepare(change('GOOGLE_ADS_LOGIN_CUSTOMER_ID',null)));assert.equal(unset.change.storesExplicitUnset,true);assert.equal((await executeMcpOperation(tokens[0],unset.id)).status,'succeeded');assert.equal((await models.ConfigValue.findByPk('GOOGLE_ADS_LOGIN_CUSTOMER_ID')).value,null);assert.equal(configService.getConfigValue('GOOGLE_ADS_LOGIN_CUSTOMER_ID'),null);assert.equal(await count('mcp_business_receipts'),3);
    // Holding the receipt must hold setting contents and metadata until commit.
    const cacheBeforeLock=configService.getConfigValue('WHATSAPP_RETENTION_DAYS');
    // The revoked approved value-5 action remains pending, so use a distinct
    // intended value rather than bypassing the duplicate-intent protection.
    const locked=await approve(await prepare(change('WHATSAPP_RETENTION_DAYS',6))),blocker=new pg.Client({...localPgOptions(),database}),probe=new pg.Client({...localPgOptions(),database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[0],locked.id);
      const deadline=Date.now()+5000;let waiting=false;while(Date.now()<deadline){const r=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(r.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(waiting,true);
      await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query("UPDATE config_values SET value='6' WHERE key='WHATSAPP_RETENTION_DAYS'"),error=>error.code==='55P03');await assert.rejects(probe.query("UPDATE config_keys SET is_editable=false WHERE key='WHATSAPP_RETENTION_DAYS'"),error=>error.code==='55P03');
      assert.equal(configService.getConfigValue('WHATSAPP_RETENTION_DAYS'),cacheBeforeLock,'Uncommitted edits must not enter the process cache.');await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');assert.equal(configService.getConfigValue('WHATSAPP_RETENTION_DAYS'),6);
    }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    // Both first-write reviews observe no override. Only one can commit; the
    // other must not overwrite it or manufacture a second version-zero save.
    const firstWriters=[];for(const value of ['1111111111','2222222222'])firstWriters.push(await approve(await prepare(change('GOOGLE_ADS_CUSTOMER_ID',value))));
    const firstWrites=await Promise.allSettled(firstWriters.map(operation=>executeMcpOperation(tokens[0],operation.id)));
    assert.equal(firstWrites.filter(result=>result.status==='fulfilled'&&result.value.status==='succeeded').length,1);
    assert.ok(['1111111111','2222222222'].includes((await models.ConfigValue.findByPk('GOOGLE_ADS_CUSTOMER_ID')).value));assert.equal(await models.ConfigHistory.count({where:{key:'GOOGLE_ADS_CUSTOMER_ID'}}),1);assert.equal(await count('mcp_business_receipts'),5);
    await models.ConfigKey.update({isEditable:false},{where:{key:'GOOGLE_ADS_CUSTOMER_ID'}});await assert.rejects(prepare(change('GOOGLE_ADS_CUSTOMER_ID','3333333333')),error=>error.status===403);
    // A failed receipt rolls back the setting/history, and cannot poison cache.
    await sequelize.query(`CREATE FUNCTION refuse_config_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability='settings.update_config' THEN RAISE EXCEPTION 'synthetic config receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_config_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_config_receipt()`);
    const rollback=await approve(await prepare(change('WHATSAPP_RETENTION_DAYS',7))),beforeHistory=await count('config_history');assert.equal((await executeMcpOperation(tokens[0],rollback.id)).status,'unknown');assert.equal((await recoverMcpOperation(tokens[0],rollback.id)).status,'unknown');assert.equal((await models.ConfigValue.findByPk('WHATSAPP_RETENTION_DAYS')).value,'6');assert.equal(configService.getConfigValue('WHATSAPP_RETENTION_DAYS'),6);assert.equal(await count('config_history'),beforeHistory);assert.equal(await count('mcp_business_receipts'),5);
    await assert.rejects(prepare(change('WHATSAPP_RETENTION_DAYS',7)),/identical action is already pending, uncertain/);
    assert.equal(getCapability('settings.preview_config_change').risk,'read');assert.equal(await count('config_seed_runs'),0);
    await sequelize.query('DROP TRIGGER refuse_config_receipt ON mcp_business_receipts; DROP FUNCTION refuse_config_receipt()');
    // Saving the existing emergency write switch must commit its receipt before
    // suspending future writes, and must never let MCP turn itself back on.
    const suspendWrites=await approve(await prepare(change('MCP_WRITES_ENABLED',false)));
    assert.equal((await executeMcpOperation(tokens[0],suspendWrites.id)).status,'succeeded');assert.equal(await count('mcp_business_receipts'),6);
    await assert.rejects(prepare(change('MCP_WRITES_ENABLED',true)),error=>error.status===403&&error.message==='MCP writes are suspended.');
    assert.equal((await readCapability(readOnly,'settings.config_details',{key:'MCP_WRITES_ENABLED'})).data.config.value,'false');
    const suspended=await fetch(`http://127.0.0.1:${process.env.PORT}/api/config/MCP_INTEGRATION_ENABLED`,{method:'POST',headers:{authorization:'Bearer '+jwt.sign({id:1},process.env.JWT_SECRET),'content-type':'application/json'},body:JSON.stringify({value:false,reason:'Synthetic native emergency suspension'})});assert.equal(suspended.status,200);
    await assert.rejects(readCapability(readOnly,'settings.config_search',{}),error=>error.name==='InvalidTokenError'&&error.message==='The application connection is inactive or its permissions changed.');
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
