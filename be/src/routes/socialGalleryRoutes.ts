import express,{type Request,type Response,type NextFunction} from 'express';
import rateLimit from 'express-rate-limit';
import {createHash} from 'node:crypto';
import authMiddleware from '../middleware/authMiddleware.js';
import {authorizeModuleAction} from '../middleware/authorizationMiddleware.js';
import type {AuthenticatedRequest} from '../types/AuthenticatedRequest.js';
import Product from '../models/Product.js';
import {readSocialGalleryConfig} from '../config/socialGalleryConfig.js';
import {SocialGalleryError} from '../services/socialGalleryPolicy.js';
import {archiveGalleryFeed,changeGalleryMedia,changeGallerySelection,editGalleryItem,listGalleryFeeds,listGalleryMedia,readGalleryEmbed,readGalleryFeed,saveGalleryFeed,type GalleryMediaFilters} from '../services/socialGalleryService.js';
import {checkGalleryConnection,getGalleryStatus,requestGallerySync} from '../services/socialGallerySyncService.js';
import {kickSocialGallerySync} from '../jobs/socialGallery.cron.js';
import logger from '../utils/logger.js';

const admin=express.Router(),publicRouter=express.Router();
const actor=(req:AuthenticatedRequest)=>req.authContext?.id??null;
const run=(fn:(req:AuthenticatedRequest,res:Response)=>Promise<unknown>)=>async(req:AuthenticatedRequest,res:Response):Promise<void>=>{
  try{await fn(req,res);}catch(error){
    res.setHeader('Cache-Control','no-store');
    if(error instanceof SocialGalleryError){res.status(error.status).json({message:error.message});return;}
    logger.error('[social-gallery] Request failed; inspect server diagnostics.');res.status(500).json({message:'Unable to complete this gallery request.'});
  }
};
const view=authorizeModuleAction('social-gallery','view'),create=authorizeModuleAction('social-gallery','create'),update=authorizeModuleAction('social-gallery','update'),remove=authorizeModuleAction('social-gallery','delete');
function cursor(req:Request):string|undefined{if(req.query.cursor===undefined)return undefined;if(typeof req.query.cursor!=='string')throw new SocialGalleryError(400,'Invalid gallery cursor.');return req.query.cursor;}
function filters(req:Request):GalleryMediaFilters{
  const q=req.query;const text=(k:string)=>{if(q[k]===undefined)return undefined;if(typeof q[k]!=='string')throw new SocialGalleryError(400,'Invalid gallery filters.');return q[k] as string;};
  const number=(k:string)=>{const v=text(k);if(v===undefined)return undefined;if(!/^\d{1,6}$/.test(v))throw new SocialGalleryError(400,'Invalid gallery pagination.');return Number(v);};
  return {search:text('search'),kind:text('kind'),visibility:text('visibility'),availability:text('availability'),productId:number('productId'),tag:text('tag'),feedSlug:text('feedSlug'),selection:text('selection'),sort:text('sort'),direction:text('direction'),page:number('page'),limit:number('limit')};
}
admin.use(authMiddleware,(_req,res,next)=>{res.setHeader('Cache-Control','private, no-store');next();});
admin.get('/status',view,run(async(_req,res)=>res.json(await getGalleryStatus())));
admin.get('/activities',view,run(async(_req,res)=>res.json({items:await Product.findAll({attributes:['id','name'],order:[['name','ASC']]})})));
admin.post('/connection/check',update,run(async(req,res)=>res.json(await checkGalleryConnection(actor(req)))));
admin.post('/sync',update,run(async(req,res)=>{await requestGallerySync(actor(req));kickSocialGallerySync(actor(req));res.status(202).json({queued:true});}));
admin.get('/feeds',view,run(async(_req,res)=>res.json({items:await listGalleryFeeds()})));
admin.post('/feeds',create,run(async(req,res)=>res.status(201).json(await saveGalleryFeed(null,req.body,actor(req)))));
admin.patch('/feeds/:slug',update,run(async(req,res)=>res.json(await saveGalleryFeed(req.params.slug,req.body,actor(req)))));
admin.delete('/feeds/:slug',remove,run(async(req,res)=>{await archiveGalleryFeed(req.params.slug,req.body?.expectedUpdatedAt,actor(req));res.status(204).end();}));
admin.get('/media',view,run(async(req,res)=>res.json(await listGalleryMedia(filters(req)))));
admin.get('/selection',view,run(async(req,res)=>res.json(await listGalleryMedia(filters(req),true))));
admin.patch('/media',update,run(async(req,res)=>res.json(await changeGalleryMedia(req.body,actor(req)))));
admin.post('/feeds/:slug/selection',update,run(async(req,res)=>res.json(await changeGallerySelection(req.params.slug,req.body,actor(req)))));
admin.patch('/feeds/:slug/items/:id',update,run(async(req,res)=>res.json(await editGalleryItem(req.params.slug,req.params.id,req.body,actor(req)))));
admin.get('/feeds/:slug/preview',view,run(async(req,res)=>res.json(await readGalleryFeed(req.params.slug,{preview:true,limit:filters(req).limit,cursor:cursor(req)}))));
admin.get('/feeds/:slug/items/:id/embed',view,run(async(req,res)=>res.json(await readGalleryEmbed(req.params.slug,req.params.id,true))));

export const socialGalleryPublicCors=async(req:Request,res:Response,next:NextFunction):Promise<void>=>{
  try{
    const c=await readSocialGalleryConfig();res.removeHeader('Access-Control-Allow-Credentials');res.removeHeader('Access-Control-Allow-Origin');res.vary('Origin');
    const origin=req.get('Origin');if(origin&&c.publicOrigins.includes(origin)){res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');res.setHeader('Access-Control-Allow-Headers','If-None-Match');res.setHeader('Access-Control-Expose-Headers','ETag');}
    if(req.method==='OPTIONS'){res.status(origin&&!c.publicOrigins.includes(origin)?403:204).end();return;}next();
  }catch{res.status(503).json({message:'Gallery is temporarily unavailable.'});}
};
publicRouter.use(rateLimit({windowMs:60000,max:120,standardHeaders:true,legacyHeaders:false,message:{message:'Too many gallery requests. Please retry shortly.'}}),socialGalleryPublicCors);
publicRouter.get('/:slug',run(async(req,res)=>{
  const data=await readGalleryFeed(req.params.slug,{limit:filters(req).limit,cursor:cursor(req)});
  const etag=`"${createHash('sha256').update(JSON.stringify(data)).digest('hex')}"`;
  res.setHeader('ETag',etag);res.setHeader('Cache-Control',`public, max-age=${data.cacheSeconds}, must-revalidate`);
  if(req.get('If-None-Match')===etag){res.status(304).end();return;}
  const {cacheSeconds,...payload}=data;res.json(payload);
}));
publicRouter.get('/:slug/items/:id/embed',run(async(req,res)=>{res.setHeader('Cache-Control','public, max-age=60, must-revalidate');res.json(await readGalleryEmbed(req.params.slug,req.params.id));}));
export {admin as socialGalleryAdminRoutes,publicRouter as socialGalleryPublicRoutes};
