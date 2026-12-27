jest.mock('../../config/database.js',()=>({__esModule:true,default:{transaction:jest.fn(async run=>run({}))}}));
jest.mock('../configService.js',()=>({getConfigValue:jest.fn(),getConfigValueActor:()=>1,refreshConfigCacheKeys:jest.fn(),updateConfigValue:jest.fn()}));
jest.mock('../whatsappTemplateManagementService.js',()=>({listManagedWhatsAppTemplates:jest.fn(),previewManagedWhatsAppTemplate:jest.fn(),createManagedWhatsAppTemplate:jest.fn()}));
jest.mock('../messageCenter/access.js',()=>({assertMessageAccess:jest.fn(),requestForActor:jest.fn(async()=>({authContext:{id:1,roleSlug:'owner'}}))}));
jest.mock('../messageCenter/store.js',()=>({rows:jest.fn()}));
jest.mock('../messageCenter/whatsapp.js',()=>({whatsappAccount:()=> 'account'}));
import { DEFAULT_STAFF_INVITES,STAFF_WHATSAPP_INVITES_KEY,staffInviteBody } from '../../config/staffWhatsAppInvites';
import { getConfigValue } from '../configService';
import { listManagedWhatsAppTemplates,previewManagedWhatsAppTemplate } from '../whatsappTemplateManagementService';
import { rows } from '../messageCenter/store';
import { contactKey,payloadHash,unseal } from '../messageCenter/policy';
import { eligibleStaffInvite,guardStaffInvitationDispatch,processStaffInvitations,staffInvitationSettings } from '../messageCenter/staffInvitations';
let tick=0;
let settings:typeof DEFAULT_STAFF_INVITES,staff:any,items:any[],queued:any[],optIn:boolean;
beforeEach(()=>{
  jest.clearAllMocks();jest.useFakeTimers().setSystemTime(new Date(Date.UTC(2026,11,15,12,tick++*10)));
  process.env.CONFIG_ENCRYPTION_KEY='test-only-staff-invitations';delete process.env.DISABLE_BACKGROUND_JOBS;delete process.env.DISABLE_OUTBOUND_MESSAGES;
  settings={...DEFAULT_STAFF_INVITES,enabled:true,startDate:'2026-12-14',templateId:'123',groups:[{id:'promotion',name:'KTK Promotion',url:'https://chat.whatsapp.com/ExampleStaffGroup'}]};
  staff={id:9,first_name:'Alex',last_name:'Staff',approved:true,status:true,staff_active:true,staff_type:'volunteer',arrival_date:'2026-12-14',phone:'+48123456789',approval_key:'3'};
  items=[];queued=[];optIn=true;
  jest.mocked(getConfigValue).mockImplementation(key=>key===STAFF_WHATSAPP_INVITES_KEY?settings:key==='MESSAGE_AUTOMATION_SCAN_BATCH'?250:key==='MESSAGE_AUTOMATION_INTERVAL_SECONDS'?60:true);
  jest.mocked(listManagedWhatsAppTemplates).mockImplementation(async()=>[{metaTemplateId:'123',name:'ktk_staff_groups_'+payloadHash(staffInviteBody(settings)).slice(0,12),language:'en_US',category:'UTILITY',status:'APPROVED'}] as never);
  jest.mocked(previewManagedWhatsAppTemplate).mockImplementation(async()=>({body:staffInviteBody(settings),missingVariables:[],sendSupported:true}) as never);
  jest.mocked(rows).mockImplementation(async(sql:string,p:any={})=>{
    if(sql.includes('message_center_contact_preferences'))return optIn?[{opted_in_at:'2026-12-14T12:00:00Z',opted_out_at:null}]:[];
    if(sql.includes('message_center_conversations'))return [];
    if(sql.startsWith('SELECT u.id'))return [staff];
    if(sql.startsWith('SELECT * FROM staff_whatsapp_invitations'))return items.filter(i=>p.id?i.id===p.id:i.subject_key===p.key);
    if(sql.startsWith('INSERT INTO staff_whatsapp_invitations'))items.push({id:p.id,subject_key:p.key,user_id:p.user,arrival_date:p.arrival,due_at:p.due,status:'scheduled',config_hash:p.hash,campaign_id:null});
    if(sql.startsWith('UPDATE staff_whatsapp_invitations SET')){
      const item=items.find(i=>i.id===p.id);if(item){if(p.hash){item.config_hash=p.hash;item.due_at=p.due;}if(p.campaign){item.campaign_id=p.campaign;item.status='queued';}if(p.error){item.status='blocked';item.last_error=p.error;}}
    }
    if(sql.startsWith('INSERT INTO message_center_recipients'))queued.push(p);
    return [];
  });
});
afterEach(()=>jest.useRealTimers());
it('queues one private staff message and deduplicates replay of the same approval',async()=>{
  await processStaffInvitations();expect(queued).toHaveLength(1);expect(queued[0]).toMatchObject({name:'Alex Staff'});
  const campaign=jest.mocked(rows).mock.calls.find(([sql])=>sql.startsWith('INSERT INTO message_center_campaigns'))!;
  expect(unseal((campaign[1] as any).payload)).toEqual({staffInviteDeliveryId:items[0].id,text:'',subject:'',mode:'new'});
  jest.setSystemTime(Date.now()+61000);await processStaffInvitations();expect(queued).toHaveLength(1);
  expect(items[0].due_at.toISOString()).toBe('2026-12-15T11:00:00.000Z');
});
it('keeps a durable blocked receipt when the number or opt-in is missing',async()=>{
  optIn=false;await processStaffInvitations();expect(queued).toHaveLength(0);expect(items[0]).toMatchObject({status:'blocked',last_error:expect.stringContaining('opt-in')});
});
it('allows documented staff-only consent without granting general customer opt-in',async()=>{
  optIn=false;settings.staffConsent={confirmed:true,source:'Explicit staff onboarding consent recorded by the owner'};
  await processStaffInvitations();expect(queued).toHaveLength(1);
  await expect(guardStaffInvitationDispatch(items[0].id,contactKey('whatsapp',staff.phone),1)).resolves.toMatchObject({bookingConsentOnly:true,consentConfirmed:true});
});
it('revalidates staff status, phone, current configuration and approval immediately before dispatch',async()=>{
  await processStaffInvitations();const id=items[0].id,key=contactKey('whatsapp',staff.phone);
  await expect(guardStaffInvitationDispatch(id,key,1)).resolves.toMatchObject({staffInviteDeliveryId:id,templateId:'123'});
  staff.status=false;await expect(guardStaffInvitationDispatch(id,key,1)).rejects.toThrow('active approved staff');staff.status=true;
  staff.phone='+48987654321';await expect(guardStaffInvitationDispatch(id,key,1)).rejects.toThrow('phone number changed');staff.phone='+48123456789';
  settings={...settings,enabled:false};await expect(guardStaffInvitationDispatch(id,key,1)).rejects.toThrow('paused');
});
it('excludes guests, inactive/unapproved staff, wrong staff types and old arrivals',()=>{
  expect(eligibleStaffInvite(undefined,settings)).toBe(false);
  for(const patch of [{approved:false},{status:false},{staff_active:false},{staff_type:'guest'},{arrival_date:'2026-12-13'}])expect(eligibleStaffInvite({...staff,...patch},settings)).toBe(false);
});
it('does not expose internal invitations to non-administrators',async()=>{
  await expect(staffInvitationSettings({authContext:{roleSlug:'assistant-manager'}} as never)).resolves.toEqual({canConfigure:false});
  expect(rows).not.toHaveBeenCalled();
});
it('does not queue future arrivals or send when development message suppression is enabled',async()=>{
  staff.arrival_date='2026-12-20';await processStaffInvitations();expect(queued).toHaveLength(0);
  process.env.DISABLE_OUTBOUND_MESSAGES='true';jest.setSystemTime(Date.now()+61000);await processStaffInvitations();expect(queued).toHaveLength(0);
});

it('normalizes international trunk-zero formatting and checks both original and canonical consent identities', async () => {
  staff.phone = '+8860912345678';
  await processStaffInvitations();
  expect(unseal(queued[0].address)).toBe('+886912345678');
  const preferences = jest.mocked(rows).mock.calls.find(([sql]) => sql.includes('message_center_contact_preferences'))!;
  expect((preferences[1] as any).keys).toEqual(expect.arrayContaining([contactKey('whatsapp', '+8860912345678'), contactKey('whatsapp', '+886912345678')]));
});
it('does not bypass an opt-out on either spelling of a normalized phone number', async () => {
  staff.phone = '+8860912345678';
  const previous = jest.mocked(rows).getMockImplementation()!;
  jest.mocked(rows).mockImplementation(async (sql, params, tx) => sql.includes('message_center_contact_preferences')
    ? [{ opted_in_at: '2026-12-01', opted_out_at: null }, { opted_in_at: null, opted_out_at: '2026-12-14' }]
    : previous(sql, params, tx));
  await processStaffInvitations(); expect(queued).toHaveLength(0);
  expect(items[0]).toMatchObject({ status: 'blocked', last_error: expect.stringContaining('opted out') });
});
