import {randomBytes} from 'node:crypto';
import jwt, {type JwtPayload} from 'jsonwebtoken';
import {QueryTypes} from 'sequelize';
import type {Request} from 'express';
import sequelize from '../../config/database.js';
import HttpError from '../../errors/HttpError.js';
import {mcpSettings} from './settings.js';
import {mcpOAuthProvider,mcpTokenHash} from './oauth.js';
import {apiRequestDigest} from './canonicalJson.js';
import {assertMcpApiRequest} from './safety.js';

export type FixedApiRequest={capability:string;method:'GET'|'POST'|'PUT'|'PATCH'|'DELETE';path:string;body?:unknown;write:boolean;operationId?:string};
const consumedRequests=new WeakMap<Request,string>();
export type VerifiedMcpWriteContext = Readonly<{
  operationId: string; grantId: string; userId: number; companyId: string; resource: string; capability: string; requestHash: string;
}>;
const writeContexts = new WeakMap<Request, VerifiedMcpWriteContext>();
const verifiedContexts = new WeakSet<object>();
/** Only signed, consumed one-use delegations can create this process-local context.
 * Caller-supplied operation IDs, headers and request bodies cannot manufacture it. */
export function getVerifiedMcpWriteContext(req: Request, capability: string): VerifiedMcpWriteContext | undefined {
  const context = writeContexts.get(req);
  if (context && context.capability !== capability) throw new HttpError(403, 'The delegated business operation does not match this workflow.');
  return context;
}
/** A native endpoint may serve several separately permissioned typed actions.
 * Its compiled allowlist never comes from request data or model input. */
export function getVerifiedMcpWriteContextAmong(req: Request, capabilities: readonly string[]): VerifiedMcpWriteContext | undefined {
  const context = writeContexts.get(req);
  if (context && !capabilities.includes(context.capability)) throw new HttpError(403, 'The delegated business operation does not match this workflow.');
  return context;
}
export function assertVerifiedMcpWriteContext(context: VerifiedMcpWriteContext): void {
  if (!verifiedContexts.has(context)) throw new HttpError(403, 'A verified delegated business request is required.');
}
async function assertCurrentCapability(userId:number,name:string){
  const {getCapability,assertCapabilityActorAccess}=await import('./capabilities.js');
  await assertCapabilityActorAccess(userId,getCapability(name));
}
/** Internal registry adapters only. This request shape must never be exposed as
 * a model-selectable URL, method or body proxy. */
