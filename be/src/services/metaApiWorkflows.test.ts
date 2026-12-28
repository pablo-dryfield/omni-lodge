import {META_API_FEATURES} from '../config/metaApiFeatures.js';
import type {MetaApiConfig} from '../config/metaApiConfig.js';
import {buildMetaWorkflow,getMetaWorkflows} from './metaApiWorkflows.js';
import {assertMetaEligibility,metaFeatureAvailability} from './metaApiEligibility.js';
import {metaEmbedPresentation} from './metaApiEmbedPresentation.js';
import {performMetaGraphRequest} from './metaApiTransport.js';
import {metaPermissionsForCredential,metaResourceHost} from '../config/metaApiPermissions.js';
import {metaRequestDigest} from './metaApiPolicy.js';

const config={tokens:{user:'synthetic-user-token',page:'synthetic-page-token',system:'',threads:'',instagram:''},version:'v25.0',threadsVersion:'v1.0',appId:'',appSecret:'',timeoutMs:1000,eligibility:{businessCountry:'PL',fundraisersEligible:true,promotedAppId:'',audiencePropertyIds:[]}} as unknown as MetaApiConfig;
const input=(feature='pages',workflowId='publish-post',values:Record<string,unknown>={message:'A preview only'})=>({feature,workflowId,assetId:feature==='threads'||feature==='embeds'?'me':'123',resourceId:'111',values,reason:'Synthetic preview; no provider write'});

test('new paused campaigns explicitly disable budget sharing unless selected by the administrator',()=>{
  for(const workflow of ['create-campaign']){
    const built=buildMetaWorkflow(input('ads',workflow,{name:'Private verification'}));
    expect(built.request.body.status).toBe('PAUSED');expect(built.request.body.is_adset_budget_sharing_enabled).toBe(false);
  }
});

test('all fourteen use cases have guided workflows and every external write is explicitly confirmed',()=>{
  const workflows=getMetaWorkflows();
  expect(new Set(workflows.map(w=>w.feature)).size).toBe(14);
  for(const w of workflows)expect(w.requiresConfirmation).toBe(w.method!=='GET');
  expect(workflows.find(w=>w.feature==='ads-mcp'&&w.id==='call-tool')?.requiresConfirmation).toBe(true);
});

test('direct Instagram permissions never invent a scope for Facebook-linked operations',()=>{
  expect(metaPermissionsForCredential(['instagram_basic','instagram_manage_insights'],'instagram')).toEqual(['instagram_business_basic','instagram_business_manage_insights']);
  for(const scope of ['instagram_manage_contents','instagram_manage_upcoming_events'])expect(metaPermissionsForCredential(['instagram_basic',scope],'instagram')).toBeNull();
  expect(getMetaWorkflows().find(w=>w.feature==='instagram'&&w.id==='delete-media')?.directInstagramSupported).toBe(false);
  expect(getMetaWorkflows().find(w=>w.feature==='instagram'&&w.id==='prepare-image')?.directInstagramSupported).toBe(true);
  const page=buildMetaWorkflow(input('instagram','profile',{})).request,direct={...page,credential:'instagram' as const};
  expect(metaResourceHost(direct)).toBe('instagram');expect(metaRequestDigest(direct)).not.toBe(metaRequestDigest(page));
});

test.each(META_API_FEATURES.map(f=>[f.id,f]))('%s can build a typed read without an arbitrary resource path',(_id,feature)=>{
  const workflow=getMetaWorkflows().find(w=>w.feature===feature.id&&w.method==='GET')!;
  const values=feature.id==='embeds'?{url:'https://www.instagram.com/p/Example/'}:{};
  const {request}=buildMetaWorkflow(input(feature.id,workflow.id,values));
  expect(request.method).toBe('GET');expect(request.body).toEqual({});
  expect(()=>buildMetaWorkflow({...input(feature.id,workflow.id,values),path:'me/permissions'})).toThrow('Unknown workflow input');
});

test('creation status cannot be changed to active and money stays in explicit minor currency units',()=>{
  const built=buildMetaWorkflow(input('ads','create-adset',{name:'Paused preview',campaign_id:'111',daily_budget:75000,targeting:{geo_locations:{countries:['PL']}}}));
  expect(built.request.body.status).toBe('PAUSED');expect(built.request.body.daily_budget).toBe(75000);expect(built.references).toContain('111');
  expect(()=>buildMetaWorkflow(input('ads','create-adset',{status:'ACTIVE'}))).toThrow('Unknown workflow field');
  expect(()=>buildMetaWorkflow(input('ads','update-budget',{daily_budget:1.5}))).toThrow('whole number');
});

