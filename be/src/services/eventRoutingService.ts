import { createHash } from 'node:crypto';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc.js';
import timezone from 'dayjs/plugin/timezone.js';
import { QueryTypes, type Transaction } from 'sequelize';
import sequelize from '../config/database.js';
import { EVENT_ROUTING_KEY, parseEventRoutingRules, type EventRoutingRule } from '../config/eventRoutingConfig.js';
import Counter from '../models/Counter.js';
import Booking from '../models/Booking.js';
import Product from '../models/Product.js';
import HttpError from '../errors/HttpError.js';
import { getConfigValue, refreshConfigCacheKeys } from './configService.js';
import { bookingMatchesCounterDeparture } from './counterDepartureScope.js';
import {counterDepartureTimeZone} from './counterDepartureScope.js';
import { canonicalBookingSql } from './bookings/canonicalBookingScope.js';
import { chooseReservationRoute,protectedDepartureGuests,eventRouteCapacity,type RouteAssignment } from './eventRoutingPolicy.js';
import type {VerifiedMcpWriteContext} from './mcp/delegation.js';
import {resultDigest} from './mcp/canonicalJson.js';
dayjs.extend(utc);dayjs.extend(timezone);

type Source = { id: number; productId: number; experienceDate: string; experienceStartAt: Date | null; guests: number; attended: number; departure: string | null; status: string };
type Saved = { booking_id: string; route_key: string; guests: number; departure: string; colour_name: string; colour_hex: string; revision: number; scope_hash: string; released_at:Date|null };
type AssertEventAccess=(productIds:number[])=>Promise<void>;
const scopeHash=(r:EventRoutingRule)=>createHash('sha256').update(JSON.stringify([r.date,[...r.productIds].sort((a,b)=>a-b),r.timeZone])).digest('hex');
const snapshotDigest=(value:unknown)=>resultDigest(JSON.parse(JSON.stringify(value)));
async function rules(){await refreshConfigCacheKeys([EVENT_ROUTING_KEY]);return parseEventRoutingRules(getConfigValue(EVENT_ROUTING_KEY)??[]).filter(r=>r.enabled);}
async function counterEvent(counterId:number){const counter=await Counter.findByPk(counterId);if(!counter)throw new HttpError(404,'Counter not found.');const rule=(await rules()).find(r=>r.date===counter.date&&r.productIds.includes(Number(counter.productId)));return {counter,rule};}
export async function getCounterEventProductIds(counterId:number){return (await counterEvent(counterId)).rule?.productIds??[];}
async function sources(rule:Pick<EventRoutingRule,'date'|'productIds'|'timeZone'>,transaction?:Transaction,lock=false):Promise<Source[]>{
  const rows=await sequelize.query<Omit<Source,'departure'>>(`SELECT b.id,b.product_id AS "productId",b.experience_date::text AS "experienceDate",b.experience_start_at AS "experienceStartAt",
    GREATEST(COALESCE(b.party_size_total,COALESCE(b.party_size_adults,0)+COALESCE(b.party_size_children,0)),COALESCE(b.attended_total,0))::int AS guests,
    COALESCE(b.attended_total,0)::int AS attended,b.status FROM bookings b
    WHERE b.experience_date=:date AND b.product_id IN(:products) AND ${canonicalBookingSql('b')}
    AND b.status IN('pending','confirmed','amended','completed')
    ORDER BY b.created_at,b.id${lock?' FOR SHARE OF b':''}`,{replacements:{date:rule.date,products:rule.productIds},type:QueryTypes.SELECT,transaction});
  return rows.map(b=>({...b,id:Number(b.id),productId:Number(b.productId),departure:b.experienceStartAt&&dayjs(b.experienceStartAt).tz(rule.timeZone).format('YYYY-MM-DD')===rule.date?dayjs(b.experienceStartAt).tz(rule.timeZone).format('HH:mm'):null})).filter(b=>b.guests>0);
}
export async function getEventOverviewScope(date:string,productId:number){return (await rules()).find(r=>r.date===date&&r.productIds.includes(productId))?.productIds??[productId];}
/** Live counts do not require creating a counter or allocating a wristband. */
export async function getEventOverview(date:string,productId:number,assertAccess?:AssertEventAccess){
  if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!dayjs(date).isValid()||dayjs(date).format('YYYY-MM-DD')!==date)throw new HttpError(400,'Choose a valid experience date.');
  const product=await Product.findByPk(productId,{attributes:['id','storefrontConfig']});if(!product)throw new HttpError(404,'Product not found.');
  const rule=(await rules()).find(r=>r.date===date&&r.productIds.includes(productId));
  await assertAccess?.(rule?.productIds??[productId]);
  await refreshConfigCacheKeys(['COUNTER_DEFAULT_TIMEZONE']);
  const timeZone=rule?.timeZone??counterDepartureTimeZone(product.storefrontConfig as Record<string,unknown>,String(getConfigValue('COUNTER_DEFAULT_TIMEZONE')));
  const bookings=await sources({date,productIds:rule?.productIds??[productId],timeZone}),saved=rule?await assignments(rule):[];
  const departures=[...new Set([...(rule?.departures??[]),...bookings.map(b=>b.departure).filter((d):d is string=>d!==null)])].sort();
  return {date,timeZone,productIds:rule?.productIds??[productId],bookings:bookings.length,guests:bookings.reduce((sum,b)=>sum+b.guests,0),attendedGuests:bookings.reduce((sum,b)=>sum+b.attended,0),
    departures:departures.map(time=>({time,bookings:bookings.filter(b=>b.departure===time).length,guests:bookings.filter(b=>b.departure===time).reduce((sum,b)=>sum+b.guests,0),configured:rule?rule.departures.includes(time):null})),
    unresolved:bookings.filter(b=>!b.departure||rule&&!rule.departures.includes(b.departure)).map(b=>({bookingId:b.id,departure:b.departure,guests:b.guests})),
    routes:rule?.routes.map(r=>({key:r.key,name:r.name,capacity:r.capacity,colours:r.colours,...eventRouteCapacity(rule,bookings,saved,r.key)}))??[],
    departureRoutes:rule?.departureRoutes??{},
    routingConfigured:Boolean(rule),observedAt:new Date().toISOString()};
}
async function assignments(rule:EventRoutingRule,transaction?:Transaction){
  const saved=await sequelize.query<Saved>('SELECT * FROM event_route_assignments WHERE event_id=:event',{replacements:{event:rule.id},type:QueryTypes.SELECT,transaction});
  if(saved.some(a=>a.scope_hash!==scopeHash(rule)))throw new HttpError(409,'This event ID already has wristbands for a different date, product scope or timezone. Use a new event ID.');
  // Never recycle a handed-out wristband because a booking was later cancelled,
  // merged or moved. Capacity is a durable reservation, not a live booking-status sum.
  return saved.filter(a=>!a.released_at).map((a):RouteAssignment=>({bookingId:Number(a.booking_id),routeKey:a.route_key,guests:a.guests,departure:a.departure,colour:{name:a.colour_name,hex:a.colour_hex},revision:a.revision}));
}
export async function getCounterEventRouting(counterId:number,assertAccess?:AssertEventAccess){
  const {counter,rule}=await counterEvent(counterId);if(!rule)return null;
  await assertAccess?.(rule.productIds);
  const bookings=await sources(rule),saved=await assignments(rule);
  return {eventId:rule.id,date:rule.date,timeZone:rule.timeZone,departureRoutes:rule.departureRoutes??{},departures:rule.departures.map(time=>({time,bookings:bookings.filter(b=>b.departure===time).length,guests:bookings.filter(b=>b.departure===time).reduce((s,b)=>s+b.guests,0)})),
    routes:rule.routes.map(r=>({...r,...eventRouteCapacity(rule,bookings,saved,r.key)})),
    unresolved:bookings.filter(b=>!b.departure||!rule.departures.includes(b.departure)).map(b=>({bookingId:b.id,departure:b.departure,guests:b.guests})),
    heldReservations:saved.filter(a=>!bookings.some(b=>b.id===a.bookingId)).map(a=>({...a,routeName:rule.routes.find(r=>r.key===a.routeKey)?.name??a.routeKey})),
    reservations:bookings.filter(b=>bookingMatchesCounterDeparture(counter,b)).map(b=>{const assigned=saved.find(a=>a.bookingId===b.id);return {bookingId:b.id,guests:b.guests,departure:b.departure,assignment:assigned?{...assigned,routeName:rule.routes.find(r=>r.key===assigned.routeKey)?.name??assigned.routeKey}:null,needsReview:!!assigned&&(assigned.guests<b.guests||assigned.departure!==b.departure||!rule.routes.some(r=>r.key===assigned.routeKey))};})};
}

