jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
import {financeLedgerCapabilities} from '../mcp/financeLedgerCapabilities';
import {callMcpApi} from '../mcp/gateway';
import {z} from 'zod';

const find=(name:string)=>financeLedgerCapabilities.find(c=>c.name===name)!;
const data={kind:'income',date:'2026-12-01',accountId:1,currency:'PLN',amountMinor:12345};
const draftId='19dcf322-566d-4c1a-8be3-7ac1e7a2c6e5';
beforeEach(()=>jest.clearAllMocks());
test('all ledger operations retain native page, role and module guards; previews never write',()=>{
  expect(financeLedgerCapabilities).toHaveLength(6);
  for(const c of financeLedgerCapabilities){expect(c.roles).toEqual(['admin','owner','manager','assistant-manager']);expect(c.pageAnyOf).toEqual(['finance']);
    if(c.risk==='read'){const input=c.name.includes('transfers')?{data:{date:'2026-12-01',fromAccountId:1,toAccountId:2,currency:'PLN',amountMinor:100}}:c.name.includes('update')?{transactionId:1,changes:{description:'Synthetic patch'}}:{data};expect(c.request!(input).write).toBe(false);}else expect(c.recovery).toBe('transactional-database-receipt-v1');}
});
test('editable inputs never accept privileged metadata, approval, service bypass or fractional minor units',()=>{
  const c=find('finance.transactions.create');
  expect(c.input.safeParse({draftId,data,reason:'Synthetic isolated creation'}).success).toBe(true);
  for(const extra of [{approvedBy:1},{createdBy:1},{meta:{source:'staff-payout-receipt'}},{allowStaffPayoutReceiptFlow:true},{baseAmountMinor:1},{amountMinor:1.2},{fxRate:1.1234567},{receiptGroupKey:'a'.repeat(65)}])expect(c.input.safeParse({draftId,data:{...data,...extra},reason:'Synthetic invalid field'}).success).toBe(false);
  expect(c.input.safeParse({draftId,data:{...data,fxRate:'1.000000'},reason:'Synthetic FX normalization'}).success).toBe(true);
  for(const capability of financeLedgerCapabilities)expect(()=>z.toJSONSchema(capability.input)).not.toThrow();
});
test('review compiles only the pure native calculation and excludes reason/draft identity from financial duplicate intent',async()=>{
  const c=find('finance.transactions.create'),input={draftId,data,reason:'Synthetic ledger reason'};
  (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:{revision:'a'.repeat(64),before:null,prepared:{...data,status:'planned'},references:[],previewOnly:true,persistedLedger:false}});
  const preview=await c.preview!('synthetic',input);
  expect(callMcpApi).toHaveBeenCalledWith('synthetic',expect.objectContaining({method:'POST',path:'/api/finance/transactions/preview',write:false,body:{mode:'create',data}}));
  expect(preview.request).toMatchObject({method:'POST',path:'/api/finance/transactions',write:true,body:{...data,expectedPreviewDigest:'a'.repeat(64),mcpDraftId:draftId}});
  expect(c.intent!(input,preview)).toEqual(c.intent!({...input,draftId:'b5e23f35-5fa9-4bf8-a74b-1e1dc937d134',reason:'Another reason'},preview));
});
