jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
import {financeDirectoryCapabilities} from '../mcp/financeDirectoryCapabilities';
import {callMcpApi} from '../mcp/gateway';

const find=(name:string)=>financeDirectoryCapabilities.find(capability=>capability.name===name)!;
const draftId='19dcf322-566d-4c1a-8be3-7ac1e7a2c6e5';
beforeEach(()=>jest.clearAllMocks());

test('all twelve finance mutations declare native finance roles, page and atomic recovery',()=>{
  expect(financeDirectoryCapabilities).toHaveLength(12);
  for(const c of financeDirectoryCapabilities){expect(c.roles).toEqual(['admin','owner','manager','assistant-manager']);expect(c.pageAnyOf).toEqual(['finance']);expect(c.recovery).toBe('transactional-database-receipt-v1');expect(c.risk).toBe(c.name.endsWith('.delete')?'destructive':'high-impact');}
});

test('account inputs distinguish integer minor units and exclude identity, dates, credentials and execution fields',()=>{
  const c=find('finance.accounts.create'),data={name:'Synthetic account',type:'cash',currency:'PLN',openingBalanceMinor:12345};
  expect(c.input.safeParse({draftId,data,reason:'Synthetic account configuration'}).success).toBe(true);
  for(const extra of [{id:8},{createdBy:1},{createdAt:'2026-01-01'},{password:'forbidden'},{balance:100},{confirmed:true},{expectedRecordDigest:'a'.repeat(64)}])expect(c.input.safeParse({draftId,data:{...data,...extra},reason:'Synthetic invalid field'}).success).toBe(false);
  expect(c.input.safeParse({draftId,data:{...data,openingBalanceMinor:12.34},reason:'Synthetic invalid minor units'}).success).toBe(false);
  expect(find('finance.accounts.update').input.safeParse({id:1,changes:{},reason:'Synthetic empty patch'}).success).toBe(false);
});

test('create preview makes native defaults explicit, normalizes stable UUID identity and never calls the provider/API',async()=>{
  const c=find('finance.accounts.create'),data={name:'Synthetic cash',type:'cash',currency:'PLN'},input={draftId:draftId.toUpperCase(),data,reason:'Synthetic default preview'};
  const preview=await c.preview!('synthetic-token',input);
  expect(preview.before).toBe(null);expect(preview.change).toMatchObject({isActive:true,openingBalanceMinor:0});expect(preview.request.body).toMatchObject({mcpDraftId:draftId,isActive:true,openingBalanceMinor:0});expect(callMcpApi).not.toHaveBeenCalled();
  expect(c.intent!(input,preview)).toEqual(c.intent!({...input,draftId,data:{...data,isActive:true,openingBalanceMinor:0},reason:'Different explanation'},preview));
  expect(c.intent!(input,preview)).toEqual(c.intent!({...input,draftId:'b5e23f35-5fa9-4bf8-a74b-1e1dc937d134'},preview));
});

test('updates use the exact current revision, preserve omitted fields and reject empty effects',async()=>{
  const c=find('finance.vendors.update'),current={id:1,name:'Synthetic vendor',notes:'Retain',defaultCategoryId:12,updatedAt:'2026-12-01T10:00:00Z'};
  (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:current});
  const preview=await c.preview!('synthetic-token',{id:1,changes:{name:'New name'},reason:'Synthetic partial update'});
  expect(preview.before).toEqual(current);expect(preview.request.path).toBe('/api/finance/vendors/1');expect(preview.request.body).toEqual({name:'New name',expectedRecordDigest:expect.stringMatching(/^[a-f0-9]{64}$/),mcpReason:'Synthetic partial update'});
  await expect(c.preview!('synthetic-token',{id:1,changes:{name:current.name},reason:'Synthetic no effect'})).rejects.toThrow(/already matches/);
});