async function routePreparationSource(counter:Counter,rule:EventRoutingRule,transaction:Transaction,lockSources=false){
  const bookings=await sources(rule,transaction,lockSources),saved=await assignments(rule,transaction);
  const selected=bookings.filter(b=>bookingMatchesCounterDeparture(counter,b));
  const planned:Array<ReturnType<typeof chooseReservationRoute>&{bookingId:number}>=[];
  const current=[...saved],needsReview:Array<{bookingId:number;reason:string}>=[];
  let unchanged=0;
  for(const booking of selected){
    const assigned=saved.find(a=>a.bookingId===booking.id);
    if(assigned){
      if(assigned.guests<booking.guests||assigned.departure!==booking.departure||!rule.routes.some(r=>r.key===assigned.routeKey))needsReview.push({bookingId:booking.id,reason:'The booking changed. A manager must review its existing wristbands.'});
      else unchanged++;
      continue;
    }
    try{
      const after=chooseReservationRoute(rule,booking,current,undefined,protectedDepartureGuests(rule,bookings,current,booking.id));
      planned.push({...after,bookingId:booking.id});current.push({...after,bookingId:booking.id,revision:0});
    }catch(error){if(!(error instanceof HttpError))throw error;needsReview.push({bookingId:booking.id,reason:error.message});}
  }
  const sourceHash=snapshotDigest({rule,counter:{id:counter.id,date:counter.date,productId:counter.productId,departureTime:counter.departureTime,status:counter.status,updatedAt:counter.updatedAt},bookings,saved});
  return {sourceHash,counterId:counter.id,eventId:rule.id,planned,unchanged,needsReview};
}

