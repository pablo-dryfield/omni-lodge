import {customerEnquiryCapabilities} from '../mcp/customerEnquiryCapabilities';
import {callMcpApi} from '../mcp/gateway';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const find=(name:string)=>customerEnquiryCapabilities.find(capability=>capability.name===name)!;
const requestId='00000000-0000-4000-8000-000000000001';
beforeEach(()=>jest.resetAllMocks());

test('all eight native enquiry operations declare exact company-wide page/module policies',()=>{
  expect(customerEnquiryCapabilities).toHaveLength(8);
  for(const capability of customerEnquiryCapabilities){
    expect(capability.pageAnyOf).toEqual(['customer-enquiries']);
    expect(capability.moduleAction?.[0]).toMatch(/^customer-enquir/);
    const base=capability.name==='enquiries.search'||capability.name==='enquiries.templates'?{}
      :capability.name==='enquiries.update_followup'?{requestId,changes:{handlingStatus:'closed'}}
      :capability.name==='enquiries.remove_contents'?{requestId,reason:'purpose_ended',reviewedRetention:true,understandsOtherCopies:true}
      :capability.name.includes('template')?{formId:'contact',subjectTemplate:'Hi',bodyTemplate:'Message',layout:'plain_text'}:{requestId};
    expect(capability.input.safeParse(base).success).toBe(true);
    for(const authority of [{actorId:1},{approved:true},{providerMessageId:'forged'}]){
      expect(capability.input.safeParse({...base,...authority}).success).toBe(false);
    }
    if(capability.risk!=='read')expect(capability.recovery).toBe('transactional-database-receipt-v1');
  }
  expect(find('enquiries.search').request!({})).toMatchObject({method:'GET',path:'/api/customer-enquiries?includeLegacy=0&limit=25&offset=0',write:false});
  expect(find('enquiries.preview_template').request!({formId:'contact',subjectTemplate:'Hi %%name%%',bodyTemplate:'%%message%%',layout:'branded'})).toMatchObject({method:'POST',write:false});
  expect(find('enquiries.update_followup').input.safeParse({requestId,changes:{staffNotes:'😀'.repeat(5001)}}).success).toBe(false);
});

test('follow-up review preserves unspecified fields and cannot replace delivery snapshots',async()=>{
  const capability=find('enquiries.update_followup');
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{requestId,version:4,handlingStatus:'new',assignedTo:null,staffNotes:'Keep this note',deliveryStatus:'uncertain',redactedAt:null,enquiryData:{secret:'Immutable original'}}});
  const preview=await capability.preview!('synthetic',{requestId,changes:{handlingStatus:'in_progress'}});
  expect(preview.request).toMatchObject({method:'PATCH',write:true,body:{version:4,handlingStatus:'in_progress',assignedTo:null,staffNotes:'Keep this note'}});
  expect(JSON.stringify(preview)).not.toContain('Immutable original');
  expect(preview.effects).toContain('No email, retry, Gmail import or customer message is sent.');
  jest.mocked(callMcpApi).mockResolvedValue({status:200,data:{requestId,version:5,handlingStatus:'closed',assignedTo:null,staffNotes:'',redactedAt:'2026-12-30T00:00:00Z'}});
  await expect(capability.preview!('synthetic',{requestId,changes:{handlingStatus:'new'}})).rejects.toThrow('editable follow-up');
});

test('template change validates through the native sample-only renderer before a version-bound save',async()=>{
  const capability=find('enquiries.update_template'),input={formId:'contact',subjectTemplate:'Updated %%name%%',bodyTemplate:'%%message%%',layout:'branded'};
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{templates:[{formId:'contact',title:'Contact',version:0,subjectTemplate:'Default',bodyTemplate:'Default',layout:'plain_text'}]}}).mockResolvedValueOnce({status:200,data:{preview:{plainBody:'Sample customer'},sample:true,sent:false}});
  const preview=await capability.preview!('synthetic',input);
  expect(jest.mocked(callMcpApi).mock.calls[1][1]).toMatchObject({method:'POST',path:'/api/customer-enquiries/templates/contact/preview',write:false});
  expect(preview.change).toMatchObject({sample:{sample:true,sent:false}});
  expect(preview.request).toMatchObject({method:'PUT',body:{subjectTemplate:input.subjectTemplate,bodyTemplate:input.bodyTemplate,layout:input.layout,version:0}});
  expect(preview.request.body).not.toHaveProperty('formId');
});

test('removal uses a minimal exact fingerprint and separate retention/copies acknowledgement',async()=>{
  const capability=find('enquiries.remove_contents'),input={requestId,reason:'purpose_ended',reviewedRetention:true,understandsOtherCopies:true};
  expect(capability.input.safeParse({...input,reviewedRetention:false}).success).toBe(false);
  expect(capability.input.safeParse({...input,fingerprint:'model-supplied'}).success).toBe(false);
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{canExecute:false,blockers:['Resolve uncertain delivery first']}});
  await expect(capability.preview!('synthetic',input)).rejects.toThrow('uncertain delivery');
  jest.mocked(callMcpApi).mockResolvedValueOnce({status:200,data:{canExecute:true,blockers:[],version:7,fingerprint:'a'.repeat(64)}});
  const preview=await capability.preview!('synthetic',input);
  expect(preview.request).toMatchObject({body:{version:7,fingerprint:'a'.repeat(64),confirmation:requestId,reason:'purpose_ended',reviewedRetention:true,understandsOtherCopies:true}});
  expect(preview.effects.some(effect=>effect.includes('previous encrypted MCP action history remain unchanged'))).toBe(true);
});
