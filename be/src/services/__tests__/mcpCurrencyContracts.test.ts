import {currencyCapabilities} from '../mcp/currencyCapabilities';
import {callMcpApi} from '../mcp/gateway';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
jest.mock('../currencyMutationService',()=>({currencyRecordDigest:()=> 'a'.repeat(64)}));
const find=(name:string)=>currencyCapabilities.find(capability=>capability.name===name)!;
const row={code:'EUR',name:'Euro',exchangeRateToPln:'4.200000',isActive:true,lastRateUpdatedAt:'2026-12-01T00:00:00Z',createdAt:'2026-12-01T00:00:00Z',updatedAt:'2026-12-01T00:00:00Z'};
beforeEach(()=>jest.resetAllMocks());

test('currency contracts use ISO code identities, bounded native history and current page/role access',()=>{
  expect(currencyCapabilities).toHaveLength(9);
  for(const c of currencyCapabilities.filter(c=>c.name!=='catalog.currencies.options')){expect(c.roles).toEqual(['admin']);expect(c.pageAnyOf).toEqual(['settings-product-prices']);}
  const options=find('catalog.currencies.options');expect(options.roles).toBeUndefined();expect(options.pageAnyOf).toEqual(['settings-product-prices','finance']);
  const history=find('catalog.currencies.history');expect(history.request!({code:'EUR',limit:20,offset:200})).toMatchObject({method:'GET',path:'/api/currencies/EUR/history?limit=20&offset=200',write:false});
  for(const input of [{code:'../secret'},{code:'EUR',limit:201},{code:'EUR',offset:-1},{code:'EUR',actorId:7}])expect(history.input.safeParse(input).success).toBe(false);
  const create=find('catalog.currencies.create');
  for(const data of [{code:'eur'},{exchangeRateToPln:0},{exchangeRateToPln:1000000},{password:'forbidden'},{createdBy:7}])expect(create.input.safeParse({code:'EUR',name:'Euro',exchangeRateToPln:4.2,isActive:true,reason:'Synthetic refusal',...data}).success).toBe(false);
});

test('currency previews preserve unspecified fields and bind native revision while showing normalized PLN rates',async()=>{
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:[{data:[row]}]});
  const update=find('catalog.currencies.update');
  const p=await update.preview!('synthetic',{code:'EUR',changes:{name:'Updated Euro'},reason:'Keep existing rate and active state'});
  expect(p.request).toMatchObject({method:'PUT',path:'/api/currencies/EUR',write:true,body:{name:'Updated Euro',exchangeRateToPln:4.2,isActive:true,expectedRecordDigest:'a'.repeat(64)}});
  expect(Object.hasOwn(p.request.body as object,'note')).toBe(false);
  expect(update.recovery).toBe('transactional-database-receipt-v1');
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:[{data:[{...row,code:'PLN',exchangeRateToPln:'1.000000'}]}]});
  const normalized=await update.preview!('synthetic',{code:'PLN',changes:{exchangeRateToPln:9},reason:'Native PLN invariant'});
  expect(normalized.change).toMatchObject({fields:{exchangeRateToPln:1}});expect(normalized.request.body).toMatchObject({exchangeRateToPln:1});
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:[{data:[]}]});
  const create=await find('catalog.currencies.create').preview!('synthetic',{code:'PLN',name:'Polish zloty',exchangeRateToPln:9,isActive:true,reason:'Native PLN create invariant'});
  expect(create.request.body).toMatchObject({code:'PLN',exchangeRateToPln:1});
});

test('currency deletion discloses history cascade and binds dependency revision, refusing native blockers',async()=>{
  const c=find('catalog.currencies.delete');
  const impact={currency:row,sourceHash:'b'.repeat(64),rateHistory:208,financeAccounts:0,productPrices:0,canDelete:true,blockers:[],effects:['Deletes 208 saved rate history rows.']};
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:impact});
  const p=await c.preview!('synthetic',{code:'EUR',reason:'Remove unused currency after review'});
  expect(p.before).toMatchObject({rateHistory:208});expect(p.effects).toContain(impact.effects[0]);
  expect(p.request).toMatchObject({method:'DELETE',path:'/api/currencies/EUR',body:{expectedRecordDigest:'a'.repeat(64),expectedDeletionSourceHash:'b'.repeat(64)}});
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{...impact,canDelete:false,financeAccounts:1,blockers:['A finance account uses this currency.']}});
  await expect(c.preview!('synthetic',{code:'EUR',reason:'Blocked deletion stays blocked'})).rejects.toThrow('finance account');
});
