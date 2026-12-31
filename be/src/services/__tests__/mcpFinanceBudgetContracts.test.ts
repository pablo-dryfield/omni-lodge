jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
import {financeBudgetCapabilities} from '../mcp/financeBudgetCapabilities';
import {financeDirectoryCapabilities} from '../mcp/financeDirectoryCapabilities';
import {callMcpApi} from '../mcp/gateway';
import {z} from 'zod';

const find=(name:string)=>financeBudgetCapabilities.find(c=>c.name===name)!;
const draftId='19dcf322-566d-4c1a-8be3-7ac1e7a2c6e5';
const data={period:'2027-01',categoryId:1,amountMinor:12345,currency:'PLN'};
beforeEach(()=>jest.clearAllMocks());
test('budget inputs and previews preserve native integer amounts without inventing account defaults or activation',async()=>{
  const c=find('finance.budgets.create'),input={draftId,data,reason:'Synthetic monthly budget'};
  expect(c.input.safeParse(input).success).toBe(true);
  for(const extra of [{isActive:true},{amountMinor:123.45},{period:'2027-13'},{createdBy:1},{id:1}])expect(c.input.safeParse({...input,data:{...data,...extra}}).success).toBe(false);
  const preview=await c.preview!('synthetic',input);expect(preview.request.body).toEqual({...data,mcpDraftId:draftId,mcpReason:input.reason});expect(preview.summary).toContain('2027-01');expect(callMcpApi).not.toHaveBeenCalled();
  for(const capability of financeBudgetCapabilities){expect(capability.pageAnyOf).toEqual(['finance']);expect(capability.roles).toEqual(['admin','owner','manager','assistant-manager']);expect(capability.recovery).toBe('transactional-database-receipt-v1');expect(()=>z.toJSONSchema(capability.input)).not.toThrow();}
  expect(financeDirectoryCapabilities).toHaveLength(12);
});
test('budget deletion reviews the source and does not suggest a nonexistent deactivation field',async()=>{
  const c=find('finance.budgets.delete');(callMcpApi as jest.Mock).mockResolvedValue({status:200,data:{id:5,...data}});
  const preview=await c.preview!('synthetic',{id:5,reason:'Synthetic exact budget deletion'});
  expect(c.risk).toBe('destructive');expect(preview.request).toMatchObject({method:'DELETE',path:'/api/finance/budgets/5',body:{expectedRecordDigest:expect.stringMatching(/^[a-f0-9]{64}$/)}});expect(JSON.stringify(preview.effects)).not.toContain('isActive');
});