/** Pure source-bound review. Opening this endpoint never reserves wristbands. */
export async function reviewCounterEventPreparation(counterId:number,assertAccess?:AssertEventAccess){
  const {counter,rule}=await counterEvent(counterId);await assertAccess?.(rule?.productIds??(counter.productId?[counter.productId]:[]));
  if(!rule)throw new HttpError(409,'This counter has no event routing rule.');
  return sequelize.transaction({readOnly:true},async transaction=>{
    await sequelize.query('SET TRANSACTION READ ONLY',{transaction});
    return routePreparationSource(counter,rule,transaction);
  });
}

/** The UI explicitly prepares its counter on opening. Durable allocations make
 * the visible card colour stable before check-in, without an extra confirmation. */
export async function prepareCounterEventRoutes(counterId:number,actorId:number,options:{expectedSourceHash?:string;reason?:string}={},assertAccess?:AssertEventAccess,mcpContext?:VerifiedMcpWriteContext){
  const {counter,rule}=await counterEvent(counterId);await assertAccess?.(rule?.productIds??(counter.productId?[counter.productId]:[]));
  if(!rule){if(mcpContext)throw new HttpError(409,'This counter no longer has event routing.');return {counterId,eventId:null,assigned:[],unchanged:0,needsReview:[]};}
  if(!Number.isSafeInteger(actorId)||actorId<1)throw new HttpError(401,'Authentication is required.');
  return sequelize.transaction(async transaction=>{
    if(mcpContext)await (await import('./mcp/businessReceipts.js')).beginMcpBusinessMutation(mcpContext,transaction);
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:event))',{replacements:{event:'event-routing:'+rule.id},transaction});
    const [configuration]=await sequelize.query<{value:string}>('SELECT value FROM config_values WHERE key=:key FOR SHARE',{replacements:{key:EVENT_ROUTING_KEY},type:QueryTypes.SELECT,transaction});
    const currentRule=parseEventRoutingRules(configuration?.value??[]).find(r=>r.id===rule.id&&r.enabled);
    if(!currentRule||snapshotDigest(currentRule)!==snapshotDigest(rule))throw new HttpError(409,'The event routing configuration changed. Refresh the counter.');
    const currentCounter=await Counter.findByPk(counterId,{transaction,lock:transaction.LOCK.SHARE});
    if(!currentCounter||snapshotDigest(currentCounter.toJSON())!==snapshotDigest(counter.toJSON()))throw new HttpError(409,'The counter changed. Refresh before preparing wristbands.');
    const review=await routePreparationSource(currentCounter,currentRule,transaction,true);
    if(options.expectedSourceHash!==undefined&&options.expectedSourceHash!==review.sourceHash)throw new HttpError(409,'The bookings or wristbands changed. Review the current allocation again.');
    const assigned=[];
    for(const plan of review.planned){
      const after=await reserveEventRoute(currentRule,plan.bookingId,actorId,{counter:currentCounter,expectedRevision:0,expectedGuests:plan.guests,expectedDeparture:plan.departure,reason:options.reason??'Wristbands preassigned when opening reservation check',transaction});
      if(snapshotDigest({routeKey:after.routeKey,guests:after.guests,departure:after.departure,colour:after.colour})!==snapshotDigest({routeKey:plan.routeKey,guests:plan.guests,departure:plan.departure,colour:plan.colour}))throw new HttpError(409,'The allocation source changed. Review the current wristbands.');
      assigned.push(after);
    }
    const result={counterId,eventId:rule.id,assigned,unchanged:review.unchanged,needsReview:review.needsReview};
    if(mcpContext)await (await import('./mcp/businessReceipts.js')).recordMcpBusinessReceipt(mcpContext,{status:200,data:result},transaction);
    return result;
  });
}
export async function reserveEventRoute(rule:EventRoutingRule,bookingId:number,actorId:number,options:{counter?:Counter;routeKey?:string;expectedRevision?:number;expectedGuests?:number;expectedDeparture?:string;reason?:string;confirmedNoWristbandsIssued?:boolean;transaction?:Transaction}={}){
  parseEventRoutingRules([rule]);
  if(!Number.isSafeInteger(actorId)||actorId<1)throw new HttpError(401,'Authentication is required.');
  const run=async(transaction:Transaction)=>{
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:event))',{replacements:{event:'event-routing:'+rule.id},transaction});
    const bookings=await sources(rule,transaction),booking=bookings.find(b=>b.id===bookingId);
    if(!booking)throw new HttpError(409,'This reservation is cancelled, merged, has no guests or is outside this event.');
    if(options.expectedGuests!==undefined&&(options.expectedGuests!==booking.guests||options.expectedDeparture!==booking.departure))throw new HttpError(409,'The booking guests or departure changed. Review the wristbands again.');
    if(options.counter&&!bookingMatchesCounterDeparture(options.counter,booking))throw new HttpError(409,'This reservation belongs to a different counter departure.');
    const saved=await assignments(rule,transaction),before=saved.find(a=>a.bookingId===bookingId);
    if(options.expectedRevision!==undefined&&options.expectedRevision!==(before?.revision??0))throw new HttpError(409,'The route assignment changed. Refresh before reassigning.');
    if(options.routeKey&&(!options.reason||options.reason.trim().length<5))throw new HttpError(400,'Explain the route reassignment (5–500 characters).');
    if(options.reason&&options.reason.length>500)throw new HttpError(400,'The route reason is too long.');
    const after=chooseReservationRoute(rule,booking,saved,options.routeKey,protectedDepartureGuests(rule,bookings,saved,bookingId));
    if(before&&(before.routeKey!==after.routeKey||before.departure!==after.departure)&&options.confirmedNoWristbandsIssued!==true)throw new HttpError(400,'Confirm that no wristbands remain with these guests before changing their route or departure.');
    if(before&&JSON.stringify([before.routeKey,before.guests,before.departure,before.colour])===JSON.stringify([after.routeKey,after.guests,after.departure,after.colour]))return {...before,routeName:rule.routes.find(r=>r.key===before.routeKey)!.name};
    const [persisted]=await sequelize.query<{revision:number}>('SELECT revision FROM event_route_assignments WHERE event_id=:event AND booking_id=:booking',{replacements:{event:rule.id,booking:bookingId},type:QueryTypes.SELECT,transaction});
    const revision=(persisted?.revision??0)+1;
    await sequelize.query(`INSERT INTO event_route_assignments(event_id,booking_id,route_key,guests,departure,colour_name,colour_hex,scope_hash,revision,assigned_by)
      VALUES(:event,:booking,:route,:guests,:departure,:colourName,:colourHex,:scope,:revision,:actor)
      ON CONFLICT(event_id,booking_id) DO UPDATE SET route_key=EXCLUDED.route_key,guests=EXCLUDED.guests,departure=EXCLUDED.departure,colour_name=EXCLUDED.colour_name,colour_hex=EXCLUDED.colour_hex,scope_hash=EXCLUDED.scope_hash,revision=EXCLUDED.revision,released_at=NULL,assigned_by=EXCLUDED.assigned_by,updated_at=now()`,
      {replacements:{event:rule.id,booking:bookingId,route:after.routeKey,guests:after.guests,departure:after.departure,colourName:after.colour.name,colourHex:after.colour.hex,scope:scopeHash(rule),revision,actor:actorId},transaction});
    await sequelize.query(`INSERT INTO event_route_assignment_history(event_id,booking_id,before_value,after_value,actor_id,reason) VALUES(:event,:booking,CAST(:before AS jsonb),CAST(:after AS jsonb),:actor,:reason)`,{replacements:{event:rule.id,booking:bookingId,before:before?JSON.stringify(before):null,after:JSON.stringify({...after,revision}),actor:actorId,reason:options.reason?.trim()??'Reservation route reserved for check-in'},transaction});
    return {bookingId,...after,revision,routeName:rule.routes.find(r=>r.key===after.routeKey)!.name};
  };
  return options.transaction?run(options.transaction):sequelize.transaction(run);
}
export async function assignCounterEventRoute(counterId:number,bookingId:number,actorId:number,options:{routeKey?:string;expectedRevision?:number;expectedGuests?:number;expectedDeparture?:string;reason?:string;confirmedNoWristbandsIssued?:boolean}={},assertAccess?:AssertEventAccess,mcpContext?:VerifiedMcpWriteContext){
  const {counter,rule}=await counterEvent(counterId);await assertAccess?.(rule?.productIds??(counter.productId?[counter.productId]:[]));
  if(!mcpContext)return rule?reserveEventRoute(rule,bookingId,actorId,{...options,counter}):null;
  if(!rule)throw new HttpError(409,'This counter no longer has event routing.');
  const {beginMcpBusinessMutation,recordMcpBusinessReceipt}=await import('./mcp/businessReceipts.js');
  return sequelize.transaction(async transaction=>{
    await beginMcpBusinessMutation(mcpContext,transaction);
    const outcome=await reserveEventRoute(rule,bookingId,actorId,{...options,counter,transaction});
    await recordMcpBusinessReceipt(mcpContext,{status:200,data:outcome},transaction);
    return outcome;
  });
}
export async function releaseCounterEventRoute(counterId:number,bookingId:number,actorId:number,expectedRevision:number,reason:string,assertAccess?:AssertEventAccess,mcpContext?:VerifiedMcpWriteContext){
  const {rule}=await counterEvent(counterId);if(!rule)throw new HttpError(409,'This counter has no event routing rule.');
  await assertAccess?.(rule.productIds);
  if(!Number.isSafeInteger(expectedRevision)||expectedRevision<1||typeof reason!=='string'||reason.trim().length<5||reason.length>500)throw new HttpError(400,'Enter the current assignment revision and a release reason (5–500 characters).');
  return sequelize.transaction(async transaction=>{
    if(mcpContext)await (await import('./mcp/businessReceipts.js')).beginMcpBusinessMutation(mcpContext,transaction);
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:event))',{replacements:{event:'event-routing:'+rule.id},transaction});
    const before=(await assignments(rule,transaction)).find(a=>a.bookingId===bookingId);
    if(!before)throw new HttpError(409,'The wristband reservation was already released. Refresh this counter.');
    if(before.revision!==expectedRevision)throw new HttpError(409,'The wristband assignment changed. Refresh before releasing it.');
    const [booking]=await sequelize.query<{attended_total:number}>('SELECT attended_total FROM bookings WHERE id=:id FOR UPDATE',{replacements:{id:bookingId},type:QueryTypes.SELECT,transaction});
    if(!booking||Number(booking.attended_total)>0)throw new HttpError(409,'Checked-in guests still hold these wristbands. Resolve attendance and collect all wristbands before releasing capacity.');
    const after={released:true,revision:before.revision+1};
    await sequelize.query('UPDATE event_route_assignments SET released_at=now(),revision=:revision,updated_at=now(),assigned_by=:actor WHERE event_id=:event AND booking_id=:booking',{replacements:{revision:after.revision,actor:actorId,event:rule.id,booking:bookingId},transaction});
    await sequelize.query('INSERT INTO event_route_assignment_history(event_id,booking_id,before_value,after_value,actor_id,reason) VALUES(:event,:booking,CAST(:before AS jsonb),CAST(:after AS jsonb),:actor,:reason)',{replacements:{event:rule.id,booking:bookingId,before:JSON.stringify(before),after:JSON.stringify(after),actor:actorId,reason:reason.trim()},transaction});
    if(mcpContext)await (await import('./mcp/businessReceipts.js')).recordMcpBusinessReceipt(mcpContext,{status:200,data:after},transaction);
    return after;
  });
}
/** Attendance changes use this same capacity gate, including callers outside the counter UI. */
export async function ensureBookingEventRoute(bookingId:number,actorId:number){
  const enabled=await rules();if(!enabled.length)return null;
  const [booking]=await sequelize.query<{experience_date:string;product_id:number}>('SELECT experience_date::text,product_id FROM bookings WHERE id=:id',{replacements:{id:bookingId},type:QueryTypes.SELECT});
  const rule=booking&&enabled.find(r=>r.date===booking.experience_date&&r.productIds.includes(booking.product_id));
  return rule?reserveEventRoute(rule,bookingId,actorId):null;
}
/** Hold the shared event lock through the attendance save. A release cannot
 * recycle capacity between route verification and the actual check-in. */
