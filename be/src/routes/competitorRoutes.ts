import { Router } from 'express';
import authMiddleware from '../middleware/authMiddleware.js';
import { authorizeModuleAction, requireRoles } from '../middleware/authorizationMiddleware.js';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import { competitorOverview, queueCompetitorChecks, recordCompetitorObservation, validateCompetitorPlatforms } from '../services/competitorReviewService.js';
import { updateConfigValue } from '../services/configService.js';
import { COMPETITOR_CONFIG_KEY } from '../config/competitorReviewConfig.js';

const router=Router();
router.use(authMiddleware,requireRoles(['admin','administrator','owner','manager']),authorizeModuleAction('competitor-reviews','view'));
router.get('/',async(req,res,next)=>{
  const days=Number(req.query.days??30);
  if(![7,30,90,365].includes(days)){res.status(400).json({error:'Choose a 7, 30, 90 or 365 day period.'});return;}
  // Use the shared monitored error response so support receives a traceable reference.
  try{res.json(await competitorOverview(days));}catch(error){next(error);}
});
router.post('/check',async(req:AuthenticatedRequest,res)=>{
  const sourceKey=req.body?.sourceKey;
  if(sourceKey!==undefined&&(typeof sourceKey!=='string'||!/^([a-f0-9]{64})$/.test(sourceKey))){res.status(400).json({error:'Choose a valid listing to retry.'});return;}
  const started=queueCompetitorChecks(req.authContext!.id,false,sourceKey);
  res.status(202).json({started,message:started?'Listing checks started.':'Checks are already running.'});
});
router.put('/configuration',requireRoles(['admin','administrator','owner']),authorizeModuleAction('competitor-reviews','update'),async(req:AuthenticatedRequest,res)=>{
  try{
    if(typeof req.body?.reason!=='string'||req.body.reason.trim().length<5||req.body.reason.length>1000)throw new Error('Explain the configuration change (5–1000 characters).');
    const config=await validateCompetitorPlatforms(req.body.config);
    await updateConfigValue({key:COMPETITOR_CONFIG_KEY,value:config,actorId:req.authContext!.id,reason:req.body.reason.trim()});
    res.json({config});
  }catch(error){res.status(400).json({error:error instanceof Error?error.message:'Invalid configuration.'});}
});
router.post('/observations',requireRoles(['admin','administrator','owner']),authorizeModuleAction('competitor-reviews','create'),async(req:AuthenticatedRequest,res)=>{
  try{await recordCompetitorObservation(String(req.body?.sourceKey??''),req.body,req.authContext!.id);res.status(201).json({saved:true});}
  catch(error){res.status(400).json({error:error instanceof Error?error.message:'Invalid observation.'});}
});
export default router;
