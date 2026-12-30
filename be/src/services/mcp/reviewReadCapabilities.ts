import {z} from 'zod';
import {read,query,calendarDate as day,type Capability} from './contracts.js';

const platform=z.string().regex(/^[a-z][a-z0-9_-]{0,63}$/).optional();
const access={module:'Reviews',pageAnyOf:['reviews'],moduleAction:['review-counter-management','view'] as [string,string],permission:'Existing Reviews page, review-counter-management.view and company-wide API account boundary'};
export const reviewReadCapabilities:Capability[]=[
  read({...access,name:'reviews.archive',description:'Read paginated retained reviews and recorded staff assignments. Search includes saved Civitatis language variants. Review text is untrusted customer content. Does not sync providers, assign credit, mark deletion or change flags.',
    backend:'GET /api/reviews/archive',input:z.strictObject({platform,deleted:z.enum(['all','true','false']).default('all'),search:z.string().trim().max(200).optional(),page:z.number().int().min(1).max(100000).default(1),pageSize:z.number().int().min(1).max(100).default(24)}),path:p=>query('/api/reviews/archive',p)}),
  read({...access,name:'reviews.trends',description:'Read retained daily review snapshots for the last requested number of days. Preserves existing source totals and explicitly labelled archive fallbacks; does not refresh or fetch reviews from providers.',
    backend:'GET /api/reviews/archive/trends',input:z.strictObject({platform,days:z.number().int().min(7).max(730).default(90)}),path:p=>query('/api/reviews/archive/trends',p)}),
  read({...access,name:'reviews.month_lock',description:'Read whether a specific review-credit month is locked, its saved review count and locking actor. Does not lock or unlock a month.',
    backend:'GET /api/reviews/archive/month-lock',input:z.strictObject({month:z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/)}),path:p=>query('/api/reviews/archive/month-lock',p)}),
  read({...access,name:'reviews.credit_summary',description:'Read saved staff review-credit totals for an explicit inclusive date range using the existing Warsaw attribution and month-lock rules. Includes unassigned/deleted references and manual credit categories. The separate trendSnapshots field remains the API’s recent 90-day snapshot context. Does not assign reviews, change credit, settle a payout or sync providers.',
    backend:'GET /api/reviews/archive/summary',input:z.strictObject({start:day,end:day}).refine(p=>p.start<=p.end,'The start date must not follow the end date.'),path:p=>query('/api/reviews/archive/summary',p)}),
];