export async function createMcpDelegation(accessToken:string,request:FixedApiRequest){
  assertMcpApiRequest(request.method,request.path,request.body);
  const auth=await mcpOAuthProvider.verifyAccessToken(accessToken),settings=await mcpSettings();
  const scope=request.write?'app:write':'app:read';
  if(!auth.scopes.includes(scope)||request.write&&!settings.writes)throw new HttpError(403,'This connection does not permit the requested action.');
  const userId=Number(auth.extra?.userId),grantId=String(auth.extra?.grantId),nonce=randomBytes(32).toString('base64url');
  if(!/^\/api\//.test(request.path)||/[\r\n#]/.test(request.path))throw new HttpError(500,'Invalid registered application route.');
  const secret=process.env.JWT_SECRET;if(!secret)throw new HttpError(503,'Application authentication is unavailable.');
  const hash=apiRequestDigest(request.method,request.path,request.body);
  if(request.write){
    if(!request.operationId)throw new HttpError(403,'A write needs an approved operation preview.');
    const [approved]=await sequelize.query<{id:string}>(`SELECT id FROM mcp_operations WHERE id=:id AND grant_id=:grant AND user_id=:user AND company_id=:company AND capability=:capability
      AND status='running' AND approved_by=:user AND approved_at IS NOT NULL AND expires_at>now() AND request_hash=:hash`,{replacements:{id:request.operationId,grant:grantId,user:userId,company:settings.companyId,capability:request.capability,hash},type:QueryTypes.SELECT});
    if(!approved)throw new HttpError(403,'The operation preview is missing, expired or changed.');
  }
  await assertCurrentCapability(userId,request.capability);
  await sequelize.query(`INSERT INTO mcp_api_delegations(nonce_hash,grant_id,operation_id,token_hash,user_id,capability,required_scope,request_hash,expires_at)
    VALUES(:nonce,:grant,:operation,:token,:user,:capability,:scope,:hash,:expires)`,{replacements:{nonce:mcpTokenHash(nonce),grant:grantId,operation:request.write?request.operationId:null,token:mcpTokenHash(accessToken),user:userId,capability:request.capability,scope,hash,expires:new Date(Date.now()+settings.delegationSeconds*1000)}});
  return jwt.sign({id:userId,mcpGrantId:grantId,mcpCompanyId:settings.companyId,mcpNonce:nonce},secret,{audience:'omnilodge-mcp-api',issuer:settings.resource,expiresIn:settings.delegationSeconds});
}
/** Called only after the normal API verifies the JWT signature and expiry. It
 * does not replace the subsequent fresh account, role or object-scope checks. */
export async function consumeMcpDelegation(req:Request,payload:JwtPayload){
  assertMcpApiRequest(req.method,req.originalUrl,req.body);
  const settings=await mcpSettings();
  if(payload.aud!=='omnilodge-mcp-api'||payload.iss!==settings.resource||payload.mcpCompanyId!==settings.companyId||typeof payload.mcpNonce!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(payload.mcpNonce)||typeof payload.mcpGrantId!=='string'||!Number.isSafeInteger(payload.id))throw new HttpError(403,'Invalid delegated application request.');
  // Some existing router compositions authenticate the same HTTP request twice.
  // Reuse is allowed only on that exact Request object, never a later request.
  const binding=apiRequestDigest(req.method,req.originalUrl,req.body),identity=mcpTokenHash(payload.mcpNonce)+':'+binding;
  const sameRequest=consumedRequests.get(req)===identity;
  const rows=await sequelize.query<{capability:string;operation_id:string|null;required_scope:string}>(`UPDATE mcp_api_delegations d SET consumed_at=now()
    WHERE d.nonce_hash=:nonce AND d.grant_id=:grant AND d.user_id=:user AND d.request_hash=:hash
      AND (d.consumed_at IS NULL OR :sameRequest) AND d.expires_at>now()
      AND EXISTS(SELECT 1 FROM mcp_grants g JOIN mcp_oauth_tokens t ON t.grant_id=g.id WHERE g.id=d.grant_id AND g.user_id=d.user_id
        AND g.company_id=:company AND g.resource=:resource AND g.revoked_at IS NULL AND g.expires_at>now()
        AND t.hash=d.token_hash AND t.kind='access' AND t.expires_at>now() AND t.scopes @> jsonb_build_array(d.required_scope))
      AND (:writes OR d.required_scope<>'app:write')
      AND (d.required_scope<>'app:write' OR EXISTS(SELECT 1 FROM mcp_operations o WHERE o.id=d.operation_id
        AND o.grant_id=d.grant_id AND o.user_id=d.user_id AND o.company_id=:company AND o.capability=d.capability
        AND o.status='running' AND o.approved_by=d.user_id AND o.approved_at IS NOT NULL
        AND o.expires_at>now() AND o.request_hash=d.request_hash)) RETURNING d.capability,d.operation_id,d.required_scope`,
    {replacements:{nonce:mcpTokenHash(payload.mcpNonce),grant:payload.mcpGrantId,user:payload.id,company:settings.companyId,resource:settings.resource,writes:settings.writes,sameRequest,hash:apiRequestDigest(req.method,req.originalUrl,req.body)},type:QueryTypes.SELECT});
  if(rows.length!==1)throw new HttpError(403,'This delegated request expired, changed, was revoked or was already used.');
  await assertCurrentCapability(Number(payload.id),rows[0].capability);
  consumedRequests.set(req,identity);
  if (rows[0].required_scope === 'app:write' && rows[0].operation_id) {
    const context: VerifiedMcpWriteContext = Object.freeze({ operationId: rows[0].operation_id,
      grantId: payload.mcpGrantId, userId: Number(payload.id), companyId: settings.companyId, resource: settings.resource,
      capability: rows[0].capability, requestHash: binding });
    verifiedContexts.add(context); writeContexts.set(req, context);
  }
}
