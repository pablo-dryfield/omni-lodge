import express,{type Response} from 'express';
import rateLimit from 'express-rate-limit';
import bcrypt from 'bcryptjs';
import authMiddleware from '../middleware/authMiddleware.js';
import {authorizeModuleAction,requireRoles} from '../middleware/authorizationMiddleware.js';
import type {AuthenticatedRequest} from '../types/AuthenticatedRequest.js';
import User from '../models/User.js';
import {MetaApiOperation} from '../models/MetaApi.js';
import {META_TOKEN_KINDS,type MetaTokenKind} from '../config/metaApiConfig.js';
import {MetaApiError} from '../services/metaApiPolicy.js';
import {executeMetaOperation,previewMetaExecution,previewMetaPreparation,getMetaControlStatus,getMetaOperation,listMetaOperations,listMetaResources,metaAudit,prepareMetaOperation,prepareMetaWorkflow,reviewUncertainMetaOperation} from '../services/metaApiControlService.js';
import {getVerifiedMcpWriteContext} from '../services/mcp/delegation.js';
import {getAllowedProductTypeIds} from '../services/productScopeService.js';
import HttpError from '../errors/HttpError.js';
import {checkMetaCredential,disconnectMetaCredential,discoverMetaAssets,finishMetaOAuth,renewMetaCredential,selectMetaPage,setMetaAssetScope,startMetaOAuth} from '../services/metaApiConnectionService.js';
import {listMetaWebhooks,readMetaWebhook,receiveMetaWebhook,verifyMetaWebhookChallenge} from '../services/metaApiWebhookService.js';
import {decryptSecret} from '../services/configEncryptionService.js';
import logger from '../utils/logger.js';
import {runMetaMaintenance} from '../services/metaApiMaintenanceService.js';
import {ktkGalleryCachePlan,purgeKtkGalleryCache} from '../services/metaApiGalleryCacheService.js';

const router=express.Router();
const actor=(req:AuthenticatedRequest)=>req.authContext!.id;
const action=(key:string)=>authorizeModuleAction('meta-api-control',key);
const run=(fn:(req:AuthenticatedRequest,res:Response)=>Promise<unknown>)=>async(req:AuthenticatedRequest,res:Response):Promise<void>=>{
  try{await fn(req,res);}catch(error){
    if(error instanceof MetaApiError){res.status(error.status).json({message:error.message,code:error.code});return;}
    if(error instanceof HttpError){res.status(error.status).json({message:error.message});return;}
    if(error instanceof Error&&error.name==='SequelizeUniqueConstraintError'){res.status(409).json({message:'A matching action is already running. Inspect operation history.'});return;}
    logger.error('[meta-api] Request failed; credentials and provider payloads are omitted.');res.status(500).json({message:'Unable to complete this Meta API request.'});
  }
};
const kind=(req:AuthenticatedRequest):MetaTokenKind=>{const value=req.params.kind as MetaTokenKind;if(!META_TOKEN_KINDS.includes(value))throw new MetaApiError(400,'Unknown credential.');return value;};
const str=(v:unknown,fallback='')=>typeof v==='string'?v:fallback;
const page=(v:unknown,defaultValue:number)=>v===undefined?defaultValue:typeof v==='string'&&/^\d{1,5}$/.test(v)?Number(v):NaN;
router.use((_req,res,next)=>{res.setHeader('Cache-Control','private, no-store');res.setHeader('Referrer-Policy','no-referrer');next();},authMiddleware,requireRoles(['admin','owner']),action('view'),
  rateLimit({windowMs:60000,max:90,standardHeaders:true,legacyHeaders:false}));
