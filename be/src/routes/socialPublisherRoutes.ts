import {Router,type Response} from 'express';
import rateLimit from 'express-rate-limit';
import authMiddleware from '../middleware/authMiddleware.js';
import type {AuthenticatedRequest} from '../types/AuthenticatedRequest.js';
import HttpError from '../errors/HttpError.js';
import {MetaApiError} from '../services/metaApiPolicy.js';
import {assertPublisherAccess,publisherStatus,listPublications,listPublicationQueue,getPublication,preparePublication,approvePublication,cancelPublication,reviewUncertainPublication,publicationMedia} from '../services/socialPublisherService.js';
import {publicationInsights} from '../services/socialPublisherInsights.js';
import logger from '../utils/logger.js';

const fail=(res:Response,error:unknown)=>{
  if(res.headersSent)return;
  if(error instanceof HttpError||error instanceof MetaApiError){res.status(error.status).json({message:error.message});return;}
  if(error instanceof Error&&error.name==='SequelizeUniqueConstraintError'){res.status(409).json({message:'This idea already has an active or published publication for this platform. Open its saved result.'});return;}
  logger.warn('[social-publisher] Request failed; private files, provider payloads and credentials omitted.');
  res.status(500).json({message:'Unable to complete the publication request. Its saved outcome is available in publishing history.'});
};
const run=(fn:(req:AuthenticatedRequest,res:Response)=>Promise<unknown>)=>async(req:AuthenticatedRequest,res:Response)=>{try{await fn(req,res);}catch(error){fail(res,error);}};
async function serveFile(req:AuthenticatedRequest,res:Response,key?:string){
  const file=await publicationMedia(req.params.id,Number(req.params.index),key);
  const cleanup=()=>{void file.dispose().catch(()=>logger.warn('[social-publisher] Temporary media cleanup needs attention.'));};
  res.once('finish',cleanup);res.once('close',cleanup);
  res.setHeader('Cache-Control','private, no-store');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; sandbox");res.type(file.snapshot.mime);
  res.sendFile(file.path,{acceptRanges:true,cacheControl:false},error=>{cleanup();if(error)fail(res,error);});
}
export const socialPublisherPublicRoutes=Router();
socialPublisherPublicRoutes.use(rateLimit({windowMs:60000,max:60,standardHeaders:true,legacyHeaders:false}));
socialPublisherPublicRoutes.get('/:id/:index/:key',run(async(req,res)=>{
  if(!/^[a-f0-9]{64}$/.test(req.params.key??''))throw new HttpError(404,'Publication media unavailable.');
  await serveFile(req,res,req.params.key);
}));

export const socialPublisherRoutes=Router();
socialPublisherRoutes.use(authMiddleware,(_req,res,next)=>{res.setHeader('Cache-Control','private, no-store');next();});
socialPublisherRoutes.get('/status',run(async(req,res)=>res.json(await publisherStatus(req))));
socialPublisherRoutes.get('/',run(async(req,res)=>res.json(await listPublicationQueue(req,req.query))));
socialPublisherRoutes.get('/content/:contentId',run(async(req,res)=>res.json(await listPublications(req,Number(req.params.contentId)))));
socialPublisherRoutes.post('/content/:contentId/preview',run(async(req,res)=>res.status(201).json(await preparePublication(req,Number(req.params.contentId),req.body))));
socialPublisherRoutes.get('/:id',run(async(req,res)=>res.json(await getPublication(req,req.params.id))));
socialPublisherRoutes.post('/:id/approve',run(async(req,res)=>res.json(await approvePublication(req,req.params.id,req.body.digest,req.body.confirmed))));
socialPublisherRoutes.post('/:id/cancel',run(async(req,res)=>res.json(await cancelPublication(req,req.params.id,req.body.reason))));
socialPublisherRoutes.post('/:id/review',run(async(req,res)=>res.json(await reviewUncertainPublication(req,req.params.id,req.body.reason,req.body.confirmed))));
socialPublisherRoutes.get('/:id/files/:index',run(async(req,res)=>{await assertPublisherAccess(req);await serveFile(req,res);}));
socialPublisherRoutes.get('/:id/insights',run(async(req,res)=>res.json(await publicationInsights(req,req.params.id))));
socialPublisherRoutes.post('/:id/insights/refresh',run(async(req,res)=>res.json(await publicationInsights(req,req.params.id,true))));
