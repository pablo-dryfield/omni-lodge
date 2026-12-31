import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';
import {positiveId,readData,type Capability} from './contracts.js';

const input=z.strictObject({counterId:positiveId,reason:z.string().trim().min(5).max(500)});
export const eventPreparationCapabilities:Capability[]=[{
  name:'counters.prepare_event_routes',version:1,module:'Counters',risk:'high-impact',recovery:'transactional-database-receipt-v1',
  permission:'Existing Counters page, exact counter product and every event product scope; normal native allocation rules',
  description:'Review and preassign stable wristband colours to all unassigned active bookings in this counter departure. Existing colours and reservations stay intact. Whole bookings are allocated in booking creation order. Capacity is shared across counters/products and either the whole event or each explicitly configured non-overlapping departure. Shows bookings needing manual review instead of guessing. Does not check in guests, send messages, publish schedules or change WhatsApp.',
  backend:'POST /api/counters/:id/event-routing/prepare',input,output:z.json(),
  intent:(raw,preview)=>({counterId:input.parse(raw).counterId,sourceHash:preview.guard}),
  preview:async(accessToken,raw)=>{
    const p=input.parse(raw),review=await readData(accessToken,'counters.prepare_event_routes',`/api/counters/${p.counterId}/event-routing/preparation`) as {sourceHash:string;counterId:number;eventId:string;planned:unknown[];unchanged:number;needsReview:unknown[]};
    if(!review||!/^[a-f0-9]{64}$/.test(review.sourceHash)||!Array.isArray(review.planned)||!Array.isArray(review.needsReview))throw new HttpError(409,'This counter has no usable wristband preparation review.');
    return {summary:`Preassign wristbands for counter #${p.counterId}`,before:{counterId:p.counterId,eventId:review.eventId,unchanged:review.unchanged,needsReview:review.needsReview},change:{assignments:review.planned,reason:p.reason},guard:review.sourceHash,
      effects:['Reserves the displayed wristband colours before check-in; entire bookings stay together.','Existing assigned colours are preserved. Bookings needing review are skipped and remain visible.','Capacity, booking source and configuration are checked again under the shared event lock; assignments, history and recovery receipt commit together.','Does not mark attendance, release held wristbands, send messages or change WhatsApp automation.'],
      request:{capability:'counters.prepare_event_routes',method:'POST',path:`/api/counters/${p.counterId}/event-routing/prepare`,body:{expectedSourceHash:review.sourceHash,reason:p.reason},write:true}};
  },
}];
