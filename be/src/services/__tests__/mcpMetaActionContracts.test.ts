jest.mock('../../config/database.js',()=>({__esModule:true,default:{}}));
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
import {metaActionCapabilities} from '../mcp/metaActionCapabilities';
import {callMcpApi} from '../mcp/gateway';
import {metaProviderOutcomeState} from '../mcp/providerJournal';

const find=(name:string)=>metaActionCapabilities.find(c=>c.name===name)!;
const operationId='d1b3c18f-7ce1-45f1-b713-16f45914993b',digest='a'.repeat(64),sourceDigest='b'.repeat(64);
const operation={id:operationId,digest,method:'POST',path:'12345/feed',assetId:'12345',feature:'pages',status:'prepared',expiresAt:'2030-01-01T10:00:00.000Z',
  request:{feature:'pages',credential:'page',method:'POST',path:'12345/feed',assetId:'12345',query:{},body:{message:'Synthetic reviewed post'},reason:'Native preparation',presetId:'publish-post'}};
beforeEach(()=>jest.clearAllMocks());

test('native business outcomes stay distinct from successful HTTP transport',()=>{
  expect(metaProviderOutcomeState({status:'completed'})).toBe('succeeded');
  expect(metaProviderOutcomeState({status:'failed'})).toBe('failed');
  expect(metaProviderOutcomeState({status:'uncertain'})).toBe('unknown');
  for(const status of ['prepared','running','success',undefined])expect(()=>metaProviderOutcomeState({status})).toThrow();
});

test('execution is one exact saved native operation, never a caller-selected URL or provider payload',async()=>{
  const c=find('meta.execute_operation'),input={operationId,digest,reason:'Execute the reviewed native post'};
  (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:{operation,sourceDigest}});
  const p=await c.preview!('not-a-real-token',input);
  expect(c.roles).toEqual(['admin','owner']);expect(c.risk).toBe('destructive');expect(c.recovery).toBe('native-provider-journal-v1');
  expect(p.request).toEqual({capability:c.name,method:'POST',path:`/api/meta-api/operations/${operationId}/execute`,body:{digest,confirmed:true,expectedSourceDigest:sourceDigest},write:true});
  expect(p.change).toEqual({nativeOperationId:operationId,request:operation.request,reason:input.reason});
  expect(c.intent!(input,p)).toEqual(c.intent!({...input,reason:'Another explanation'},p));
  for(const extra of [{url:'https://other.invalid'},{body:{message:'Different'}},{confirmed:true},{actorId:7},{credential:'system'},{expectedSourceDigest:'c'.repeat(64)}])expect(c.input.safeParse({...input,...extra}).success).toBe(false);
});

test('pure execution preview cannot create or execute a provider operation',()=>{
  const c=find('meta.execution_preview');expect(c.risk).toBe('read');
  expect(c.request!({operationId,digest})).toEqual({capability:c.name,method:'POST',path:`/api/meta-api/operations/${operationId}/execution-preview`,body:{digest},write:false});
  expect(c.input.safeParse({operationId,digest,reason:'Extra'}).success).toBe(false);
  expect(callMcpApi).not.toHaveBeenCalled();
});

test('refused, changed and already submitted native previews cannot compile another attempt',async()=>{
  const c=find('meta.execute_operation'),input={operationId,digest,reason:'Execute reviewed operation'};
  (callMcpApi as jest.Mock).mockResolvedValue({status:403,data:{}});await expect(c.preview!('not-a-real-token',input)).rejects.toMatchObject({status:403});
  for(const changed of [{id:'d1b3c18f-7ce1-45f1-b713-16f45914993c'},{digest:'c'.repeat(64)},{status:'uncertain'}]){
    (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:{operation:{...operation,...changed},sourceDigest}});
    await expect(c.preview!('not-a-real-token',input)).rejects.toThrow();
  }
});

test.each([false,true])('preparation saves only an exact reviewed native draft, workflow=%s',async workflow=>{
  const c=find(workflow?'meta.prepare_workflow':'meta.prepare_operation'),preview=find(workflow?'meta.workflow_preview':'meta.preparation_preview');
  const data=workflow?{workflow:{feature:'pages',workflowId:'publish-post',assetId:'12345',values:{message:'Synthetic reviewed post'},reason:'Native preparation'}}:{request:operation.request};
  const input={draftId:operationId,...data},state={draftId:operationId,digest,sourceDigest,request:operation.request,requiresConfirmation:true};
  expect(preview.request!(input)).toMatchObject({method:'POST',write:false,body:input});
  (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:state});
  const p=await c.preview!('not-a-real-token',{...input,reason:'Save reviewed draft'});
  expect(c.recovery).toBe('transactional-database-receipt-v1');expect(c.moduleActions).toContainEqual(['meta-api-control','create']);
  expect(p.request).toMatchObject({capability:c.name,method:'POST',write:true,body:{...input,expectedSourceDigest:sourceDigest}});
  expect(p.change).toEqual({draftId:operationId,request:operation.request,reason:'Save reviewed draft'});
  expect(c.intent!({...input,reason:'First explanation'},p)).toEqual(c.intent!({...input,draftId:'d1b3c18f-7ce1-45f1-b713-16f45914993c',reason:'Second explanation'},p));
  for(const extra of [{url:'https://other.invalid'},{confirmed:true},{actorId:7},{expectedSourceDigest:sourceDigest}])expect(c.input.safeParse({...input,reason:'Save reviewed draft',...extra}).success).toBe(false);
  (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:{...state,draftId:'d1b3c18f-7ce1-45f1-b713-16f45914993c'}});
  await expect(c.preview!('not-a-real-token',{...input,reason:'Save reviewed draft'})).rejects.toMatchObject({status:409});
});
