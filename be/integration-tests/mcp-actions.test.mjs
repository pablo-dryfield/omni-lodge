import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import pg from 'pg';
import {z} from 'zod';
import express from 'express';
import jwt from 'jsonwebtoken';
import fs from 'node:fs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {localPgOptions} from './local-pg.mjs';

test('real MCP transport and durable actions preserve exact approval, one-use delegation and uncertain outcomes',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);
  await admin.connect();const database='codex_mcp_actions_'+randomBytes(6).toString('hex');let sequelize,server,client;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;process.env.APP_RUNTIME_MODE='dry-run';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    const setup=new pg.Client({...options,database});await setup.connect();
    try{await setup.query(`CREATE TABLE "userTypes"(id integer PRIMARY KEY,status boolean,slug text);INSERT INTO "userTypes" VALUES(1,true,'owner');
      INSERT INTO "userTypes" VALUES(2,true,'volunteer');
      CREATE TABLE users(id integer PRIMARY KEY,status boolean,approved boolean,"userTypeId" integer);INSERT INTO users VALUES(1,true,true,1),(2,true,true,1);
      CREATE TABLE user_type_product_types(id serial PRIMARY KEY,user_type_id integer,product_type_id integer);
      CREATE TABLE pages(id integer PRIMARY KEY,slug text,status boolean DEFAULT true);INSERT INTO pages(id,slug) VALUES(1,'synthetic-review');
      CREATE TABLE "rolePagePermissions"("userTypeId" integer,"pageId" integer,"canView" boolean,status boolean);INSERT INTO "rolePagePermissions" VALUES(1,1,true,true);
      CREATE TABLE modules(id integer PRIMARY KEY,slug text,status boolean);INSERT INTO modules VALUES(1,'synthetic-control',true);
      CREATE TABLE actions(id integer PRIMARY KEY,key text);INSERT INTO actions VALUES(1,'view');
      CREATE TABLE "roleModulePermissions"(id integer PRIMARY KEY,"userTypeId" integer,"moduleId" integer,"actionId" integer,allowed boolean,status boolean,"createdAt" timestamptz,"updatedAt" timestamptz,"createdBy" integer,"updatedBy" integer);
      INSERT INTO "roleModulePermissions" VALUES(1,1,1,1,true,true,now(),now(),1,1);
      CREATE TABLE config_values(key varchar(128) PRIMARY KEY,value text,encrypted_value text,encryption_iv text,encryption_tag text,updated_by integer,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());`);}finally{await setup.end();}
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();await up({context:sequelize.getQueryInterface()});
    const {mcpOAuthProvider:provider,approveMcpAuthorization,mcpActor}=await import('../src/services/mcp/oauth.ts');
    const {createMcpDelegation,consumeMcpDelegation}=await import('../src/services/mcp/delegation.ts');
    const {callMcpApi}=await import('../src/services/mcp/gateway.ts');
    const {capabilityRegistry,describeCapability}=await import('../src/services/mcp/capabilities.ts');
    if(process.env.MCP_EXPORT_CONTRACTS==='true')fs.writeFileSync(new URL('../../docs/mcp/generated/capabilities.json',import.meta.url),JSON.stringify({version:1,status:'Registered local contracts; production enablement and complete module verification are pending.',capabilities:[...capabilityRegistry.values()].map(describeCapability)},null,2)+'\n');
    capabilityRegistry.set('test.read',{name:'test.read',version:1,module:'Synthetic',description:'Synthetic exact read',permission:'Synthetic current page/module',roles:['owner'],pageAnyOf:['synthetic-review'],moduleAction:['synthetic-control','view'],risk:'read',input:z.strictObject({}),output:z.json(),backend:'GET /api/catalog-test/state',request:()=>({capability:'test.read',method:'GET',path:'/api/catalog-test/state',write:false})});
    const actions=await import('../src/services/mcp/operations.ts');
    const company=randomUUID(),resource=new URL('https://omni-lodge.com/api/mcp');
    async function set(key,value){await sequelize.query('INSERT INTO config_values(key,value) VALUES(:key,:value) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',{replacements:{key,value:typeof value==='string'?value:JSON.stringify(value)}});}
    await set('MCP_INTEGRATION_ENABLED',true);await set('MCP_WRITES_ENABLED',true);await set('MCP_COMPANY_ID',company);
    await sequelize.query("UPDATE \"userTypes\" SET slug=' Assistant_Manager ' WHERE id=1");
    assert.equal((await mcpActor(1)).roleSlug,'assistant-manager');
    await sequelize.query("UPDATE \"userTypes\" SET slug=' Owner ' WHERE id=1");
    assert.equal((await mcpActor(1)).roleSlug,'owner');
    await sequelize.query("UPDATE \"userTypes\" SET slug='owner' WHERE id=1");
    const oauthClient=await provider.clientsStore.registerClient({client_name:'Synthetic action client',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-actions'],token_endpoint_auth_method:'none'});
    const verifier=randomBytes(32).toString('base64url');let redirect;
    await provider.authorize(oauthClient,{redirectUri:oauthClient.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read','app:write']},{setHeader(){},redirect(url){redirect=url;}});
    const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),1,true);
    const pair=await provider.exchangeAuthorizationCode(oauthClient,new URL(consent.redirectUrl).searchParams.get('code'),verifier,oauthClient.redirect_uris[0],resource),access=pair.access_token;
    let value=0,version=1,mutations=0,failAfterMutation=false,revokeDuringReauthentication=false;
    const app=express();app.use(express.json());app.use((await import('../src/routes/mcpRoutes.ts')).default);
    app.use('/api/catalog-test',async(req,res,next)=>{try{const payload=jwt.verify(req.headers.authorization?.slice(7)??'',process.env.JWT_SECRET);await consumeMcpDelegation(req,payload);if(revokeDuringReauthentication)await sequelize.query('UPDATE "rolePagePermissions" SET "canView"=false');await consumeMcpDelegation(req,payload);next();}catch{res.status(403).json({message:'Delegation denied'});}});
    app.get('/api/catalog-test/state',(_req,res)=>res.json({value,version,password:'never expose',guestEmail:'guest@example.invalid'}));
    app.post('/api/catalog-test/action',(req,res)=>{if(req.body.expectedVersion!==version){res.status(409).json({message:'Changed'});return;}mutations++;value=req.body.value;version++;if(failAfterMutation){res.status(500).json({error:'Simulated lost result'});return;}res.json({value,version});});
    app.use((error,_req,res,_next)=>res.status(500).json({error:error.name}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);const base='http://127.0.0.1:'+process.env.PORT;
    const readRequest={capability:'test.read',method:'GET',path:'/api/catalog-test/state',write:false};
    const once=await createMcpDelegation(access,readRequest);
    assert.equal((await fetch(base+readRequest.path,{headers:{authorization:'Bearer '+once}})).status,200);
    assert.equal((await fetch(base+readRequest.path,{headers:{authorization:'Bearer '+once}})).status,403);
    const changed=await createMcpDelegation(access,readRequest);assert.equal((await fetch(base+readRequest.path+'?changed=true',{headers:{authorization:'Bearer '+changed}})).status,403);
    assert.equal((await callMcpApi(access,readRequest)).data.password,undefined);
    const revokedPage=await createMcpDelegation(access,readRequest);await sequelize.query('UPDATE "rolePagePermissions" SET "canView"=false');
    assert.equal((await fetch(base+readRequest.path,{headers:{authorization:'Bearer '+revokedPage}})).status,403);
    await assert.rejects(createMcpDelegation(access,readRequest),/page permission/);await sequelize.query('UPDATE "rolePagePermissions" SET "canView"=true');
    const revokedModule=await createMcpDelegation(access,readRequest);await sequelize.query('UPDATE "roleModulePermissions" SET allowed=false');
    assert.equal((await fetch(base+readRequest.path,{headers:{authorization:'Bearer '+revokedModule}})).status,403);
    await sequelize.query('UPDATE "roleModulePermissions" SET allowed=true');
    const repeatedAuth=await createMcpDelegation(access,readRequest);revokeDuringReauthentication=true;
    assert.equal((await fetch(base+readRequest.path,{headers:{authorization:'Bearer '+repeatedAuth}})).status,403);
    revokeDuringReauthentication=false;await sequelize.query('UPDATE "rolePagePermissions" SET "canView"=true');
    await assert.rejects(createMcpDelegation(access,{capability:'test.write',method:'POST',path:'/api/catalog-test/action',body:{value:1},write:true}),/approved operation/);
    capabilityRegistry.set('test.change',{name:'test.change',version:1,module:'Synthetic',description:'Synthetic exact mutation',permission:'Synthetic current account',roles:['owner'],risk:'high-impact',input:z.strictObject({value:z.number().int()}),output:z.json(),backend:'POST /api/catalog-test/action',
      preview:async(token,p)=>{const before=(await callMcpApi(token,readRequest)).data;return {summary:'Change synthetic value',before,change:p,effects:['Synthetic only'],guard:before,request:{capability:'test.change',method:'POST',path:'/api/catalog-test/action',body:{value:p.value,expectedVersion:before.version},write:true}};}});
    let prepared=await actions.prepareMcpOperation(access,'test.change',{value:5},'synthetic-key-one');
    assert.equal((await actions.prepareMcpOperation(access,'test.change',{value:5},'synthetic-key-one')).id,prepared.id);
    await assert.rejects(actions.prepareMcpOperation(access,'test.change',{value:5},'synthetic-key-duplicate'),/identical action/);
    await assert.rejects(actions.prepareMcpOperation(access,'test.change',{value:6},'synthetic-key-one'),/different action/);
    await assert.rejects(actions.executeMcpOperation(access,prepared.id),/Approve/);assert.equal(mutations,0);
    await assert.rejects(actions.reviewOwnMcpOperation(prepared.id,2),/not found/);
    await sequelize.query('UPDATE users SET "userTypeId"=2 WHERE id=1');
    await assert.rejects(actions.reviewOwnMcpOperation(prepared.id,1),/current role/);
    await assert.rejects(actions.getMcpOperation(access,prepared.id),/current role/);
    await sequelize.query('UPDATE users SET "userTypeId"=1 WHERE id=1');
    await assert.rejects(actions.approveOwnMcpOperation(prepared.id,1,true,'0'.repeat(64)),/current action preview/);
    await actions.approveOwnMcpOperation(prepared.id,1,true,prepared.previewHash);version++;
    await assert.rejects(actions.executeMcpOperation(access,prepared.id),/underlying information changed/);assert.equal(mutations,0);
    prepared=await actions.prepareMcpOperation(access,'test.change',{value:7},'synthetic-key-two');await actions.approveOwnMcpOperation(prepared.id,1,true,prepared.previewHash);
    await Promise.all([actions.executeMcpOperation(access,prepared.id),actions.executeMcpOperation(access,prepared.id)]);
    assert.equal(mutations,1);assert.equal(value,7);assert.equal((await actions.getMcpOperation(access,prepared.id)).status,'succeeded');
    await actions.executeMcpOperation(access,prepared.id);assert.equal(mutations,1);
    await assert.rejects(actions.prepareMcpOperation(access,'test.change',{value:7},'synthetic-key-repeated-completion'),/identical action/);
    prepared=await actions.prepareMcpOperation(access,'test.change',{value:8},'synthetic-key-three');await actions.approveOwnMcpOperation(prepared.id,1,true,prepared.previewHash);failAfterMutation=true;
    assert.equal((await actions.executeMcpOperation(access,prepared.id)).status,'unknown');assert.equal(mutations,2);
    await actions.executeMcpOperation(access,prepared.id);assert.equal(mutations,2);
    await assert.rejects(actions.prepareMcpOperation(access,'test.change',{value:8},'synthetic-key-repeated-unknown'),/identical action/);
    // An already minted write delegation cannot survive revocation of its
    // operation approval or a changed exact request.
    const [running]=await sequelize.query("UPDATE mcp_operations SET status='running',expires_at=now()+interval '1 minute',request_hash=:hash WHERE id=:id RETURNING *",{replacements:{id:prepared.id,hash:(await import('../src/services/mcp/canonicalJson.ts')).apiRequestDigest('POST','/api/catalog-test/action',{value:9,expectedVersion:version})}});
    // The operation has already consumed its unique mutation delegation. A
    // second mint fails even if an internal caller changes ledger state.
    await assert.rejects(createMcpDelegation(access,{capability:'test.change',method:'POST',path:'/api/catalog-test/action',body:{value:9,expectedVersion:version},write:true,operationId:running[0].id}));
    const newPreview=await actions.prepareMcpOperation(access,'test.change',{value:9},'synthetic-revoked-approval');await actions.approveOwnMcpOperation(newPreview.id,1,true,newPreview.previewHash);
    const exactBody={value:9,expectedVersion:version},requestHash=(await import('../src/services/mcp/canonicalJson.ts')).apiRequestDigest('POST','/api/catalog-test/action',exactBody);
    await sequelize.query("UPDATE mcp_operations SET status='running',request_hash=:hash WHERE id=:id",{replacements:{id:newPreview.id,hash:requestHash}});
    const stopped=await createMcpDelegation(access,{capability:'test.change',method:'POST',path:'/api/catalog-test/action',body:exactBody,write:true,operationId:newPreview.id});
    await sequelize.query("UPDATE mcp_operations SET status='rejected' WHERE id=:id",{replacements:{id:newPreview.id}});
    assert.equal((await fetch(base+'/api/catalog-test/action',{method:'POST',headers:{authorization:'Bearer '+stopped,'content-type':'application/json'},body:JSON.stringify(exactBody)})).status,403);assert.equal(mutations,2);
    const {Client}=await import('@modelcontextprotocol/sdk/client/index.js'),{StreamableHTTPClientTransport}=await import('@modelcontextprotocol/sdk/client/streamableHttp.js');
    client=new Client({name:'OmniLodge synthetic client',version:'1'},{capabilities:{}});
    await client.connect(new StreamableHTTPClientTransport(new URL(base+'/api/mcp'),{requestInit:{headers:{authorization:'Bearer '+access}}}));
    assert.ok((await client.listTools()).tools.some(t=>t.name==='omnilodge_prepare'));
    const discovered=await client.callTool({name:'omnilodge_discover',arguments:{module:'Synthetic'}});assert.equal(discovered.isError,undefined);assert.ok(discovered.structuredContent.result.capabilities.some(c=>c.name==='test.change'));
    // Discovery shares native lookups only inside one call, regardless of the
    // number of descriptors. Later calls/business reads must see revocations.
    const discoveryNames=[];for(let i=0;i<40;i++){const name='test.discovery.'+i,source=capabilityRegistry.get(i%2?'test.change':'test.read');capabilityRegistry.set(name,{...source,name,module:'SyntheticDiscovery',pageAnyOf:['synthetic-review'],moduleAction:['synthetic-control','view']});discoveryNames.push(name);}
    async function countedDiscovery(args){const counts={module:0,page:0,pagePermission:0},original=sequelize.options.logging;sequelize.options.logging=sql=>{if(/FROM "roleModulePermissions"/i.test(sql))counts.module++;if(/FROM "pages"/i.test(sql))counts.page++;if(/FROM "rolePagePermissions"/i.test(sql))counts.pagePermission++;};try{return {response:await client.callTool({name:'omnilodge_discover',arguments:{module:'SyntheticDiscovery',...args}}),counts};}finally{sequelize.options.logging=original;}}
    const catalog=await countedDiscovery({limit:25});assert.equal(catalog.response.isError,undefined);assert.equal(catalog.response.structuredContent.result.total,40);assert.equal(catalog.response.structuredContent.result.capabilities.length,25);assert.equal(catalog.response.structuredContent.result.nextOffset,25);assert.deepEqual(catalog.counts,{module:1,page:1,pagePermission:1});console.log('Discovery lookup proof',JSON.stringify({descriptors:40,returned:25,...catalog.counts}));
    const second=await countedDiscovery({offset:25,limit:25});assert.equal(second.response.structuredContent.result.capabilities.length,15);assert.equal(second.response.structuredContent.result.nextOffset,null);assert.deepEqual(second.counts,{module:1,page:1,pagePermission:1});
    await sequelize.query('UPDATE "roleModulePermissions" SET allowed=false');const denied=await countedDiscovery({});assert.equal(denied.response.structuredContent.result.total,0);assert.equal(denied.counts.module,1);
    await assert.rejects((await import('../src/services/mcp/capabilities.ts')).readCapability(access,'test.read',{}),error=>error.status===403);await sequelize.query('UPDATE "roleModulePermissions" SET allowed=true');
    await sequelize.query('UPDATE "rolePagePermissions" SET "canView"=false');assert.equal((await countedDiscovery({})).response.structuredContent.result.total,0);await sequelize.query('UPDATE "rolePagePermissions" SET "canView"=true');
    const Page=(await import('../src/models/Page.ts')).default,findPages=Page.findAll;
    try{let changed=false;Page.findAll=async function(...args){const rows=await findPages.apply(this,args);if(!changed){changed=true;await sequelize.query('UPDATE users SET "userTypeId"=2 WHERE id=1');}return rows;};const changedRole=await client.callTool({name:'omnilodge_discover',arguments:{module:'SyntheticDiscovery'}});assert.equal(changedRole.isError,true);}finally{Page.findAll=findPages;await sequelize.query('UPDATE users SET "userTypeId"=1 WHERE id=1');}
    const readVerifier=randomBytes(32).toString('base64url');let readRedirect;await provider.authorize(oauthClient,{redirectUri:oauthClient.redirect_uris[0],codeChallenge:createHash('sha256').update(readVerifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){readRedirect=url;}});const readConsent=await approveMcpAuthorization(new URL(readRedirect).searchParams.get('request'),1,true),readPair=await provider.exchangeAuthorizationCode(oauthClient,new URL(readConsent.redirectUrl).searchParams.get('code'),readVerifier,oauthClient.redirect_uris[0],resource);
    const readCatalog=await(await import('../src/services/mcp/capabilities.ts')).discoverCapabilities(readPair.access_token,{module:'SyntheticDiscovery',offset:0,limit:25});assert.equal(readCatalog.total,20);assert.ok(readCatalog.capabilities.every(c=>c.risk==='read'));
    const blocked=await client.callTool({name:'omnilodge_read',arguments:{capability:'test.change',input:{value:5}}});assert.equal(blocked.isError,true);
    const crossOrigin=await fetch(base+'/api/mcp',{method:'POST',headers:{origin:'https://attacker.invalid',authorization:'Bearer '+access,'content-type':'application/json'},body:'{}'});assert.equal(crossOrigin.status,403);
    await set('MCP_WRITES_ENABLED',false);await assert.rejects(actions.prepareMcpOperation(access,'test.change',{value:10},'synthetic-key-four'),/suspended/);
    const revokedDelegate=await createMcpDelegation(access,readRequest);
    try{let revoked=false;Page.findAll=async function(...args){const rows=await findPages.apply(this,args);if(!revoked){revoked=true;await provider.revokeToken(oauthClient,{token:access});}return rows;};const interrupted=await client.callTool({name:'omnilodge_discover',arguments:{module:'SyntheticDiscovery'}});assert.equal(interrupted.isError,true);}finally{Page.findAll=findPages;for(const name of discoveryNames)capabilityRegistry.delete(name);}
    await provider.revokeToken(oauthClient,{token:access});assert.equal((await fetch(base+'/api/mcp',{method:'POST',headers:{authorization:'Bearer '+access,'content-type':'application/json'},body:'{}'})).status,401);
    assert.equal((await fetch(base+readRequest.path,{headers:{authorization:'Bearer '+revokedDelegate}})).status,403);
    const [audit]=await sequelize.query('SELECT event FROM mcp_audit_events');assert.ok(audit.some(a=>a.event==='operation.unknown'));assert.ok(audit.some(a=>a.event==='operation.succeeded'));
  }finally{
    if(client)await client.close();if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_actions_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