router.get('/status',run(async(_req,res)=>res.json(await getMetaControlStatus())));
router.post('/maintenance/check',action('update'),run(async(_req,res)=>res.json(await runMetaMaintenance({force:true}))));
router.get('/gallery/cache-plan',run(async(req,res)=>res.json(ktkGalleryCachePlan(req.query.environment))));
router.post('/gallery/cache-purge',action('update'),run(async(req,res)=>res.json(await purgeKtkGalleryCache(req.body?.environment,req.body?.requestId,actor(req),req.body?.confirmed))));
router.get('/resources',run(async(req,res)=>res.json(await listMetaResources(str(req.query.feature),str(req.query.assetId),str(req.query.credential)||undefined))));
router.post('/workflows/preparation-preview',action('create'),run(async(req,res)=>res.json(await previewMetaPreparation(req.body?.workflow,str(req.body?.draftId),true))));
router.post('/workflows/prepare',action('create'),run(async(req,res)=>{
  const context=getVerifiedMcpWriteContext(req,'meta.prepare_workflow');
  res.status(201).json(await prepareMetaWorkflow(context?req.body?.workflow:req.body,actor(req),context?{context,draftId:str(req.body?.draftId),expectedSourceDigest:str(req.body?.expectedSourceDigest),
    authority:{userTypeId:req.authContext!.userTypeId,roleSlug:req.authContext!.roleSlug,productTypeIds:await getAllowedProductTypeIds(req)}}:{}));
}));
router.post('/credentials/:kind/check',action('update'),run(async(req,res)=>res.json(await checkMetaCredential(kind(req),actor(req)))));
router.post('/credentials/:kind/renew',action('update'),run(async(req,res)=>res.json(await renewMetaCredential(kind(req),actor(req)))));
router.delete('/credentials/:kind',action('delete'),run(async(req,res)=>res.json(await disconnectMetaCredential(kind(req),actor(req)))));
router.post('/assets/discover',action('update'),run(async(req,res)=>res.json(await discoverMetaAssets(actor(req)))));
router.put('/assets',action('update'),run(async(req,res)=>res.json(await setMetaAssetScope(req.body?.assetIds,actor(req)))));
router.post('/assets/page',action('update'),run(async(req,res)=>res.json(await selectMetaPage(str(req.body?.pageId),actor(req)))));
router.post('/oauth/start',action('update'),run(async(req,res)=>res.json(await startMetaOAuth(str(req.body?.provider),actor(req)))));
router.get('/oauth/callback',action('update'),async(req:AuthenticatedRequest,res:Response):Promise<void>=>{
  try{if(req.query.error)throw new MetaApiError(409,'Authorization cancelled.');await finishMetaOAuth(str(req.query.state),str(req.query.code),actor(req));res.redirect(303,'/social-media?section=meta&connection=connected');}
  catch{res.redirect(303,'/social-media?section=meta&connection=failed');}
});
router.post('/operations/preparation-preview',action('create'),run(async(req,res)=>res.json(await previewMetaPreparation(req.body?.request,str(req.body?.draftId)))));
router.post('/operations/prepare',action('create'),run(async(req,res)=>{
  const context=getVerifiedMcpWriteContext(req,'meta.prepare_operation');
  res.status(201).json(await prepareMetaOperation(context?req.body?.request:req.body,actor(req),context?{context,draftId:str(req.body?.draftId),expectedSourceDigest:str(req.body?.expectedSourceDigest),
    authority:{userTypeId:req.authContext!.userTypeId,roleSlug:req.authContext!.roleSlug,productTypeIds:await getAllowedProductTypeIds(req)}}:{}));
}));
router.post('/operations/:id/execution-preview',action('update'),run(async(req,res)=>res.json(await previewMetaExecution(req.params.id,str(req.body?.digest),actor(req)))));
router.post('/operations/:id/execute',action('update'),run(async(req,res)=>{
  if(req.body?.confirmed!==true)throw new MetaApiError(400,'Confirm the saved request preview first.');
  const context=getVerifiedMcpWriteContext(req,'meta.execute_operation');
  res.json(await executeMetaOperation(req.params.id,str(req.body?.digest),actor(req),context?{context,expectedSourceDigest:str(req.body?.expectedSourceDigest),
    authority:{userTypeId:req.authContext!.userTypeId,roleSlug:req.authContext!.roleSlug,productTypeIds:await getAllowedProductTypeIds(req)}}:{}));
}));
router.get('/operations',run(async(req,res)=>res.json(await listMetaOperations({page:page(req.query.page,1),limit:page(req.query.limit,25),feature:str(req.query.feature),status:str(req.query.status),search:str(req.query.search),direction:str(req.query.direction)}))));
router.get('/operations/:id',run(async(req,res)=>res.json(await getMetaOperation(req.params.id))));
router.post('/operations/:id/review',action('update'),run(async(req,res)=>res.json(await reviewUncertainMetaOperation(req.params.id,str(req.body?.reason),actor(req)))));
router.post('/operations/:id/live-credentials',action('update'),rateLimit({windowMs:60000,max:5,standardHeaders:true,legacyHeaders:false}),run(async(req,res)=>{
  const user=await User.findByPk(actor(req));const password=str(req.body?.password);
  if(!user?.password||!password||password.length>1000||!await bcrypt.compare(password,user.password))throw new MetaApiError(403,'Password confirmation failed.');
  const row=await MetaApiOperation.findByPk(req.params.id);if(!row||row.feature!=='live-video'||row.status!=='completed'||!row.responseCipher)throw new MetaApiError(404,'Completed live video operation not found.');
  const result=JSON.parse(decryptSecret(row.responseCipher)).data;const data:Record<string,string>={};
  for(const key of ['stream_url','secure_stream_url','stream_key'])if(typeof result?.[key]==='string')data[key]=result[key];
  await metaAudit(actor(req),'live-credentials-revealed',row.id,{});res.json(data);
}));
router.get('/webhooks',run(async(req,res)=>res.json(await listMetaWebhooks(page(req.query.page,1),page(req.query.limit,25)))));
router.get('/webhooks/:id',run(async(req,res)=>res.json(await readMetaWebhook(req.params.id))));

const webhook=express.Router();webhook.use((_req,res,next)=>{res.setHeader('Cache-Control','no-store');next();});
webhook.get('/',run(async(req,res)=>res.type('text/plain').send(await verifyMetaWebhookChallenge(req.query['hub.mode'],req.query['hub.verify_token'],req.query['hub.challenge']))));
webhook.post('/',express.raw({type:'application/json',limit:'3mb'}),run(async(req,res)=>res.json(await receiveMetaWebhook(req.body,req.get('X-Hub-Signature-256')??''))));
export {router as metaApiRoutes,webhook as metaApiWebhookRoutes};
