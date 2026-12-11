// Jest's CJS VM cannot load the provider's dynamic ESM renderer; use real React SSR here.
jest.mock('@react-email/render',()=>({render:(element:unknown)=>Promise.resolve(require('react-dom/server').renderToStaticMarkup(element))}));
import { parseVisualEmail,renderVisualEmail,VISUAL_EMAIL_MARKER } from '../emailTemplates/visualEmail.js';
import { renderCustomHtmlEmail,CUSTOM_HTML_MARKER } from '../emailTemplates/customHtmlEmail.js';
import { renderStoredEmailTemplate } from '../emailTemplates/emailTemplateRenderer.js';
import type EmailTemplate from '../../models/EmailTemplate.js';
const rich=(text:string)=>({type:'doc',content:[{type:'paragraph',content:[{type:'text',text}]}]});
const block=(patch:Record<string,unknown>={})=>({id:'one',type:'text',content:rich('Hello {{guestFirstName}}'),secondContent:rich('Other column'),text:'Directions',url:'https://example.test/?ref={{booking_reference}}',alt:'Meeting point',align:'center',font:'',fontSize:16,color:'',background:'',padding:12,radius:8,hidden:false,hideIfEmpty:'',...patch});
const design=(blocks=[block()])=>({version:1,background:'#080708',surface:'#120e11',color:'#fff8f2',accent:'#ff168f',font:'arial',width:640,blocks});
const source=(d=design())=>VISUAL_EMAIL_MARKER+JSON.stringify(d);
const html=(markup:string,css='')=>CUSTOM_HTML_MARKER+JSON.stringify({html:markup,css});
it('escapes customer content while preserving rich formatting and a usable text alternative',()=>{
 const s=source(design([block({content:{type:'doc',content:[{type:'paragraph',content:[{type:'text',text:'Hi {{guestFirstName}}',marks:[{type:'bold'}]}]}]}})]));
 const result=renderVisualEmail(s,{guestFirstName:'Alex <img src=x onerror=alert(1)> & team'},'Hello');
 expect(result.htmlBody).toContain('<strong>Hi Alex &lt;img');expect(result.htmlBody).not.toContain('<img src=x');expect(result.textBody).toContain('Alex <img');
 expect(result.htmlBody).toContain('max-width:640px');
});
it('omits hidden and conditionally empty sections without requiring their variables',()=>{
 const result=renderVisualEmail(source(design([block({hidden:true,content:rich('{{missing}}')}),block({id:'photo',type:'image',url:'{{meeting_point_photo_url}}',hideIfEmpty:'meeting_point_photo_url'}),block({id:'intro',content:rich('Welcome')})])),{},'Welcome');
 expect(result.htmlBody).not.toContain('<img');expect(result.textBody).toBe('Welcome');
});
it('rejects missing live data rather than sending sample data or unresolved tokens',()=>expect(()=>renderVisualEmail(source(),{},'Hi')).toThrow('Missing template variables: guestFirstName'));
it.each(['javascript:alert(1)','data:text/html,hi','https://user:password@example.test'])('rejects unsafe interpolated link %s',url=>expect(()=>renderVisualEmail(source(design([block({type:'button',url:'{{link}}'})])),{link:url},'Hi')).toThrow('link'));
it('retains section order, columns, fonts, colour and mobile styles',()=>{
 const result=renderVisualEmail(source(design([block({id:'a',content:rich('First'),font:'georgia',color:'#ff0000'}),block({id:'b',type:'columns',content:rich('Left'),secondContent:rich('Right')}),block({id:'c',content:rich('Last')})])),{},'Hi');
 expect(result.htmlBody.indexOf('First')).toBeLessThan(result.htmlBody.indexOf('Left'));expect(result.htmlBody.indexOf('Right')).toBeLessThan(result.htmlBody.indexOf('Last'));expect(result.htmlBody).toContain('Georgia');expect(result.htmlBody).toContain('#ff0000');expect(result.htmlBody).toContain('.email-column');
});
it('validates structure, unique section identities, dimensions and style values',()=>{
 for(const value of [design([block(),block()]),{...design(),width:1200},{...design(),color:'red;position:fixed'},design([block({font:'constructor'})]),design([block({content:{type:'script',text:'bad'}})]),design([block({fontSize:100})])])expect(()=>parseVisualEmail(source(value))).toThrow();
});
it('renders custom CSS and media queries and removes executable markup',()=>{
 const s=html('<html><head><style>.title{color:red}</style></head><body><h1 class="title" onclick="alert(1)">Hi {{guestFirstName}}</h1><script>alert(1)</script><iframe src="https://evil.test"></iframe><a href="javascript:alert(1)">Bad link</a><p style="color:blue">Body</p></body></html>','@media screen and (max-width:480px){.title{font-size:20px}}');
 const result=renderCustomHtmlEmail(s,{guestFirstName:'Alex & <Team>'},'Test');
 expect(result.htmlBody).toContain('@media screen');expect(result.htmlBody).toContain('color:blue');expect(result.htmlBody).toContain('Alex &amp; &lt;Team&gt;');expect(result.htmlBody).not.toMatch(/<script|<iframe|onclick=|javascript:/i);
});
it('rejects CSS variable interpolation and strips remote stylesheet imports',()=>{
 expect(()=>renderCustomHtmlEmail(html('<p>Hi</p>','body{color:{{colour}}}'),{},'Hi')).toThrow('rather than CSS');
 expect(renderCustomHtmlEmail(html('<p>Hi</p>','@import "https://bad.test/style.css";p{color:red}'),{},'Hi').htmlBody).not.toContain('@import');
});
it('uses the same renderer for stored templates without treating JSON as code or interpolating its structure',async()=>{
 const template={templateType:'react_email',subjectTemplate:'Hi {{guestFirstName}}',bodyTemplate:source()} as EmailTemplate;
 const result=await renderStoredEmailTemplate({template,context:{guestFirstName:'Alex"},"font":"evil'}});
 expect(result.subject).toBe('Hi Alex"},"font":"evil');expect(result.htmlBody).toContain('Arial,Helvetica');expect(result.htmlBody).not.toContain('font-family:evil');
});
it('retains the advanced React Email renderer for generating static HTML before sending',async()=>{
 const template={templateType:'react_email',subjectTemplate:'Hello',bodyTemplate:'// @react-email-template-source\nreturn <div style={{ color: "red" }}>{input.context.guestFirstName.toUpperCase()}</div>;'} as EmailTemplate;
 const result=await renderStoredEmailTemplate({template,context:{guestFirstName:'Alex'}});expect(result.htmlBody).toContain('ALEX');expect(result.htmlBody).not.toContain('input.context');
});