test('report custom ranges are validated as actual ordered calendar dates',()=>{
  const request=buildMetaWorkflow(input('reporting','insights',{date_preset:'custom',$dateFrom:'2026-12-01',$dateTo:'2026-12-28'})).request;
  expect(JSON.parse(request.query.time_range)).toEqual({since:'2026-12-01',until:'2026-12-28'});expect(request.query).not.toHaveProperty('date_preset');expect(request.query).not.toHaveProperty('$dateFrom');
  for(const pair of [['2026-02-31','2026-03-01'],['2026-12-28','2026-12-01']])expect(()=>buildMetaWorkflow(input('reporting','insights',{date_preset:'custom',$dateFrom:pair[0],$dateTo:pair[1]}))).toThrow('valid, ordered');
});

test('empty optional captions are omitted, media URLs require HTTPS and carousel references are explicit',()=>{
  expect(buildMetaWorkflow(input('instagram','prepare-image',{image_url:'https://example.test/image.jpg'})).request.body).not.toHaveProperty('caption');
  expect(()=>buildMetaWorkflow(input('instagram','prepare-image',{image_url:'javascript:alert(1)'}))).toThrow('HTTPS');
  expect(()=>buildMetaWorkflow(input('instagram','prepare-carousel',{children:[]}))).toThrow();
  expect(buildMetaWorkflow(input('instagram','prepare-carousel',{children:['111','222']})).references).toEqual(['111','222']);
});

test('credentials, prototype fields and malformed event time zones cannot enter guided requests',()=>{
  expect(()=>buildMetaWorkflow(input('pages','publish-post',JSON.parse('{"__proto__":{}}')))).toThrow();
  expect(()=>buildMetaWorkflow(input('catalog','batch',{requests:[{access_token:'hidden'}]}))).toThrow('Credentials');
  expect(()=>buildMetaWorkflow(input('instagram','create-event',{title:'Example',start_time:'2026-12-31T19:30'}))).toThrow('explicit time zone');
});

test('eligibility is separate from permissions and regional gates cannot be toggled away',()=>{
  const r=buildMetaWorkflow(input('fundraisers','fundraisers',{})).request;
  expect(metaFeatureAvailability(config).fundraisers.status).toBe('unavailable');expect(()=>assertMetaEligibility(config,r)).toThrow('EEA');
  expect(()=>assertMetaEligibility({...config,eligibility:undefined},r)).toThrow('eligibility');
  const eligible={...config,eligibility:{...config.eligibility!,businessCountry:'US'}};
  expect(()=>assertMetaEligibility(eligible,r)).not.toThrow();
  const analytics=buildMetaWorkflow(input('audience-network','analytics',{})).request;
  expect(()=>assertMetaEligibility(config,analytics)).toThrow('property');
  expect(()=>assertMetaEligibility({...config,eligibility:{...config.eligibility!,audiencePropertyIds:['123']}},analytics)).not.toThrow();
});

test('standard public embeds need no app/token and cannot call private paths',async()=>{
  const r=buildMetaWorkflow(input('embeds','instagram-embed',{url:'https://www.instagram.com/p/Example/'})).request;
  let observed:URL|undefined,headers:Record<string,string>|undefined;
  const result=await performMetaGraphRequest(config,r,async(url,options)=>{observed=new URL(String(url));headers=options?.headers as Record<string,string>;return new Response(JSON.stringify({html:'<blockquote>public</blockquote>'}));});
  expect(result.errorCode).toBeNull();expect(headers).not.toHaveProperty('Authorization');expect(observed?.searchParams.has('appsecret_proof')).toBe(false);
  expect(()=>buildMetaWorkflow({...input(),credential:'public'})).toThrow('Tokenless');
});

test('static embed previews remove scripts, frames, handlers and third-party URLs',()=>{
  const safe=metaEmbedPresentation('<script>alert(1)</script><iframe src="https://evil.test"></iframe><div onclick="alert(1)"><a href="javascript:alert(1)">bad</a><a href="https://www.instagram.com/p/Example/">Post</a></div>')!;
  expect(safe).not.toMatch(/script|iframe|onclick|javascript|evil\.test/);expect(safe).toContain('https://www.instagram.com/p/Example/');
});