export async function saveBookingAttendanceWithRoute(booking:Booking,actorId:number,wristbandRevision:unknown){
  if(wristbandRevision!==undefined&&(!Number.isSafeInteger(wristbandRevision)||Number(wristbandRevision)<1))throw new HttpError(400,'Use a valid wristband assignment revision.');
  const rule=(await rules()).find(r=>r.date===booking.experienceDate&&r.productIds.includes(Number(booking.productId)));
  if(!rule){await booking.save();return;}
  if(!Number.isSafeInteger(actorId)||actorId<1)throw new HttpError(401,'Authentication is required.');
  await sequelize.transaction(async transaction=>{
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:event))',{replacements:{event:'event-routing:'+rule.id},transaction});
    const fields=['status','productId','experienceDate','experienceStartAt','partySizeTotal','partySizeAdults','partySizeChildren','attendedTotal','updatedAt'] as const;
    const current=await Booking.findByPk(booking.id,{attributes:['id',...fields],transaction,lock:transaction.LOCK.UPDATE});
    if(!current)throw new HttpError(404,'Booking not found.');
    const comparable=(v:unknown)=>v instanceof Date?v.toISOString():v;
    for(const field of fields){const previous=booking.previous(field);const expected=previous===undefined?booking.getDataValue(field):previous;if(comparable(current.getDataValue(field))!==comparable(expected))throw new HttpError(409,'This booking changed. Refresh its reservation before saving check-in.');}
    if(Number(booking.attendedTotal)>0){
      const saved=(await assignments(rule,transaction)).find(a=>a.bookingId===Number(booking.id));
      if(!saved||saved.revision!==wristbandRevision)throw new HttpError(409,'The wristband assignment changed or is missing. Check the reservation and its colour again.');
      await reserveEventRoute(rule,Number(booking.id),actorId,{expectedRevision:saved.revision,transaction});
    }
    await booking.save({transaction});
  });
}
