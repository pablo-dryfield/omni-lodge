jest.mock('../../models/EmailTemplate.js',()=>({__esModule:true,default:{findByPk:jest.fn(),build:jest.fn(value=>value)}}));
jest.mock('../../models/Product.js',()=>({__esModule:true,default:{findByPk:jest.fn()}}));
jest.mock('./access.js',()=>({assertMessageAccess:jest.fn()}));
jest.mock('./store.js',()=>({rows:jest.fn()}));
jest.mock('../whatsappTemplateVariableService.js',()=>({listWhatsAppTemplateVariables:()=>[{key:'product_name',label:'Product',sampleValue:'Sample product'},{key:'booking_reference',label:'Reference',sampleValue:'SAMPLE-1'}],resolveWhatsAppTemplateVariables:jest.fn(),searchWhatsAppTemplateBookings:jest.fn()}));
import EmailTemplate from '../../models/EmailTemplate.js';
import Product from '../../models/Product.js';
import type { AuthenticatedRequest } from '../../types/AuthenticatedRequest.js';
import { renderEmailDraft,normalizeEmailDraft,renderBookingEmailTemplate,emailVariableFields } from './emailTemplates.js';
import { rows } from './store.js';
import { assertMessageAccess } from './access.js';
import { resolveWhatsAppTemplateVariables } from '../whatsappTemplateVariableService.js';
import { CUSTOM_HTML_MARKER } from '../emailTemplates/customHtmlEmail.js';
const req={authContext:{id:1}} as AuthenticatedRequest;
const draft={templateType:'plain_text' as const,subjectTemplate:'Hi {{guestFirstName}}',bodyTemplate:'Your {{product_name}} booking {{booking_reference}}'};
beforeEach(()=>{jest.clearAllMocks();(assertMessageAccess as jest.Mock).mockResolvedValue(undefined);(EmailTemplate.findByPk as jest.Mock).mockResolvedValue({isActive:true,...draft});(resolveWhatsAppTemplateVariables as jest.Mock).mockImplementation(async id=>[{key:'product_name',value:`Tour ${id}`},{key:'booking_reference',value:`REF-${id}`}]);(rows as jest.Mock).mockImplementation(async(sql:string,args:{id?:number;ids?:number[]})=>sql.includes('ORDER BY experience_start_at')?(args.ids??[]).map(id=>({id,product_name:`Tour ${id}`,experience_start_at:new Date('2026-12-31T19:00:00Z'),party_size_total:2})):[{id:args.id,guestFirstName:`Guest${args.id}`,guestLastName:'Test',partySizeTotal:2}]);});
it('personalizes each broadcast recipient from their own bookings, ignoring a preview booking',async()=>{
 const first=await renderEmailDraft({...draft,bookingId:999},[1]);const second=await renderEmailDraft({...draft,bookingId:999},[2]);
 expect(first.subject).toBe('Hi Guest1');expect(first.textBody).toContain('REF-1');expect(second.subject).toBe('Hi Guest2');expect(second.textBody).not.toContain('REF-1');expect(first.subject+second.subject).not.toContain('999');
});
it('requires actual booking data for personalized individual sends and uses samples only when explicitly previewing',async()=>{
 await expect(renderEmailDraft(draft)).rejects.toThrow('Missing template variables');const preview=await renderEmailDraft(draft,undefined,true);expect(preview.subject).toBe('Hi Alex');expect(preview.textBody).toContain('SAMPLE-1');
});
it('lets send-only users edit safe visual HTML but not introduce executable React source',async()=>{
 (assertMessageAccess as jest.Mock).mockRejectedValue(new Error('Update denied'));
 await expect(normalizeEmailDraft(req,{templateType:'react_email',subjectTemplate:'Hi',bodyTemplate:CUSTOM_HTML_MARKER+JSON.stringify({html:'<p>Hi</p>',css:'p{color:red}'})})).resolves.toMatchObject({templateType:'react_email'});
 await expect(normalizeEmailDraft(req,{templateType:'react_email',subjectTemplate:'Hi',bodyTemplate:'return <div>New code</div>;'})).rejects.toThrow('Update denied');
});
it('allows a saved unchanged React template for sending, without requiring code-edit permission',async()=>{
 (EmailTemplate.findByPk as jest.Mock).mockResolvedValue({isActive:true,templateType:'react_email',bodyTemplate:'return <div>Saved</div>;'});await normalizeEmailDraft(req,{templateId:5,templateType:'react_email',subjectTemplate:'Changed subject',bodyTemplate:'return <div>Saved</div>;'});expect(assertMessageAccess).not.toHaveBeenCalled();
});
it('rejects inactive templates and unknown placeholders',async()=>{
 (EmailTemplate.findByPk as jest.Mock).mockResolvedValue({isActive:false});await expect(normalizeEmailDraft(req,{...draft,templateId:5})).rejects.toThrow('inactive');await expect(normalizeEmailDraft(req,{...draft,subjectTemplate:'{{unknownField}}'})).rejects.toThrow('Unknown email variables');
});
it('resolves meeting-point variables from the booking product instead of inventing missing details',async()=>{
 (Product.findByPk as jest.Mock).mockResolvedValue({storefrontConfig:{content:{meetingPoint:{name:'Real meeting point',address:'Real street',mapUrl:'https://maps.google.com/?q=test'}}}});
 const t={...draft,bodyTemplate:'{{meeting_point_name}} · {{meeting_point_address}}'} as EmailTemplate;
 expect((await renderBookingEmailTemplate(t,{id:5,productId:28,guestFirstName:'Alex'})).textBody).toBe('Real meeting point · Real street');expect(Product.findByPk).toHaveBeenCalledWith(28,{attributes:['storefrontConfig']});
});
it('provides unique booking and display-variable keys for the editor',()=>{const fields=emailVariableFields();expect(new Set(fields.map(f=>f.key)).size).toBe(fields.length);expect(fields).toEqual(expect.arrayContaining([expect.objectContaining({key:'guestFirstName'}),expect.objectContaining({key:'meeting_point_photo_url'})]));});

