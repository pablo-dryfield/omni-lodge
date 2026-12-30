import type { Response, NextFunction } from 'express';
import type { AuthenticatedRequest } from '../types/AuthenticatedRequest.js';
import HttpError from '../errors/HttpError.js';
import { getCounterEventRouting, assignCounterEventRoute, releaseCounterEventRoute,getEventOverview,reviewCounterEventPreparation,prepareCounterEventRoutes } from '../services/eventRoutingService.js';
import { requireProductAccess } from '../services/productScopeService.js';
import Booking from '../models/Booking.js';
import {getVerifiedMcpWriteContext} from '../services/mcp/delegation.js';
const id=(value:unknown)=>{const parsed=Number(value);if(!Number.isSafeInteger(parsed)||parsed<1)throw new HttpError(400,'Choose a valid counter and booking.');return parsed;};
export async function readEventOverview(req:AuthenticatedRequest,res:Response,next:NextFunction){try{
  if(typeof req.query.date!=='string'||typeof req.query.productId!=='string'||Object.keys(req.query).some(k=>!['date','productId'].includes(k)))throw new HttpError(400,'Choose an experience date and product.');
  const productId=id(req.query.productId);
  res.setHeader('Cache-Control','private, no-store');res.json(await getEventOverview(req.query.date,productId,async ids=>{for(const scopedId of ids)await requireProductAccess(req,scopedId);}));
}catch(error){next(error);}}
export async function readCounterEventRouting(req:AuthenticatedRequest,res:Response,next:NextFunction){try{const counterId=id(req.params.id);res.json(await getCounterEventRouting(counterId,async ids=>{for(const productId of ids)await requireProductAccess(req,productId);}));}catch(error){next(error);}}
export async function reviewEventPreparation(req:AuthenticatedRequest,res:Response,next:NextFunction){try{res.json(await reviewCounterEventPreparation(id(req.params.id),async ids=>{for(const productId of ids)await requireProductAccess(req,productId);}));}catch(error){next(error);}}
export async function prepareEventRoutes(req:AuthenticatedRequest,res:Response,next:NextFunction){try{
  const body=req.body??{};
  if(Object.keys(body).some(k=>!['expectedSourceHash','reason'].includes(k))||body.expectedSourceHash!==undefined&&(typeof body.expectedSourceHash!=='string'||!/^[a-f0-9]{64}$/.test(body.expectedSourceHash))||body.reason!==undefined&&(typeof body.reason!=='string'||body.reason.trim().length<5||body.reason.length>500))throw new HttpError(400,'Use a valid wristband preparation review and reason.');
  const context=getVerifiedMcpWriteContext(req,'counters.prepare_event_routes');
  if(context&&!body.expectedSourceHash)throw new HttpError(400,'Review the exact wristband preparation first.');
  res.json(await prepareCounterEventRoutes(id(req.params.id),req.authContext!.id,body,async ids=>{for(const productId of ids)await requireProductAccess(req,productId);},context));
}catch(error){next(error);}}
export async function reserveCounterEventRoute(req:AuthenticatedRequest,res:Response,next:NextFunction){
  try{
    const body=req.body??{};
    if(Object.keys(body).some(k=>!['routeKey','expectedRevision','expectedGuests','expectedDeparture','reason','confirmedNoWristbandsIssued'].includes(k)))throw new HttpError(400,'Unexpected routing fields.');
    if(body.confirmedNoWristbandsIssued!==undefined&&typeof body.confirmedNoWristbandsIssued!=='boolean')throw new HttpError(400,'Confirm whether wristbands remain with these guests.');
    if(body.routeKey!==undefined&&(typeof body.routeKey!=='string'||!/^[a-z][a-z0-9_-]{0,63}$/.test(body.routeKey)))throw new HttpError(400,'Choose a valid route.');
    if(body.expectedRevision!==undefined&&(!Number.isSafeInteger(body.expectedRevision)||body.expectedRevision<0))throw new HttpError(400,'Refresh the route revision.');
    if(body.expectedGuests!==undefined&&(!Number.isSafeInteger(body.expectedGuests)||body.expectedGuests<1||typeof body.expectedDeparture!=='string'||!/^([01]\d|2[0-3]):[0-5]\d$/.test(body.expectedDeparture)))throw new HttpError(400,'Refresh the expected guest count and departure.');
    if(body.routeKey!==undefined&&body.expectedRevision===undefined)throw new HttpError(400,'A route reassignment needs its current revision.');
    if(body.reason!==undefined&&typeof body.reason!=='string')throw new HttpError(400,'Enter a route reason.');
    const assertAccess=async(ids:number[])=>{for(const productId of ids)await requireProductAccess(req,productId);};
    const mcpContext=getVerifiedMcpWriteContext(req,'counters.assign_event_route');
    const args=[id(req.params.id),id(req.params.bookingId),req.authContext!.id,body,assertAccess] as const;
    res.json(await (mcpContext?assignCounterEventRoute(...args,mcpContext):assignCounterEventRoute(...args)));
  }catch(error){next(error);}
}
export async function releaseReservedWristbands(req:AuthenticatedRequest,res:Response,next:NextFunction){
  try{
    const body=req.body??{},counterId=id(req.params.id),bookingId=id(req.params.bookingId);
    if(Object.keys(body).some(k=>!['expectedRevision','reason','confirmedNoWristbandsIssued'].includes(k))||body.confirmedNoWristbandsIssued!==true)throw new HttpError(400,'Confirm that no wristbands remain with these guests.');
    const booking=await Booking.findByPk(bookingId,{attributes:['id','productId']});
    if(!booking?.productId)throw new HttpError(404,'Booking product not found.');await requireProductAccess(req,booking.productId);
    const assertAccess=async(ids:number[])=>{for(const productId of ids)await requireProductAccess(req,productId);};
    const mcpContext=getVerifiedMcpWriteContext(req,'counters.release_event_route');
    const args=[counterId,bookingId,req.authContext!.id,body.expectedRevision,body.reason,assertAccess] as const;
    res.json(await (mcpContext?releaseCounterEventRoute(...args,mcpContext):releaseCounterEventRoute(...args)));
  }catch(error){next(error);}
}
