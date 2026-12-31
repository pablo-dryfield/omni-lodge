import {counterCreationCapabilities} from '../mcp/counterCreationCapabilities';
import {callMcpApi} from '../mcp/gateway';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const capability=counterCreationCapabilities[0],input={date:'2030-12-31',productId:32,departureTime:'17:00',userId:2,reason:'Synthetic counter setup'};

test('counter creation uses an exact read-only review and a fixed reviewed native write',async()=>{
  const review={sourceHash:'a'.repeat(64),mode:'create',before:null,target:{date:input.date,productId:32,userId:2,departureTime:'17:00',departureTimeZone:'Europe/Warsaw',notes:null},departures:{times:['17:00','19:30']}};
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:review});const preview=await capability.preview!('synthetic-access',input);
  expect(callMcpApi).toHaveBeenLastCalledWith('synthetic-access',{capability:'counters.create_or_load',method:'POST',path:'/api/counters/creation-preview',write:false,body:{date:input.date,productId:32,departureTime:'17:00',userId:2}});
  expect(preview.request).toMatchObject({method:'POST',path:'/api/counters?format=registry',write:true,body:{...input,expectedSourceHash:review.sourceHash}});
  expect(preview.effects.some(effect=>effect.includes('Does not check in'))).toBe(true);expect(capability.recovery).toBe('transactional-database-receipt-v1');
  expect(capability.intent!(input,preview)).toEqual(capability.intent!({...input,reason:'Another reason',notes:'Another note'},preview));
});

test('counter creation rejects implicit departures, record editing and caller approval or actor metadata',()=>{
  for(const extra of [{counterId:1},{status:'final'},{createdBy:1},{approved:true},{departureTimeZone:'Europe/London'}])expect(capability.input.safeParse({...input,...extra}).success).toBe(false);
  for(const change of [{date:'0000-01-01'},{departureTime:null},{departureTime:'25:00'},{productId:null},{userId:0}])expect(capability.input.safeParse({...input,...change}).success).toBe(false);
});