it('supports legacy customer templates with verified recipient booking aliases',async()=>{
 (resolveWhatsAppTemplateVariables as jest.Mock).mockResolvedValue([{key:'booking_reference',value:'BR-55'},{key:'experience_date',value:'31 December 2026'},{key:'experience_time',value:'20:00'},{key:'experience_datetime',value:'31 December 2026 at 20:00'}]);
 const template={templateType:'plain_text',subjectTemplate:'Update - {{bookingReference}} / {{bookingId}}',bodyTemplate:'Hi {{customerName}}, {{tourName}} on {{bookingDateDisplay}} at {{bookingTime}} for {{peopleCount}}. {{customerEmail}}'} as EmailTemplate;
 const result=await renderBookingEmailTemplate(template,{id:55,guestFullName:'Actual Customer',guestEmail:'actual@example.test',productName:'Actual Tour',experienceDate:'2026-12-31',partySizeTotal:0});
 expect(result.subject).toBe('Update - BR-55 / 55');expect(result.textBody).toBe('Hi Actual Customer, Actual Tour on 31 December 2026 at 20:00 for 0. actual@example.test');
 await expect(normalizeEmailDraft(req,{templateType:'plain_text',subjectTemplate:'{{bookingReference}}',bodyTemplate:'{{customerName}}'})).resolves.toBeDefined();
});
it('previews legacy aliases using samples but refuses missing customer data for actual sends',async()=>{
 const template={templateType:'plain_text',subjectTemplate:'{{bookingReference}}',bodyTemplate:'{{customerName}}'} as EmailTemplate;
 expect((await renderBookingEmailTemplate(template,null,true)).textBody).toBe('Alex Morgan');
 await expect(renderBookingEmailTemplate(template,null,false)).rejects.toThrow('Missing template variables');
 await expect(renderBookingEmailTemplate({...template,bodyTemplate:'{{customerPhone}}'} as EmailTemplate,{id:55,guestPhone:null})).rejects.toThrow('customerPhone');
});
