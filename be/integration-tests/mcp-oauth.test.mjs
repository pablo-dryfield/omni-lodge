import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomBytes,randomUUID} from 'node:crypto';
import pg from 'pg';
import {up,down} from '../src/migrations/202612300002-application-mcp.ts';
import {localPgOptions} from './local-pg.mjs';

test('OAuth keeps audience, company, user status, rotating-token scope and revocation boundaries',async()=>{
  const options=localPgOptions();
  const admin=new pg.Client(options);await admin.connect();const database='codex_mcp_oauth_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;process.env.APP_RUNTIME_MODE='dry-run';
    const setup=new pg.Client({...options,database});await setup.connect();
    try{await setup.query(`CREATE TABLE "userTypes"(id integer PRIMARY KEY,status boolean,slug text);
      INSERT INTO "userTypes" VALUES(1,true,'owner');
      CREATE TABLE users(id integer PRIMARY KEY,status boolean,approved boolean,"userTypeId" integer);
      INSERT INTO users VALUES(1,true,true,1);
      CREATE TABLE config_values(key varchar(128) PRIMARY KEY,value text,encrypted_value text,encryption_iv text,encryption_tag text,updated_by integer,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());`);}finally{await setup.end();}
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    await up({context:sequelize.getQueryInterface()});
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const company=randomUUID(),resource=new URL('https://omni-lodge.com/api/mcp');
    async function set(key,value){await sequelize.query('INSERT INTO config_values(key,value) VALUES(:key,:value) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value',{replacements:{key,value:typeof value==='string'?value:JSON.stringify(value)}});}
    await set('MCP_INTEGRATION_ENABLED',true);await set('MCP_COMPANY_ID',company);
    await assert.rejects(provider.clientsStore.registerClient({redirect_uris:['https://attacker.invalid/callback'],token_endpoint_auth_method:'none'}),/approved callback/);
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic test',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic'],token_endpoint_auth_method:'none'});
    assert.equal(client.client_secret,undefined);
    async function authorize(scopes=['app:read','app:write','offline_access']){
      const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');let redirect;
      await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:challenge,state:'synthetic-state',resource,scopes},{setHeader(){},redirect(url){redirect=url;}});
      const requestId=new URL(redirect).searchParams.get('request');
      const approved=await approveMcpAuthorization(requestId,1,true);const callback=new URL(approved.redirectUrl);assert.equal(callback.searchParams.get('state'),'synthetic-state');
      return {code:callback.searchParams.get('code'),verifier};
    }
    let a=await authorize();
    await assert.rejects(provider.exchangeAuthorizationCode(client,a.code,'z'.repeat(43),client.redirect_uris[0],resource),/PKCE/);
    await assert.rejects(provider.exchangeAuthorizationCode(client,a.code,a.verifier,client.redirect_uris[0],new URL('https://other.invalid/api/mcp')),/exact MCP resource/);
    let pair=await provider.exchangeAuthorizationCode(client,a.code,a.verifier,client.redirect_uris[0],resource);
    assert.ok(pair.refresh_token);assert.equal((await provider.verifyAccessToken(pair.access_token)).extra.companyId,company);
    await assert.rejects(provider.exchangeAuthorizationCode(client,a.code,a.verifier,client.redirect_uris[0],resource),/already used/);
    const narrowed=await provider.exchangeRefreshToken(client,pair.refresh_token,['app:read','offline_access'],resource);
    assert.deepEqual((await provider.verifyAccessToken(narrowed.access_token)).scopes,['app:read','offline_access']);
    await assert.rejects(provider.exchangeRefreshToken(client,narrowed.refresh_token,['app:read','app:write','offline_access'],resource),/cannot add/);
    await assert.rejects(provider.exchangeRefreshToken(client,pair.refresh_token,undefined,resource),/reuse suspended/);
    await assert.rejects(provider.verifyAccessToken(narrowed.access_token),/inactive/);
    a=await authorize(['app:read']);pair=await provider.exchangeAuthorizationCode(client,a.code,a.verifier,client.redirect_uris[0],resource);assert.equal(pair.refresh_token,undefined);
    await set('MCP_COMPANY_ID',randomUUID());await assert.rejects(provider.verifyAccessToken(pair.access_token),/inactive/);await set('MCP_COMPANY_ID',company);
    await sequelize.query('UPDATE "userTypes" SET status=false');await assert.rejects(provider.verifyAccessToken(pair.access_token),/inactive/);await sequelize.query('UPDATE "userTypes" SET status=true');
    await set('MCP_INTEGRATION_ENABLED',false);await assert.rejects(provider.verifyAccessToken(pair.access_token),/inactive/);await set('MCP_INTEGRATION_ENABLED',true);
    await provider.revokeToken(client,{token:pair.access_token});await assert.rejects(provider.verifyAccessToken(pair.access_token),/inactive/);
    // Exercise the real SDK's HTTP registration, PKCE authorization/token exchange
    // and public-client revocation, with redirects held locally for inspection.
    const express=(await import('express')).default,app=express();app.use(express.json());app.use((await import('../src/routes/mcpOAuthRoutes.ts')).default);
    app.use((error,_req,res,_next)=>res.status(500).json({error:error.name}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));const local='http://127.0.0.1:'+server.address().port;
    const metadata=await (await fetch(local+'/.well-known/oauth-authorization-server/api/mcp/oauth')).json();assert.deepEqual(metadata.code_challenge_methods_supported,['S256']);assert.deepEqual(metadata.token_endpoint_auth_methods_supported,['none']);
    const registered=await fetch(local+'/api/mcp/oauth/register',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({redirect_uris:client.redirect_uris,token_endpoint_auth_method:'none',client_name:'HTTP synthetic'})});assert.equal(registered.status,201);const httpClient=await registered.json();
    const verifier=randomBytes(32).toString('base64url'),challenge=createHash('sha256').update(verifier).digest('base64url');
    const authParams=new URLSearchParams({response_type:'code',client_id:httpClient.client_id,redirect_uri:client.redirect_uris[0],code_challenge:challenge,code_challenge_method:'S256',scope:'app:read',resource:resource.href,state:'http-test'});
    const authorized=await fetch(local+'/api/mcp/oauth/authorize?'+authParams,{redirect:'manual'});assert.equal(authorized.status,302);
    const consentId=new URL(authorized.headers.get('location')).searchParams.get('request'),consented=await approveMcpAuthorization(consentId,1,true);
    const tokenBody=new URLSearchParams({grant_type:'authorization_code',client_id:httpClient.client_id,redirect_uri:client.redirect_uris[0],code_verifier:verifier,resource:resource.href,code:new URL(consented.redirectUrl).searchParams.get('code')});
    const exchanged=await fetch(local+'/api/mcp/oauth/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:tokenBody});assert.equal(exchanged.status,200);const httpPair=await exchanged.json();assert.equal((await provider.verifyAccessToken(httpPair.access_token)).clientId,httpClient.client_id);
    const revoked=await fetch(local+'/api/mcp/oauth/revoke',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({client_id:httpClient.client_id,token:httpPair.access_token})});assert.equal(revoked.status,200);await assert.rejects(provider.verifyAccessToken(httpPair.access_token),/inactive/);
    const [stored]=await sequelize.query('SELECT hash FROM mcp_oauth_tokens');assert.ok(stored.every(t=>/^[a-f0-9]{64}$/.test(t.hash)));
    await assert.rejects(down({context:sequelize.getQueryInterface()}),/Preserve this history/);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_oauth_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
