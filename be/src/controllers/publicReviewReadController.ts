import type {Request,Response} from 'express';
import {readOwnPublicReviews} from '../services/publicReviewReadService.js';
const read=(provider:'civitatis'|'freetour')=>async(_req:Request,res:Response)=>{
  try{res.json(await readOwnPublicReviews(provider));}
  catch(error){res.status(502).json({error:error instanceof Error?error.message:'Public reviews could not be read.'});}
};
export const readCivitatisPublicReviews=read('civitatis');
export const readFreeTourPublicReviews=read('freetour');
