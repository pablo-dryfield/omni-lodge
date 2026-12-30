import {cartCapabilities} from '../mcp/cartCapabilities';
import {callMcpApi} from '../mcp/gateway';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const capability=cartCapabilities.find(c=>c.name==='bank_transfer.quote')!;
const input={cart:{items:[{productId:32,quantity:2,experienceDate:'2030-12-31',experienceTime:'19:30'}]},bankTransferAccountId:1};
const create=cartCapabilities.find(c=>c.name==='bank_transfer.create')!;
test('bank quote is a fixed read-only POST with the native form create permission',()=>{
  expect(capability.risk).toBe('read');expect(capability.moduleAction).toEqual(['bank-transfer-booking-management','create']);
  expect(capability.request!(input)).toEqual({capability:'bank_transfer.quote',method:'POST',path:'/api/storefront-bank-transfer-orders/preview',body:{...input,currencyCode:'PLN',allowPastExperienceDates:false},write:false});
  expect(capability.preview).toBeUndefined();
});

test('bank create reviews a fixed quote with explicit deferred notification choices and no caller request identity',async()=>{
  const parsed={...input,customer:{fullName:'Synthetic Guest',email:'synthetic@example.invalid'},notifications:{customerConfirmation:false,internalConfirmation:false},reason:'Synthetic reviewed reservation'};
  const priced={quote:{total:216,currency:'PLN'},cart:input.cart,bankTransferAccount:{financeAccountId:1},quoteFingerprint:'a'.repeat(64)};
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:priced});
  const reviewed=await create.preview!('synthetic-access',parsed);
  expect(create.recovery).toBe('transactional-database-receipt-v1');expect(create.risk).toBe('high-impact');
  expect(reviewed.change).toMatchObject({customer:parsed.customer,notifications:parsed.notifications,quote:priced.quote});
  expect(reviewed.request).toMatchObject({capability:'bank_transfer.create',method:'POST',path:'/api/storefront-bank-transfer-orders',write:true,body:{...parsed,expectedQuoteFingerprint:priced.quoteFingerprint}});
  expect(reviewed.request.body).not.toHaveProperty('clientRequestId');
  expect(create.intent!(parsed,reviewed)).toEqual(create.intent!({...parsed,reason:'Another reason',notifications:{customerConfirmation:true,internalConfirmation:true}},reviewed));
  expect(reviewed.effects.some(effect=>effect.includes('No email or WhatsApp'))).toBe(true);
  for(const extra of [{actorId:1},{clientRequestId:'forged'},{mcpReview:{}},{paymentStatus:'paid'}])expect(create.input.safeParse({...parsed,...extra}).success).toBe(false);
  expect(create.input.safeParse({...parsed,notifications:undefined}).success).toBe(false);
});

test('bank create refuses a missing or invalid quote revision before preparing a write',async()=>{
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{quote:{total:1},bankTransferAccount:{financeAccountId:1},quoteFingerprint:'invalid'}});
  await expect(create.preview!('synthetic-access',{...input,customer:{fullName:'Synthetic Guest',email:'synthetic@example.invalid'},notifications:{customerConfirmation:false,internalConfirmation:false},reason:'Synthetic invalid source'})).rejects.toMatchObject({status:503});
});
test('bank quote accepts only quote choices and refuses client/actor, notification and payment mutations',()=>{
  for(const extra of [{actorId:1},{clientRequestId:'forged'},{customer:{email:'synthetic@example.invalid'}},{notifications:{}},{paymentStatus:'paid'},{approved:true}])expect(capability.input.safeParse({...input,...extra}).success).toBe(false);
  for(const change of [{bankTransferAccountId:0},{currencyCode:'pln'},{amountBeforeDiscountOverride:-1},{cart:{items:Array.from({length:21},()=>input.cart.items[0])}}])expect(capability.input.safeParse({...input,...change}).success).toBe(false);
  expect(capability.input.safeParse({...input,amountBeforeDiscountOverride:200,currencyCode:'EUR',allowPastExperienceDates:true}).success).toBe(true);
});
