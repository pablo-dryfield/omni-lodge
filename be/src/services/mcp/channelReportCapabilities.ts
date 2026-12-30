import {z} from 'zod';
import {read,query,calendarDate,positiveId,type Capability} from './contracts.js';

const day=calendarDate.refine(value=>!value.startsWith('0000-'),'Use a PostgreSQL-compatible calendar year.');
const rangeFields={startDate:day,endDate:day};
const range=z.strictObject(rangeFields).refine(p=>p.endDate>=p.startDate,'endDate must be on or after startDate.');
const detail=z.strictObject({...rangeFields,channelId:positiveId.optional(),productId:positiveId.nullable().optional(),
  metric:z.enum(['normal','nonShow','addon','addonNonShow','total']),addonKey:z.string().trim().min(1).max(200).optional(),
}).refine(p=>p.endDate>=p.startDate,'endDate must be on or after startDate.')
  .refine(p=>['addon','addonNonShow'].includes(p.metric)?p.addonKey!==undefined:p.addonKey===undefined,'Use addonKey only with an add-on metric.');
const access={module:'Channel Numbers',pageAnyOf:['channel-numbers'],permission:'Existing Channel Numbers page and company-wide API account/product boundaries'};

export const channelReportCapabilities:Capability[]=[
  read({...access,name:'channel_numbers.summary',description:'Read the existing Channel Numbers summary for an explicit inclusive experience-date range, including normal guests, no-shows, people-count add-ons, other extras and cash balances by currency. All products are returned with their metadata; this does not filter to one product or reconcile counters.',
    backend:'GET /api/channelNumbers/summary',input:range,path:p=>query('/api/channelNumbers/summary',p)}),
  read({...access,name:'channel_numbers.report',description:'Read Channel Numbers summary plus the existing full-year platform-trend source. Summary uses the requested inclusive experience dates; trend contains the entire end-date year and previous year, not just that selected period. Finance form-option catalogs are omitted. No counter, collection, ledger or snapshot is written.',
    backend:'GET /api/channelNumbers/bootstrap',input:range,path:p=>query('/api/channelNumbers/bootstrap',p),
    projectRead:data=>{const parsed=z.object({summary:z.json(),trend:z.json()}).parse(data);return {summary:parsed.summary,trend:parsed.trend};}}),
  read({...access,name:'channel_numbers.details',description:'Read the counter/date rows behind a Channel Numbers metric, optionally selecting a channel and product. Null productId explicitly selects unassigned-product rows; omitting it keeps all products. Add-on metrics require their returned metadata key. Normal/no-show/total retain the existing service rules. Does not change attendance, allocations or cash collections.',
    backend:'GET /api/channelNumbers/details',input:detail,path:p=>query('/api/channelNumbers/details',{...p,productId:p.productId===null?'null':p.productId})}),
];
