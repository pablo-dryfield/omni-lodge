import { Router, type Request, type Response, type NextFunction } from 'express';
import { authorizationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/authorize.js';
import { tokenHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/token.js';
import { clientRegistrationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/register.js';
import { revocationHandler } from '@modelcontextprotocol/sdk/server/auth/handlers/revoke.js';
import { OAuthError } from '@modelcontextprotocol/sdk/server/auth/errors.js';
import authMiddleware from '../middleware/authMiddleware.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import HttpError from '../errors/HttpError.js';
import { mcpSettings, MCP_SCOPES } from '../services/mcp/settings.js';
import { mcpOAuthProvider, mcpAuthorizationPreview, approveMcpAuthorization, listMcpConnections, revokeOwnMcpConnection } from '../services/mcp/oauth.js';
import {reviewOwnMcpOperation,approveOwnMcpOperation} from '../services/mcp/operations.js';
const router=Router();
const safe=(fn:(req:AuthenticatedRequest,res:Response)=>Promise<void>)=>(req:Request,res:Response,next:NextFunction)=>{res.setHeader('Cache-Control','no-store');void fn(req as AuthenticatedRequest,res).catch(error=>{if(error instanceof OAuthError){res.status(400).json({error:error.errorCode,message:error.message});return;}next(error);});};
const validId=(value:string)=>{if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(value))throw new HttpError(400,'Choose a valid connection request.');return value;};
export async function mcpOAuthMetadata(){const s=await mcpSettings(false);return {issuer:s.issuer,authorization_endpoint:s.issuer+'/authorize',token_endpoint:s.issuer+'/token',registration_endpoint:s.issuer+'/register',revocation_endpoint:s.issuer+'/revoke',response_types_supported:['code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:['none'],grant_types_supported:['authorization_code','refresh_token'],scopes_supported:MCP_SCOPES};}
export async function mcpResourceMetadata(){const s=await mcpSettings(false);return {resource:s.resource,authorization_servers:[s.issuer],scopes_supported:MCP_SCOPES,resource_name:'OmniLodge'};}
router.get('/api/mcp/oauth/metadata',safe(async(_req,res)=>{res.json(await mcpOAuthMetadata());}));
router.get('/.well-known/oauth-authorization-server/api/mcp/oauth',safe(async(_req,res)=>{res.json(await mcpOAuthMetadata());}));
router.get('/api/mcp/oauth/resource-metadata',safe(async(_req,res)=>{res.json(await mcpResourceMetadata());}));
router.get('/.well-known/oauth-protected-resource/api/mcp',safe(async(_req,res)=>{res.json(await mcpResourceMetadata());}));
router.use('/api/mcp/oauth/authorize',authorizationHandler({provider:mcpOAuthProvider}));
router.use('/api/mcp/oauth/token',tokenHandler({provider:mcpOAuthProvider}));
router.use('/api/mcp/oauth/register',clientRegistrationHandler({clientsStore:mcpOAuthProvider.clientsStore}));
router.use('/api/mcp/oauth/revoke',revocationHandler({provider:mcpOAuthProvider}));
router.get('/api/mcp/manage/connections',authMiddleware,safe(async(req,res)=>{const s=await mcpSettings(false);res.json({enabled:s.enabled,serverUrl:s.resource,connections:await listMcpConnections(req.authContext!.id)});}));
router.get('/api/mcp/manage/authorization/:id',authMiddleware,safe(async(req,res)=>{res.json(await mcpAuthorizationPreview(validId(req.params.id),req.authContext!.id));}));
// Cookie-authenticated writes need a same-origin browser action. OAuth protocol
// endpoints above use PKCE/client authentication instead of account cookies.
const originGuard=async(req:Request,res:Response,next:NextFunction)=>{try{const s=await mcpSettings(false);if(req.get('origin')!==s.origin)throw new HttpError(403,'Open this confirmation from your OmniLodge account.');next();}catch(error){next(error);}};
router.post('/api/mcp/manage/authorization/:id',authMiddleware,originGuard,safe(async(req,res)=>{if(typeof req.body?.allow!=='boolean'||Object.keys(req.body).some(k=>k!=='allow'))throw new HttpError(400,'Approve or decline this connection.');res.json(await approveMcpAuthorization(validId(req.params.id),req.authContext!.id,req.body.allow));}));
router.delete('/api/mcp/manage/connections/:id',authMiddleware,originGuard,safe(async(req,res)=>{await revokeOwnMcpConnection(validId(req.params.id),req.authContext!.id);res.json({revoked:true});}));
router.get('/api/mcp/manage/actions/:id',authMiddleware,safe(async(req,res)=>{res.json(await reviewOwnMcpOperation(validId(req.params.id),req.authContext!.id));}));
router.post('/api/mcp/manage/actions/:id',authMiddleware,originGuard,safe(async(req,res)=>{
  if(typeof req.body?.allow!=='boolean'||typeof req.body?.previewHash!=='string'||!/^[a-f0-9]{64}$/.test(req.body.previewHash)||Object.keys(req.body).some(k=>!['allow','previewHash'].includes(k)))throw new HttpError(400,'Review and approve or reject the exact action preview.');
  res.json(await approveOwnMcpOperation(validId(req.params.id),req.authContext!.id,req.body.allow,req.body.previewHash));
}));
export default router;
