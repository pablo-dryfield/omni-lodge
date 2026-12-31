jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
jest.mock('../configService',()=>({getConfigValue:jest.fn(()=>12)}));
import {staffPayoutReadCapabilities} from '../mcp/staffPayoutReadCapabilities';
import {getConfigValue} from '../configService';

const find=(name:string)=>staffPayoutReadCapabilities.find(c=>c.name===name)!;
beforeEach(()=>{jest.clearAllMocks();(getConfigValue as jest.Mock).mockReturnValue(12);});

test('salary calculations use only the no-persistence preview with native All/Self permission alternatives',()=>{
  const c=find('staff_payouts.calculation_preview');
  expect(c.risk).toBe('read');expect(c.moduleActionsAnyOf).toEqual([['staff-payouts-all','view'],['staff-payouts-self','view']]);
  const request=c.request!({startDate:'2026-12-01',endDate:'2026-12-31',onlySelf:true});
  expect(request.method).toBe('GET');expect(request.write).toBe(false);expect(request.path).toBe('/api/reports/staffPayouts/calculation-preview?startDate=2026-12-01&endDate=2026-12-31&scope=self');
  for(const extra of [{userId:8},{scope:'all'},{persistLedgers:true},{settlementIntent:{}},{confirmed:true}])expect(c.input.safeParse({startDate:'2026-12-01',endDate:'2026-12-31',...extra}).success).toBe(false);
});

test('report bounds use the live configured month limit without silently clipping dates',()=>{
  const c=find('staff_payouts.calculation_preview');(getConfigValue as jest.Mock).mockReturnValue(2);
  expect(()=>c.request!({startDate:'2026-11-30',endDate:'2027-01-01'})).toThrow(/month limit/);
  (getConfigValue as jest.Mock).mockReturnValue(3);expect(c.request!({startDate:'2026-11-30',endDate:'2027-01-01'}).path).toContain('endDate=2027-01-01');
  for(const p of [{startDate:'2026-02-29',endDate:'2026-03-01'},{startDate:'2026-12-31',endDate:'2026-12-01'}])expect(c.input.safeParse(p).success).toBe(false);
});

test('receipt history has exact selectors and never broadens a missing batch or staff-period selector',()=>{
  const c=find('staff_payouts.receipt_history');expect(c.roles).toEqual(['admin','owner','manager']);
  expect(c.request!({mode:'batch',batchKey:'SYNTHETIC-BATCH',staffUserId:2}).path).toBe('/api/reports/staffPayouts/receipts/history?batchKey=SYNTHETIC-BATCH&staffUserId=2');
  expect(c.request!({mode:'period',staffUserId:2,startDate:'2026-12-01',endDate:'2026-12-31'}).path).toContain('staffUserId=2');
  for(const p of [{mode:'batch',batchKey:''},{mode:'period',startDate:'2026-12-01',endDate:'2026-12-31'},{mode:'batch',batchKey:'x',allStaff:true}])expect(c.input.safeParse(p).success).toBe(false);
  const detail=find('staff_payouts.receipt');expect(detail.request!({receiptId:9}).path).toBe('/api/reports/staffPayouts/receipts/9');expect(detail.input.safeParse({receiptId:9,includeSignature:true}).success).toBe(false);
});
