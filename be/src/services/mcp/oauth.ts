import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import type { Response } from 'express';
import { QueryTypes, type Transaction } from 'sequelize';
import type { OAuthServerProvider, AuthorizationParams } from '@modelcontextprotocol/sdk/server/auth/provider.js';
import type { OAuthClientInformationFull, OAuthTokens, OAuthTokenRevocationRequest } from '@modelcontextprotocol/sdk/shared/auth.js';
import type { AuthInfo } from '@modelcontextprotocol/sdk/server/auth/types.js';
import { InvalidClientMetadataError, InvalidGrantError, InvalidRequestError, InvalidScopeError, InvalidTokenError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import sequelize from '../../config/database.js';
import User from '../../models/User.js';
import UserType from '../../models/UserType.js';
import { mcpRedirectAllowed } from '../../config/mcpConfig.js';
import { mcpSettings, MCP_SCOPES } from './settings.js';
import { normalizeRoleSlug } from '../../utils/normalizeRoleSlug.js';

export const mcpTokenHash=(token:string)=>createHash('sha256').update(token).digest('hex');
const token=()=>randomBytes(32).toString('base64url');
type Grant={id:string;client_id:string;user_id:number;company_id:string;resource:string;scopes:string[];expires_at:Date;revoked_at:Date|null};
type RequestRow={id:string;client_id:string;params:StoredParams;expires_at:Date;user_id:number|null;company_id:string|null;code_hash:string|null;approved_at:Date|null;consumed_at:Date|null};
type StoredParams={redirectUri:string;codeChallenge:string;state?:string;scopes:string[];resource:string};
const expiry=(minutes:number)=>new Date(Date.now()+minutes*60000);
const scopesValid=(scopes:string[])=>scopes.length>0&&scopes.every(s=>MCP_SCOPES.includes(s));
export async function mcpActor(userId:number){
  const user=await User.findByPk(userId,{attributes:['id','status','approved','userTypeId'],include:[{model:UserType,as:'role',attributes:['id','slug','status']}]});
  const role=(user as unknown as {role?:{status?:boolean;slug?:string}}|null)?.role;
  if(!user?.status||!user.approved||!user.userTypeId||role?.status!==true)throw new InvalidTokenError('The linked account or role is no longer active.');
  return {id:Number(user.id),roleSlug:normalizeRoleSlug(role.slug)??'',userTypeId:user.userTypeId};
}
async function audit(event:string,actor:number|null,grant:string|null,details:Record<string,unknown>,transaction?:Transaction){
  await sequelize.query('INSERT INTO mcp_audit_events(actor_id,grant_id,event,details) VALUES(:actor,:grant,:event,CAST(:details AS jsonb))',{replacements:{actor,grant,event,details:JSON.stringify(details)},transaction});
}
async function validGrant(grant:Grant,resource?:URL){
  const settings=await mcpSettings();
  if(grant.revoked_at||new Date(grant.expires_at).getTime()<=Date.now()||grant.company_id!==settings.companyId||grant.resource!==settings.resource||resource&&resource.href!==settings.resource)throw new InvalidGrantError('This connection expired, was revoked or belongs to a different resource.');
  await mcpActor(Number(grant.user_id));return settings;
}
async function issuePair(grant:Grant,minutes:number,transaction:Transaction):Promise<OAuthTokens>{
  const access='omcp_'+token(),refresh='omcr_'+token();
  const accessExpiry=new Date(Math.min(Date.now()+minutes*60000,new Date(grant.expires_at).getTime()));
  const offline=grant.scopes.includes('offline_access');
  await sequelize.query(`INSERT INTO mcp_oauth_tokens(hash,kind,grant_id,expires_at,scopes) VALUES(:access,'access',:grant,:accessExpiry,CAST(:scopes AS jsonb))${offline?",(:refresh,'refresh',:grant,:refreshExpiry,CAST(:scopes AS jsonb))":''}`,{replacements:{access:mcpTokenHash(access),refresh:mcpTokenHash(refresh),grant:grant.id,accessExpiry,refreshExpiry:grant.expires_at,scopes:JSON.stringify(grant.scopes)},transaction});
  return {access_token:access,token_type:'Bearer',expires_in:Math.max(1,Math.floor((accessExpiry.getTime()-Date.now())/1000)),...(offline?{refresh_token:refresh}:{}),scope:grant.scopes.join(' ')};
}
async function requestByCode(code:string,clientId:string,transaction?:Transaction){
  const [request]=await sequelize.query<RequestRow>('SELECT * FROM mcp_oauth_requests WHERE code_hash=:hash AND client_id=:client'+(transaction?' FOR UPDATE':''),{replacements:{hash:mcpTokenHash(code),client:clientId},type:QueryTypes.SELECT,transaction});
  if(!request||request.consumed_at||!request.approved_at||new Date(request.expires_at).getTime()<=Date.now())throw new InvalidGrantError('The authorization code is invalid, expired or already used.');
  return request;
}
export const mcpOAuthProvider:OAuthServerProvider={
  // The provider verifies PKCE inside the locked code exchange. This SDK option
  // forwards the verifier to that check instead of discarding it after its own.
  skipLocalPkceValidation:true,
  clientsStore:{
    async getClient(id){const [row]=await sequelize.query<{metadata:OAuthClientInformationFull}>('SELECT metadata FROM mcp_oauth_clients WHERE id=:id',{replacements:{id},type:QueryTypes.SELECT});return row?.metadata;},
    async registerClient(input){
      const settings=await mcpSettings();
      if(input.token_endpoint_auth_method!=='none'||input.redirect_uris.length<1||input.redirect_uris.length>10||input.redirect_uris.some(u=>!mcpRedirectAllowed(u,settings.redirects)))throw new InvalidClientMetadataError('Register a public PKCE client using an approved callback URL.');
      return sequelize.transaction(async transaction=>{
        await sequelize.query("SELECT pg_advisory_xact_lock(hashtext('mcp-oauth-clients'))",{transaction});
        const [count]=await sequelize.query<{count:string}>('SELECT count(*)::text AS count FROM mcp_oauth_clients',{type:QueryTypes.SELECT,transaction});
        if(Number(count.count)>=settings.maxClients)throw new InvalidClientMetadataError('The registered-client limit has been reached.');
        const client:OAuthClientInformationFull={client_id:randomUUID(),client_id_issued_at:Math.floor(Date.now()/1000),client_name:String(input.client_name??'ChatGPT connection').slice(0,120),redirect_uris:input.redirect_uris,token_endpoint_auth_method:'none',grant_types:['authorization_code','refresh_token'],response_types:['code'],scope:MCP_SCOPES.join(' ')};
        await sequelize.query('INSERT INTO mcp_oauth_clients(id,metadata) VALUES(:id,CAST(:metadata AS jsonb))',{replacements:{id:client.client_id,metadata:JSON.stringify(client)},transaction});return client;
      });
    },
  },
  async authorize(client,params,res:Response){
    const settings=await mcpSettings(),scopes=params.scopes??['app:read'];
    if(!params.resource||params.resource.href!==settings.resource)throw new InvalidRequestError('Choose this MCP resource as the OAuth audience.');
    if(!/^[A-Za-z0-9_-]{43}$/.test(params.codeChallenge))throw new InvalidRequestError('Use a SHA-256 PKCE challenge.');
    if(!scopesValid(scopes))throw new InvalidScopeError('Unsupported application scope.');
    if(!mcpRedirectAllowed(params.redirectUri,settings.redirects))throw new InvalidRequestError('The callback URL is no longer approved.');
    const id=randomUUID();
    const stored:StoredParams={redirectUri:params.redirectUri,codeChallenge:params.codeChallenge,state:params.state,scopes,resource:settings.resource};
    await sequelize.query('INSERT INTO mcp_oauth_requests(id,client_id,params,expires_at,company_id) VALUES(:id,:client,CAST(:params AS jsonb),:expires,:company)',{replacements:{id,client:client.client_id,params:JSON.stringify(stored),expires:expiry(settings.approvalMinutes),company:settings.companyId}});
    res.setHeader('Cache-Control','no-store');res.redirect(settings.origin+'/mcp/connect?request='+id);
  },
  async challengeForAuthorizationCode(client,code){return (await requestByCode(code,client.client_id)).params.codeChallenge;},
  async exchangeAuthorizationCode(client,code,verifier,redirectUri,resource){
    const settings=await mcpSettings();
    if(!resource||resource.href!==settings.resource)throw new InvalidGrantError('The token request needs the exact MCP resource.');
    return sequelize.transaction(async transaction=>{
      const request=await requestByCode(code,client.client_id,transaction);
      const challenge=typeof verifier==='string'&&/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)?createHash('sha256').update(verifier).digest('base64url'):'';
      if(challenge.length!==request.params.codeChallenge.length||!timingSafeEqual(Buffer.from(challenge),Buffer.from(request.params.codeChallenge)))throw new InvalidGrantError('Invalid PKCE verifier.');
      if(request.params.redirectUri!==redirectUri||request.params.resource!==settings.resource||request.company_id!==settings.companyId||!mcpRedirectAllowed(request.params.redirectUri,settings.redirects))throw new InvalidGrantError('The code does not match this redirect or company.');
      await mcpActor(Number(request.user_id));
      const grant:Grant={id:randomUUID(),client_id:client.client_id,user_id:Number(request.user_id),company_id:settings.companyId,resource:settings.resource,scopes:request.params.scopes,expires_at:expiry(settings.refreshDays*1440),revoked_at:null};
      await sequelize.query('UPDATE mcp_oauth_requests SET consumed_at=now() WHERE id=:id',{replacements:{id:request.id},transaction});
      await sequelize.query('INSERT INTO mcp_grants(id,client_id,user_id,company_id,resource,scopes,expires_at) VALUES(:id,:client,:user,:company,:resource,CAST(:scopes AS jsonb),:expires)',{replacements:{id:grant.id,client:grant.client_id,user:grant.user_id,company:grant.company_id,resource:grant.resource,scopes:JSON.stringify(grant.scopes),expires:grant.expires_at},transaction});
      const pair=await issuePair(grant,settings.accessMinutes,transaction);await audit('connection.authorized',grant.user_id,grant.id,{clientId:client.client_id,scopes:grant.scopes},transaction);return pair;
    });
  },
  async exchangeRefreshToken(client,refresh,scopes,resource){
    const settings=await mcpSettings();
    if(!resource||resource.href!==settings.resource)throw new InvalidGrantError('The refresh request needs the exact MCP resource.');
    const result=await sequelize.transaction(async transaction=>{
      const [row]=await sequelize.query<Grant&{token_expires:Date;consumed_at:Date|null;token_scopes:string[]}>(`SELECT g.*,t.expires_at AS token_expires,t.consumed_at,t.scopes AS token_scopes FROM mcp_oauth_tokens t JOIN mcp_grants g ON g.id=t.grant_id WHERE t.hash=:hash AND t.kind='refresh' AND g.client_id=:client FOR UPDATE OF g,t`,{replacements:{hash:mcpTokenHash(refresh),client:client.client_id},type:QueryTypes.SELECT,transaction});
      if(!row||new Date(row.token_expires).getTime()<=Date.now())throw new InvalidGrantError('Invalid refresh token.');
      if(row.consumed_at){await sequelize.query("UPDATE mcp_grants SET revoked_at=COALESCE(revoked_at,now()),revoke_reason='Refresh token reuse' WHERE id=:id",{replacements:{id:row.id},transaction});await audit('connection.refresh-reuse',row.user_id,row.id,{},transaction);return null;}
      await validGrant(row,resource);
      if(scopes&&(!scopesValid(scopes)||scopes.some(s=>!row.token_scopes.includes(s))))throw new InvalidScopeError('A refresh cannot add permissions.');
      await sequelize.query('UPDATE mcp_oauth_tokens SET consumed_at=now() WHERE hash=:hash',{replacements:{hash:mcpTokenHash(refresh)},transaction});
      return issuePair({...row,scopes:scopes??row.token_scopes},settings.accessMinutes,transaction);
    });
    if(!result)throw new InvalidGrantError('Refresh token reuse suspended this connection. Reconnect in OmniLodge.');return result;
  },
  async verifyAccessToken(access):Promise<AuthInfo>{
    if(!/^omcp_[A-Za-z0-9_-]{43}$/.test(access))throw new InvalidTokenError('Invalid application access token.');
    const [row]=await sequelize.query<Grant&{token_expires:Date;token_scopes:string[]}>(`SELECT g.*,t.expires_at AS token_expires,t.scopes AS token_scopes FROM mcp_oauth_tokens t JOIN mcp_grants g ON g.id=t.grant_id WHERE t.hash=:hash AND t.kind='access'`,{replacements:{hash:mcpTokenHash(access)},type:QueryTypes.SELECT});
    if(!row||new Date(row.token_expires).getTime()<=Date.now())throw new InvalidTokenError('The access token expired.');
    try{await validGrant(row);}catch{throw new InvalidTokenError('The application connection is inactive or its permissions changed.');}
    return {token:access,clientId:row.client_id,scopes:row.token_scopes,expiresAt:Math.floor(new Date(row.token_expires).getTime()/1000),resource:new URL(row.resource),extra:{grantId:row.id,userId:Number(row.user_id),companyId:row.company_id}};
  },
  async revokeToken(client,request:OAuthTokenRevocationRequest){
    await sequelize.transaction(async transaction=>{
      const [row]=await sequelize.query<Grant>('SELECT g.* FROM mcp_oauth_tokens t JOIN mcp_grants g ON g.id=t.grant_id WHERE t.hash=:hash AND g.client_id=:client FOR UPDATE OF g',{replacements:{hash:mcpTokenHash(request.token),client:client.client_id},type:QueryTypes.SELECT,transaction});
      if(!row)return;await sequelize.query("UPDATE mcp_grants SET revoked_at=COALESCE(revoked_at,now()),revoke_reason='OAuth client revocation' WHERE id=:id",{replacements:{id:row.id},transaction});await audit('connection.revoked',row.user_id,row.id,{source:'OAuth client'},transaction);
    });
  },
};

