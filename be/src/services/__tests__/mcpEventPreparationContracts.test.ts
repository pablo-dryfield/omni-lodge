import {eventPreparationCapabilities} from '../mcp/eventPreparationCapabilities';
import {callMcpApi} from '../mcp/gateway';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const capability=eventPreparationCapabilities[0],input={counterId:7,reason:'Prepare stable customer wristband colours'};
beforeEach(()=>jest.resetAllMocks());

test('preassignment cannot accept model-supplied actors, colours, bookings or approval fields',()=>{
  expect(capability.risk).toBe('high-impact');expect(capability.recovery).toBe('transactional-database-receipt-v1');
  for(const extra of [{actorId:1},{routeKey:'coco'},{colour:'#FFFF00'},{bookingIds:[1,2]},{approved:true},{expectedSourceHash:'forged'}])expect(capability.input.safeParse({...input,...extra}).success).toBe(false);
  expect(capability.input.safeParse({...input,counterId:0}).success).toBe(false);
});

test('preview is read-only and binds the exact whole-booking plan to the eventual native write',async()=>{
  const review={sourceHash:'a'.repeat(64),counterId:7,eventId:'synthetic',planned:[{bookingId:10,routeKey:'coco',guests:3,departure:'19:30',colour:{name:'Yellow',hex:'#FFEB00'}}],unchanged:2,needsReview:[{bookingId:11,reason:'Changed booking'}]};
  jest.mocked(callMcpApi).mockResolvedValue({status:200,data:review});
  const preview=await capability.preview!('synthetic-access',input);
  expect(jest.mocked(callMcpApi).mock.calls[0][1]).toMatchObject({method:'GET',path:'/api/counters/7/event-routing/preparation',write:false});
  expect(preview.change).toEqual({assignments:review.planned,reason:input.reason});
  expect(preview.before).toMatchObject({needsReview:review.needsReview,unchanged:2});
  expect(preview.request).toEqual({capability:'counters.prepare_event_routes',method:'POST',path:'/api/counters/7/event-routing/prepare',body:{expectedSourceHash:review.sourceHash,reason:input.reason},write:true});
  expect(capability.intent!({...input,reason:'Another explanation of the same allocation'},preview)).toEqual({counterId:7,sourceHash:review.sourceHash});
  jest.mocked(callMcpApi).mockResolvedValue({status:200,data:{...review,sourceHash:'invalid'}});
  await expect(capability.preview!('synthetic-access',input)).rejects.toThrow('usable wristband preparation review');
});
