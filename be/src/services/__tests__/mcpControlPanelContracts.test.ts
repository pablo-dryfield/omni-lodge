import {controlPanelCapabilities} from '../mcp/controlPanelCapabilities';
import {callMcpApi} from '../mcp/gateway';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const find=(name:string)=>controlPanelCapabilities.find(capability=>capability.name===name)!;
beforeEach(()=>jest.resetAllMocks());

test('Control Panel contracts keep explicit administrator/page access and bounded query shapes',()=>{
  expect(controlPanelCapabilities).toHaveLength(8);
  for(const capability of controlPanelCapabilities){expect(capability.roles).toEqual(['admin']);expect(capability.pageAnyOf).toContain('settings-control-panel');}
  const search=find('settings.config_search');expect(search.request!({q:'counter',limit:10,offset:20})).toMatchObject({method:'GET',path:'/api/config?q=counter&limit=10&offset=20',write:false});
  for(const input of [{limit:0},{limit:101},{offset:-1},{q:'a'.repeat(201)},{actorId:1},{password:'forbidden'}])expect(search.input.safeParse(input).success).toBe(false);
  for(const key of ['../reveal','A/B','key?password=value','counter_default_timezone'])expect(find('settings.config_details').input.safeParse({key}).success).toBe(false);
  expect(find('settings.preview_config_change').request!({key:'COUNTER_DEFAULT_TIMEZONE',value:'Europe/Paris'})).toMatchObject({method:'POST',write:false,body:{value:'Europe/Paris'}});
});

test('a configuration write binds the native normalized value and source, never model authority',async()=>{
  const capability=find('settings.update_config'),input={key:'WHATSAPP_RETENTION_DAYS',value:5,reason:'Keep a shorter history'};
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{sourceHash:'a'.repeat(64),before:{key:input.key,label:'Retention',description:'Existing native effect',value:'7',effectiveValue:7,stored:true},change:{value:'5',effectiveValue:5,storesExplicitUnset:false}}});
  const review=await capability.preview!('synthetic',input);
  expect(review.request).toMatchObject({method:'POST',path:'/api/config/WHATSAPP_RETENTION_DAYS',write:true,body:{value:'5',reason:input.reason,reviewedSourceHash:'a'.repeat(64)}});
  expect(review.effects).toContain('Existing native effect');expect(capability.recovery).toBe('transactional-database-receipt-v1');
  expect(capability.intent!(input,review)).toEqual({key:input.key,source:'a'.repeat(64),value:'5'});
  for(const authority of [{actorId:1},{approved:true},{reviewedSourceHash:'b'.repeat(64)},{password:'forbidden'}])expect(capability.input.safeParse({...input,...authority}).success).toBe(false);
});

test('native credential refusal and invalid preview responses fail before creating an executable request',async()=>{
  const capability=find('settings.update_config'),input={key:'WHATSAPP_META_APP_SECRET',value:'synthetic-value',reason:'Cannot route credentials through MCP'};
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:403,data:{message:'Use native password confirmation'}});
  await expect(capability.preview!('synthetic',input)).rejects.toThrow('refused');
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{sourceHash:'bad',before:{key:input.key},change:{value:'bad'}}});
  await expect(capability.preview!('synthetic',input)).rejects.toThrow('unavailable');
});