export async function mcpAuthorizationPreview(requestId:string,userId:number){
  const settings=await mcpSettings();await mcpActor(userId);
  const [request]=await sequelize.query<RequestRow>('SELECT * FROM mcp_oauth_requests WHERE id=:id',{replacements:{id:requestId},type:QueryTypes.SELECT});
  if(!request||request.approved_at||request.consumed_at||new Date(request.expires_at).getTime()<=Date.now()||request.company_id!==settings.companyId||request.params.resource!==settings.resource)throw new InvalidRequestError('This authorization request expired. Start a new connection.');
  const client=await mcpOAuthProvider.clientsStore.getClient(request.client_id);
  if(!client||!mcpRedirectAllowed(request.params.redirectUri,settings.redirects))throw new InvalidRequestError('This client callback is no longer approved.');
  return {clientName:client.client_name??'ChatGPT connection',scopes:request.params.scopes,companyId:settings.companyId,expiresAt:request.expires_at};
}
export async function approveMcpAuthorization(requestId:string,userId:number,allow:boolean){
  const settings=await mcpSettings();await mcpAuthorizationPreview(requestId,userId);
  return sequelize.transaction(async transaction=>{
    const [request]=await sequelize.query<RequestRow>('SELECT * FROM mcp_oauth_requests WHERE id=:id FOR UPDATE',{replacements:{id:requestId},type:QueryTypes.SELECT,transaction});
    if(!request||request.approved_at||request.consumed_at||new Date(request.expires_at).getTime()<=Date.now())throw new InvalidRequestError('This authorization was already handled.');
    const redirect=new URL(request.params.redirectUri);if(request.params.state)redirect.searchParams.set('state',request.params.state);
    if(!allow){await sequelize.query('UPDATE mcp_oauth_requests SET consumed_at=now() WHERE id=:id',{replacements:{id:requestId},transaction});await audit('connection.declined',userId,null,{clientId:request.client_id},transaction);redirect.searchParams.set('error','access_denied');return {redirectUrl:redirect.href};}
    const code=token();await sequelize.query('UPDATE mcp_oauth_requests SET approved_at=now(),user_id=:user,code_hash=:hash,expires_at=:expires WHERE id=:id',{replacements:{id:requestId,user:userId,hash:mcpTokenHash(code),expires:expiry(Math.min(settings.approvalMinutes,5))},transaction});
    await audit('connection.consent',userId,null,{clientId:request.client_id,scopes:request.params.scopes},transaction);redirect.searchParams.set('code',code);return {redirectUrl:redirect.href};
  });
}
export async function listMcpConnections(userId:number){
  await mcpActor(userId);
  return sequelize.query<{id:string;clientName:string;scopes:string[];expiresAt:Date;revokedAt:Date|null;createdAt:Date}>(`SELECT g.id,c.metadata->>'client_name' AS "clientName",g.scopes,g.expires_at AS "expiresAt",g.revoked_at AS "revokedAt",g.created_at AS "createdAt" FROM mcp_grants g JOIN mcp_oauth_clients c ON c.id=g.client_id WHERE g.user_id=:user ORDER BY g.created_at DESC LIMIT 100`,{replacements:{user:userId},type:QueryTypes.SELECT});
}
export async function revokeOwnMcpConnection(id:string,userId:number){
  await mcpActor(userId);
  await sequelize.transaction(async transaction=>{
    const [rows]=await sequelize.query("UPDATE mcp_grants SET revoked_at=COALESCE(revoked_at,now()),revoke_reason=COALESCE(revoke_reason,'Disconnected in My Account') WHERE id=:id AND user_id=:user RETURNING id",{replacements:{id,user:userId},transaction});
    if(!(rows as unknown[]).length)throw new InvalidRequestError('Connection not found.');await audit('connection.disconnected',userId,id,{},transaction);
  });
}
