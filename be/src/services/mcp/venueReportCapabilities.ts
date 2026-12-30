import {z} from 'zod';
import {read,query,calendarDate,positiveId,type Capability} from './contracts.js';
const day=calendarDate.refine(value=>!value.startsWith('0000-'),'Use a PostgreSQL-compatible calendar year.');
const range=z.strictObject({startDate:day,endDate:day}).refine(p=>p.endDate>=p.startDate,'endDate must be on or after startDate.');
const entries=z.strictObject({from:day,to:day,status:z.enum(['draft','submitted']).optional(),counterId:positiveId.optional(),leaderId:positiveId.optional()}).refine(p=>p.to>=p.from,'to must be on or after from.');
const access={module:'Venue Numbers',pageAnyOf:['venue-numbers'],permission:'Existing Venue Numbers page and company-wide API account/product boundaries'};
export const venueReportCapabilities:Capability[]=[
  read({...access,name:'venue_numbers.summary',description:'Read the existing venue payout summary for explicit inclusive experience dates, with normal currency, receivable/payable, collection and opening/closing balance semantics. Uses a fixed snapshot API that calculates the same values without saving venue ledgers. Does not collect money, reconcile reports or change payments.',
    backend:'GET /api/venueNumbers/summary-snapshot',input:range,path:p=>query('/api/venueNumbers/summary-snapshot',{period:'custom',...p})}),
  read({...access,name:'venue_numbers.night_reports',description:'Read retained Night Reports table rows for explicit inclusive experience dates and optional status, counter or leader filters. Returns the normal table data/columns, omitting unrelated counter, venue, manager and finance form-option catalogs. Does not open, submit, finalize or reconcile a report.',
    backend:'GET /api/venueNumbers/bootstrap',input:entries,path:p=>query('/api/venueNumbers/bootstrap',{tab:'entries',...p}),
    projectRead:data=>{const parsed=z.object({nightReports:z.json()}).parse(data);return {nightReports:parsed.nightReports};}}),
];
