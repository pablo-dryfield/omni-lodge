import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';
import {callMcpApi} from './gateway.js';
import {calendarDate,localTime,positiveId,type Capability} from './contracts.js';

const input=z.strictObject({date:calendarDate.refine(value=>!value.startsWith('0000-'),'Use a PostgreSQL-compatible calendar year.'),productId:positiveId,departureTime:localTime,userId:positiveId,notes:z.string().max(2000).nullable().optional(),reason:z.string().trim().min(5).max(500)});
const output=z.strictObject({created:z.boolean(),counter:z.strictObject({id:positiveId,date:calendarDate,userId:positiveId,productId:positiveId,departureTime:localTime,departureTimeZone:z.string(),status:z.enum(['draft','platforms','reservations','final']),notes:z.string().nullable()}),manager:z.strictObject({id:positiveId,name:z.string()}),product:z.strictObject({id:positiveId,name:z.string()})});

export const counterCreationCapabilities:Capability[]=[{
  name:'counters.create_or_load',version:1,module:'Counters',risk:'high-impact',recovery:'transactional-database-receipt-v1',
  permission:'Existing Counters page and normal counter product/actor API boundaries; active approved target account',
  description:'Review and create one exact departure counter, or open the same manager’s existing counter without changing it. Uses configured and canonical booking departure choices, timezone and daily-counter overlap rules. Requires an explicit product/date/time/manager. Does not change attendance, assign guides/wristbands, finalize a counter, submit a Night Report or waive tasks. Existing counter status and notes stay unchanged.',
  backend:'POST /api/counters',input,output,
  intent:raw=>{const p=input.parse(raw);return {date:p.date,productId:p.productId,departureTime:p.departureTime,userId:p.userId};},
  preview:async(accessToken,raw)=>{
    const p=input.parse(raw),{reason,...selection}=p;
    const response=await callMcpApi(accessToken,{capability:'counters.create_or_load',method:'POST',path:'/api/counters/creation-preview',body:selection,write:false});
    if(response.status>=400)throw new HttpError(response.status,'This counter setup could not be reviewed. Check its date, product, departure, target manager, timezone and existing counters.');
    const review=response.data as {sourceHash:string;mode:'create'|'load';before:unknown;target:Record<string,unknown>;departures:unknown};
    if(!review||!/^[a-f0-9]{64}$/.test(review.sourceHash)||!['create','load'].includes(review.mode)||!review.target)throw new HttpError(503,'The counter setup source revision is unavailable.');
    return {summary:`${review.mode==='create'?'Create':'Open'} counter: ${p.date} ${p.departureTime}`,before:review.before,change:{mode:review.mode,...review.target,reason,availableDepartures:review.departures},guard:review.sourceHash,
      effects:[review.mode==='create'?'Creates one draft counter for the reviewed product, date, departure, timezone and manager.':'The existing counter is returned without changing its manager, status, departure or notes. Requested new notes are ignored when opening an existing counter.','Daily counters cannot overlap departure counters. Another manager’s existing counter is refused.','Does not check in guests, assign staff/wristbands, finalize attendance, submit a Night Report or waive tasks.','Manager/product/departure/counter sources are checked again inside the business transaction. An atomic receipt supports recovery without creating another counter.'],
      request:{capability:'counters.create_or_load',method:'POST',path:'/api/counters?format=registry',body:{...p,expectedSourceHash:review.sourceHash},write:true}};
  },
}];
