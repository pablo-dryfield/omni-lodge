jest.mock('../messageCenter/store.js',()=>({rows:jest.fn()}));
jest.mock('../messageCenter/whatsapp.js',()=>({whatsappConnection:jest.fn()}));
jest.mock('../messageCenter/whatsappCostFx.js',()=>({whatsappCostFx:jest.fn().mockResolvedValue(new Map())}));
jest.mock('../configService.js',()=>({refreshConfigCacheKeys:jest.fn().mockResolvedValue(undefined),getConfigValue:jest.fn((key:string)=>key==='MESSAGE_CENTER_WHATSAPP_COST_CACHE_MINUTES'?60:undefined),getConfigValueRaw:jest.fn((key:string)=>key==='WHATSAPP_PHONE_NUMBER_ID'?'123':'456')}));
import {rows} from '../messageCenter/store.js';
import {whatsappConnection} from '../messageCenter/whatsapp.js';
import {recordWhatsAppUsage,whatsappReportPeriod,whatsappUsageReport} from '../messageCenter/whatsappUsage.js';
import {whatsappCostFx} from '../messageCenter/whatsappCostFx.js';
const query=rows as jest.Mock,connection=whatsappConnection as jest.Mock;
beforeEach(()=>{jest.clearAllMocks();jest.useFakeTimers().setSystemTime(new Date('2026-12-12T12:00:00Z'));});
afterEach(()=>jest.useRealTimers());
it('uses Warsaw calendar boundaries, including a 23-hour DST day',()=>{
 const p=whatsappReportPeriod('2026-03-29','2026-03-29');expect(p.end-p.start).toBe(23*3600);
 expect(()=>whatsappReportPeriod('2026-02-30','2026-03-01')).toThrow();
 expect(()=>whatsappReportPeriod('2026-12-12','2026-12-13')).toThrow();
 expect(()=>whatsappReportPeriod('2025-01-01','2026-01-01')).toThrow();
});
it('does not record failed or merely accepted messages as delivered usage',async()=>{
 await recordWhatsAppUsage({status:'failed'} as never);await recordWhatsAppUsage({status:'sent'} as never);expect(query).not.toHaveBeenCalled();
});
it('preserves unavailable cost rather than displaying zero when Meta rejects access',async()=>{
 query.mockResolvedValue([]);connection.mockRejectedValue(new Error('not authorized'));
 const r=await whatsappUsageReport('2026-12-01','2026-12-12');expect(r).toMatchObject({source:'unavailable',available:false,totals:{cost:null,pln:null,delivered:null}});
});
it('converts EUR from a dated NBP quote and keeps native provider data',async()=>{
 const point={start:1797030000,end:1797116400,volume:10,cost:0.1,country:'PL',pricing_category:'UTILITY',pricing_type:'REGULAR'};
 connection.mockResolvedValue({token:'test',phone:'123',client:{getPricingAnalytics:jest.fn().mockResolvedValue({currency:'EUR',phoneNumber:'48123456789',points:[point]})}});
 (whatsappCostFx as jest.Mock).mockResolvedValue(new Map([['2026-12-12',{rate:4.5,effectiveAt:'2026-12-11',source:'NBP Table A',table:'241/A/NBP/2026'}]]));
 query.mockImplementation(async(sql:string)=>sql.includes('currency_exchange_rates')?[{exchange_rate_to_pln:'4.5',effective_at:'2026-12-10',source:'Recorded'}]:[]);
 const r=await whatsappUsageReport('2026-12-01','2026-12-12');expect(r.totals.cost).toBe(0.1);expect(r.totals.pln).toBeCloseTo(0.45);expect(r.points[0].fx?.rate).toBe(4.5);
});
it('retains the last successful provider snapshot when refresh fails',async()=>{
 query.mockImplementation(async(sql:string)=>sql.includes('SELECT * FROM message_center_whatsapp_report_cache')?[{payload:{currency:'PLN',points:[{start:1797030000,end:1797116400,volume:2,cost:1}]},fetched_at:'2026-12-10T00:00:00Z'}]:[]);connection.mockRejectedValue(new Error('unavailable'));
 const r=await whatsappUsageReport('2026-12-01','2026-12-12',true);expect(r).toMatchObject({source:'stale',available:true,totals:{cost:1,pln:1}});
});

it('shows native volume but no cost when Meta only permits volume analytics',async()=>{
 query.mockResolvedValue([]);connection.mockResolvedValue({token:'test',phone:'123',client:{getPricingAnalytics:jest.fn().mockResolvedValue({currency:'EUR',phoneNumber:'48123456789',costError:'META_400_OAUTHEXCEPTION_10_2388184',points:[{start:1797030000,end:1797116400,volume:3,pricing_type:'REGULAR'}]})}});
 const r=await whatsappUsageReport('2026-12-01','2026-12-12');expect(r).toMatchObject({available:true,costAvailable:false,totals:{delivered:3,cost:null,pln:null}});expect(r.error).toContain('withholds cost amounts');
});

it('estimates denied COST independently, without turning provider amounts into estimates or double-counting local deliveries',async()=>{
 query.mockResolvedValue([]);
 (whatsappCostFx as jest.Mock).mockResolvedValue(new Map([['2026-12-12',{rate:4.4788,effectiveAt:'2026-12-11',source:'NBP Table A',table:'241/A/NBP/2026'}]]));
 connection.mockResolvedValue({token:'test',phone:'123',client:{getPricingAnalytics:jest.fn().mockResolvedValue({currency:'EUR',costError:'DENIED',points:[{start:1797030000,end:1797116400,volume:2,country:'PL',pricing_type:'REGULAR',pricing_category:'UTILITY',tier:'0:100000'},{start:1797030000,end:1797116400,volume:1,country:'PL',pricing_type:'FREE_CUSTOMER_SERVICE',pricing_category:'SERVICE'}]})}});
 const r=await whatsappUsageReport('2026-12-01','2026-12-12');
 expect(r.totals).toMatchObject({delivered:3,cost:null,pln:null,pricedMessages:3,unpricedMessages:0});
 expect(r.totals.estimatedPln).toBeCloseTo(0.0202*4.4788);
 expect(r.points[0].estimate).toMatchObject({eur:0.0202,market:'Poland',basis:'reported tier'});
});
