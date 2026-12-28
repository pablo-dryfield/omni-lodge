import express from 'express';
import {createHash} from 'node:crypto';
import rateLimit from 'express-rate-limit';
import sharp from 'sharp';
import authMiddleware from '../middleware/authMiddleware.js';
import {authorizeModuleAction,requireRoles} from '../middleware/authorizationMiddleware.js';
import type {AuthenticatedRequest} from '../types/AuthenticatedRequest.js';
import UserType from '../models/UserType.js';
import {MetaApiOperation} from '../models/MetaApi.js';
import {MetaApiError} from '../services/metaApiPolicy.js';
import {readMetaReviewConfig} from '../config/metaReviewConfig.js';
import {assertReviewOpen,META_REVIEW_ACTIONS} from '../services/metaReviewPolicy.js';
import {executeReviewAction,getReviewOperation,getReviewStatus,listReviewOperations,prepareReviewAction} from '../services/metaReviewService.js';
import {createReviewChallenge} from '../services/metaReviewBindingService.js';
import logger from '../utils/logger.js';
import {createMetaReviewerAccount} from '../services/metaReviewAccountService.js';
const router=express.Router();
const scope=(req:AuthenticatedRequest)=>{if(req.metaReviewSessionId)return req.metaReviewSessionId;if(['admin','owner'].includes(req.authContext?.roleSlug??''))return createHash('sha256').update(`owner:${req.authContext!.id}`).digest('hex');throw new MetaApiError(403,'Sign in again to initialize a reviewer session.');};
const run=(fn:(req:AuthenticatedRequest)=>Promise<unknown>)=>async(req:AuthenticatedRequest,res:express.Response)=>{
  try{res.json(await fn(req));}catch(e){if(e instanceof MetaApiError){res.status(e.status).json({message:e.message,code:e.code});return;}logger.error('[meta-review] Request failed; private content and credentials omitted.');res.status(500).json({message:'Unable to complete the reviewer request.'});}
};
const requireDeleteForAction=async(req:AuthenticatedRequest,res:express.Response,next:express.NextFunction)=>{
  try{
    const method=req.params.id?(await MetaApiOperation.findOne({where:{id:req.params.id,actorId:req.authContext!.id},attributes:['method']}))?.method:META_REVIEW_ACTIONS.find(a=>a.id===req.body?.actionId)?.method;
    if(method==='DELETE'){authorizeModuleAction('meta-review','delete')(req,res,next);return;}next();
  }catch{res.status(500).json({message:'Unable to verify reviewer action access.'});}
};
router.use((_req,res,next)=>{res.setHeader('Cache-Control','private, no-store');res.setHeader('Referrer-Policy','no-referrer');next();},authMiddleware,requireRoles(['admin','owner','meta-reviewer']),authorizeModuleAction('meta-review','view'),rateLimit({windowMs:60000,max:60,standardHeaders:true,legacyHeaders:false}),async(req:AuthenticatedRequest,res,next)=>{
  try{if(req.authContext?.roleSlug==='meta-reviewer'&&!(await UserType.findOne({where:{id:req.authContext.userTypeId,status:true},attributes:['id']}))){res.status(403).json({message:'Reviewer role is inactive.'});return;}next();}catch{res.status(500).json({message:'Unable to verify reviewer access.'});}
});
router.get('/status',run(req=>getReviewStatus(req.authContext!.id,scope(req))));
router.post('/accounts',requireRoles(['admin','owner']),authorizeModuleAction('meta-review','create'),rateLimit({windowMs:3600000,max:5,standardHeaders:true,legacyHeaders:false}),run(req=>createMetaReviewerAccount(req.body,req.authContext!.id)));
router.post('/challenges',authorizeModuleAction('meta-review','update'),rateLimit({windowMs:60000,max:6,standardHeaders:true,legacyHeaders:false}),run(req=>createReviewChallenge(req.body?.platform,req.authContext!.id,scope(req))));
router.get('/operations',run(req=>listReviewOperations(req.authContext!.id,scope(req))));
router.get('/operations/:id',run(req=>getReviewOperation(req.params.id,req.authContext!.id,scope(req))));
router.post('/prepare',authorizeModuleAction('meta-review','create'),requireDeleteForAction,run(req=>prepareReviewAction(req.body,req.authContext!.id,scope(req))));
router.post('/operations/:id/execute',authorizeModuleAction('meta-review','update'),requireDeleteForAction,run(req=>{
  if(req.body?.confirmed!==true||typeof req.body.digest!=='string')throw new MetaApiError(400,'Confirm the saved reviewer preview.');
  return executeReviewAction(req.params.id,req.body.digest,req.authContext!.id,scope(req));
}));
const publicRouter=express.Router();let image:Promise<Buffer>|undefined;
publicRouter.get('/test.jpg',rateLimit({windowMs:60000,max:100,standardHeaders:true,legacyHeaders:false}),async(_req,res)=>{
  try{
    assertReviewOpen(await readMetaReviewConfig());
    image??=sharp({create:{width:1080,height:1080,channels:3,background:'#14233a'}}).composite([{input:Buffer.from('<svg width="1080" height="1080"><rect x="80" y="80" width="920" height="920" rx="40" fill="#1c4066"/><text x="540" y="430" text-anchor="middle" font-family="sans-serif" font-size="72" fill="white">OmniLodge</text><text x="540" y="560" text-anchor="middle" font-family="sans-serif" font-size="42" fill="#86d2ff">App Review</text><text x="540" y="680" text-anchor="middle" font-family="sans-serif" font-size="30" fill="white">Temporary technical test image</text></svg>')}]).jpeg({quality:85}).toBuffer();
    res.set({'Content-Type':'image/jpeg','Cache-Control':'public, max-age=300','X-Content-Type-Options':'nosniff'}).send(await image);
  }catch{image=undefined;res.status(404).end();}
});
export {router as metaReviewRoutes,publicRouter as metaReviewPublicRoutes};
