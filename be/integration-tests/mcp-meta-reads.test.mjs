import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('native Meta reads preserve current management, asset, credential and retained-history boundaries without provider operations',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_meta_reads_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch,providerFetches=0;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};async function sync(name,model){model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});models[name]=model;}
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ConfigValue','AuditLog'])await sync(name,(await import(`../src/models/${name}.ts`)).default);
    const metaModels=await import('../src/models/MetaApi.ts');for(const model of metaModels.metaApiModels)await sync(model.name,model);
    await up({context:sequelize.getQueryInterface()});
    for(const[id,slug]of [[1,'admin'],[2,'owner'],[3,'manager'],[4,'partner']]){
      await models.UserType.create({id,slug,name:'Synthetic '+id,status:true});await models.User.create({id,username:'synthetic-meta-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-meta-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({name:'Social Media',slug:'social-media'}),module=await models.Module.create({name:'Meta API control',slug:'meta-api-control',pageId:page.id}),view=await models.Action.create({name:'View',key:'view'});
    await models.ModuleAction.create({moduleId:module.id,actionId:view.id,enabled:true});
    for(const userTypeId of [1,2,3,4]){await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:view.id,allowed:true,status:true});}
    const root='11111',secret='SYNTHETIC-META-PRIVATE-VALUE-0123456789',appSecret='0123456789abcdef0123456789abcdef';
    for(const[key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()],['META_API_APP_ID','33333'],['META_API_PAGE_ID',root],['META_API_ALLOWED_ASSETS',JSON.stringify([root])]])await models.ConfigValue.create({key,value});
    const {encryptSecret}=await import('../src/services/configEncryptionService.ts');
    for(const[key,value]of [['META_API_PAGE_ACCESS_TOKEN',secret],['META_API_APP_SECRET',appSecret]]){const encrypted=encryptSecret(value);await models.ConfigValue.create({key,value:null,encryptedValue:encrypted.encryptedValue,encryptionIv:encrypted.iv,encryptionTag:encrypted.tag});}
    const future=new Date(Date.now()+86400000),past=new Date(Date.now()-86400000);
    await models.MetaApiState.create({id:'credential:page',data:{valid:true,fingerprint:createHash('sha256').update(secret).digest('hex'),scopes:['pages_read_engagement'],permissionsVerified:true,expiresAt:future.toISOString(),checkedAt:new Date().toISOString()}});
    await models.MetaApiState.create({id:'webhook:receipt',data:{receivedAt:new Date().toISOString()}});
    const operationIds=[];
    const rows=[['pages','completed',root+'/feed'],['live-video','completed',root+'/live_videos'],['threads','prepared','me/threads'],['ads','uncertain','act_44444/campaigns'],['pages','completed',root+'/feed_backup']];
    for(let i=0;i<rows.length;i++){
      const[feature,status,path]=rows[i],id=randomUUID();operationIds.push(id);
      await models.MetaApiOperation.create({id,actorId:1,feature,credential:'page',method:'POST',path,assetId:root,digest:createHash('sha256').update(id).digest('hex'),status,expiresAt:status==='prepared'?past:future,
        requestCipher:encryptSecret(JSON.stringify({request:{feature,credential:'page',method:'POST',path,assetId:root,query:{},body:{message:'Untrusted saved content '+secret,access_token:secret},reason:'Synthetic',presetId:null}})),
        responseCipher:encryptSecret(JSON.stringify({data:{id:'safe-result',text:'Untrusted provider content '+secret,stream_url:'rtmp://synthetic.invalid/PRIVATE-STREAM',secure_stream_url:'rtmps://synthetic.invalid/PRIVATE-STREAM',stream_key:'PRIVATE-STREAM',access_token:secret}})),
        createdAt:new Date(Date.now()-600000+i*1000),updatedAt:new Date(Date.now()-600000+i*1000)});
    }
    const {metaResourceHost}=await import('../src/config/metaApiPermissions.ts'),host=metaResourceHost({feature:'pages',credential:'page'});
    for(const[assetId,resourceId,seenAt]of [[root,'retained-child',new Date()],[root,'expired-child',new Date(Date.now()-31*86400000)],['99999','foreign-child',new Date()]])await models.MetaApiResource.create({host,assetId,resourceId,seenAt});
    const eventIds=[];for(let i=0;i<27;i++){
      const id=createHash('sha256').update('synthetic-meta-event-'+i).digest('hex');eventIds.push(id);
      await models.MetaApiWebhookEvent.create({id,assetId:root,objectType:'page',payloadCipher:encryptSecret(JSON.stringify({message:'Untrusted incoming text '+secret,access_token:secret,nested:{password:'PRIVATE-PASSWORD'}})),status:'received',createdAt:new Date(Date.now()-600000+i*1000)});
    }
    const tracked=['MetaApiOperation','MetaApiResource','MetaApiState','MetaApiOAuthState','MetaApiWebhookEvent','AuditLog'];
    const snapshot=async()=>JSON.stringify(await Promise.all(tracked.map(name=>models[name].findAll({order:name==='MetaApiResource'?[['resourceId','ASC']]:[['id','ASC']],raw:true}))));const before=await snapshot();
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic Meta history reader',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-meta'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens={};for(const id of [1,2,3,4])tokens[id]=await connect(id);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/meta-api',(await import('../src/routes/metaApiRoutes.ts')).metaApiRoutes);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    originalFetch=globalThis.fetch;globalThis.fetch=async(input,...args)=>{const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);if(!['127.0.0.1','localhost','[::1]'].includes(url.hostname)){providerFetches++;throw new Error('Synthetic provider fetch is forbidden for retained reads');}return originalFetch(input,...args);};
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const read=async(name,input={},token=tokens[1])=>{const result=await readCapability(token,name,input);assert.equal(result.status,200);const text=JSON.stringify(result);assert.ok(!text.includes(secret));assert.ok(!text.includes(appSecret));assert.ok(!text.includes('PRIVATE-STREAM'));assert.ok(!text.includes('PRIVATE-PASSWORD'));assert.ok(!text.includes('requestCipher'));assert.ok(!text.includes('responseCipher'));assert.ok(!text.includes('payloadCipher'));return result.data;};
    const status=await read('meta.status');assert.equal(status.pageId,root);assert.equal(status.credentials.page.configured,true);assert.equal(status.credentials.page.health.valid,true);assert.equal(status.features.length,14);assert.equal(status.writesEnabled,false);
    await read('meta.status',{},tokens[2]);
    const operations=await read('meta.operations',{page:1,limit:2,direction:'desc'});assert.equal(operations.total,5);assert.equal(operations.items.length,2);assert.equal(operations.items[0].id,operationIds[4]);
    const next=await read('meta.operations',{page:2,limit:2,direction:'asc'});assert.equal(next.items[0].id,operationIds[2]);assert.equal(next.items[1].id,operationIds[3]);
    assert.equal((await read('meta.operations',{page:1,limit:25,direction:'desc',feature:'ads',status:'uncertain'})).total,1);
    assert.equal((await read('meta.operations',{page:1,limit:25,direction:'desc',search:'feed_'})).total,1);
    const saved=await read('meta.operation',{operationId:operationIds[1]});assert.equal(saved.status,'completed');assert.equal(saved.result.data.id,'safe-result');
    assert.equal((await read('meta.operation',{operationId:operationIds[2]})).status,'prepared','A history read must not expire or execute an old prepared operation');
    const resources=await read('meta.resources',{feature:'pages',assetId:root,credential:'page'});assert.deepEqual(resources.items.map(row=>row.id),['retained-child']);
    await assert.rejects(readCapability(tokens[1],'meta.resources',{feature:'pages',assetId:'99999',credential:'page'}),error=>error.status===403);
    const firstEvents=await read('meta.webhooks',{page:1,limit:25});assert.equal(firstEvents.total,27);assert.equal(firstEvents.items.length,25);assert.equal(firstEvents.items[0].id,eventIds[26]);
    const lastEvents=await read('meta.webhooks',{page:2,limit:25});assert.equal(lastEvents.items.length,2);assert.equal(lastEvents.items[0].id,eventIds[1]);
    const event=await read('meta.webhook',{eventId:eventIds[0]});assert.equal(event.assetId,root);assert.ok(event.payload.message.includes('Untrusted incoming text'));
    for(const environment of ['staging','production']){const plan=await read('meta.gallery_cache_plan',{environment});assert.equal(plan.files.length,16);assert.ok(plan.files.every(value=>(typeof value==='string'?value:value.url).startsWith('https://')));assert.ok(plan.files.every(value=>(typeof value==='string'?value:value.url).includes(environment==='staging'?'/staging/gallery':'/gallery')));}
    const cases=[['meta.status',{}],['meta.resources',{feature:'pages',assetId:root}],['meta.operations',{page:1,limit:25,direction:'desc'}],['meta.operation',{operationId:operationIds[0]}],['meta.webhooks',{page:1,limit:25}],['meta.webhook',{eventId:eventIds[0]}],['meta.gallery_cache_plan',{environment:'production'}]];
    for(const userId of [3,4])for(const[name,input]of cases)await assert.rejects(readCapability(tokens[userId],name,input),error=>error.status===403);
    await models.UserTypeProductType.create({userTypeId:1,productTypeId:700});
    for(const[name,input]of cases)await assert.rejects(readCapability(tokens[1],name,input),error=>error.status===403);
    await models.UserTypeProductType.destroy({where:{userTypeId:1}});
    await models.User.update({userTypeId:3},{where:{id:1}});
    for(const[name,input]of cases)await assert.rejects(readCapability(tokens[1],name,input),error=>error.status===403);
    await models.User.update({userTypeId:1},{where:{id:1}});
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:module.id,actionId:view.id}});await assert.rejects(readCapability(tokens[1],'meta.operation',{operationId:operationIds[0]}),error=>error.status===403);await models.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:module.id,actionId:view.id}});
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});await assert.rejects(readCapability(tokens[1],'meta.status',{}),error=>error.status===403);await models.RolePagePermission.update({canView:true},{where:{userTypeId:1,pageId:page.id}});
    await assert.rejects(readCapability(tokens[1],'meta.operation',{operationId:randomUUID()}),error=>error.status===404);await assert.rejects(readCapability(tokens[1],'meta.webhook',{eventId:'f'.repeat(64)}),error=>error.status===404);
    assert.equal(await snapshot(),before);assert.equal(providerFetches,0);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_meta_reads_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
