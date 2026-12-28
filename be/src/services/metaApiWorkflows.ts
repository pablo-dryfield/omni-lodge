import {META_API_FEATURES,type MetaCredential,type MetaFeatureId,type MetaPreset} from '../config/metaApiFeatures.js';
import {MetaApiError,parseMetaRequest,type MetaApiRequest} from './metaApiPolicy.js';
import {metaPermissionsForCredential} from '../config/metaApiPermissions.js';

export type MetaWorkflowField={
  key:string;label:string;type:'text'|'textarea'|'number'|'boolean'|'select'|'json'|'url'|'date';
  location:'query'|'body';required:boolean;defaultValue:unknown;options?:string[];min?:number;max?:number;description?:string;
};
export type MetaWorkflow={
  id:string;feature:MetaFeatureId;name:string;method:'GET'|'POST'|'DELETE';resourceRequired:boolean;
  fields:MetaWorkflowField[];scopes:string[];requiresConfirmation:boolean;directInstagramSupported?:boolean;
};

const label=(key:string)=>key.split('.').map(part=>part.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase())).join(' · ');
const knownOptions:Record<string,string[]>={
  status:['ACTIVE','PAUSED','ARCHIVED'],objective:['OUTCOME_AWARENESS','OUTCOME_ENGAGEMENT','OUTCOME_LEADS','OUTCOME_SALES','OUTCOME_TRAFFIC','OUTCOME_APP_PROMOTION'],
  date_preset:['today','yesterday','last_7d','last_14d','last_30d','this_month','last_month','maximum','custom'],
  level:['account','campaign','adset','ad'],period:['day','week','days_28','month','lifetime'],
  availability:['in stock','out of stock','preorder','available for order','discontinued'],condition:['new','refurbished','used'],
  aggregation_period:['day','total'],
  search_type:['TOP','RECENT'],search_mode:['KEYWORD','TAG'],interval:['DAILY','WEEKLY','HOURLY'],
};
const longText=new Set(['message','text','caption','description','biography']);
const references=new Set(['campaign_id','adset_id','ad_id','creative_id','application_id','page_id','catalog_id','product_catalog_id','pixel_id','creation_id','form_id','reply_to_id']);

function fieldsFor(value:Record<string,unknown>,location:'query'|'body',prefix='',creation=false):MetaWorkflowField[]{
  const fields:MetaWorkflowField[]=[];
  for(const [key,initial] of Object.entries(value)){
    if(location==='query'&&['fields','after','platform','omitscript','maxwidth'].includes(key))continue;
    // New resources are deliberately created inactive; activation is a separate reviewed update.
    if(creation&&location==='body'&&key==='status'&&['PAUSED','UNPUBLISHED'].includes(String(initial)))continue;
    if(location==='body'&&['media_type','messaging_type','sender_action','end_live_video','is_carousel_item','type'].includes(key))continue;
    const path=prefix?`${prefix}.${key}`:key;
    if(initial&&typeof initial==='object'&&!Array.isArray(initial)&&Object.keys(initial).length){
      fields.push(...fieldsFor(initial as Record<string,unknown>,location,path,creation));continue;
    }
    const options=knownOptions[key];
    const type:MetaWorkflowField['type']=options?'select':typeof initial==='boolean'?'boolean':typeof initial==='number'||key==='limit'?'number':initial&&typeof initial==='object'?'json':/(?:^|_)url$/.test(key)||key==='link'?'url':longText.has(key)?'textarea':'text';
    const required=initial===''&&!['caption','description','biography'].includes(key)||key==='description'&&location==='body'&&'retailer_id' in value||['targeting','questions','children','requests'].includes(key);
    const field:MetaWorkflowField={key:path,label:label(path),type,location,required,defaultValue:initial,...(options?{options}:{})};
    if(type==='number')Object.assign(field,{min:0,max:1e12});
    if(key==='limit')Object.assign(field,{label:'Records Per Page',min:1,max:1000,defaultValue:Number(initial)});
    if(key==='daily_budget'||key==='lifetime_budget'||key==='price')Object.assign(field,{label:`${label(path)} (Minor Currency Units)`,description:'Use the selected account or product currency’s smallest unit. For PLN, 100 means 1 zł. No currency conversion is assumed.'});
    if(key==='daily_budget'||key==='lifetime_budget')field.min=1;
    if(references.has(key)||path==='recipient.id')field.description='Use an enabled asset or an ID returned by browsing this authorized parent first.';
    if(key==='targeting')field.description='Meta targeting object, for example {"geo_locations":{"countries":["PL"]},"age_min":18}.';
    fields.push(field);
  }
  return fields;
}

function workflow(feature:MetaFeatureId,preset:MetaPreset,baseScopes:string[]):MetaWorkflow{
  const fields=[...fieldsFor(preset.query??{},'query'),...fieldsFor(preset.body??{},'body','',preset.id.startsWith('create-'))];
  if(preset.query?.date_preset)fields.push(
    {key:'$dateFrom',label:'From',type:'date',location:'query',required:false,defaultValue:''},
    {key:'$dateTo',label:'To',type:'date',location:'query',required:false,defaultValue:''},
  );
  const scopes=[...new Set([...baseScopes,...(preset.scopes??[])])];
  return {id:preset.id,feature,name:preset.name,method:preset.method,resourceRequired:preset.path.includes('{resource}'),
    fields,
    scopes,requiresConfirmation:preset.method!=='GET',...(feature==='instagram'?{directInstagramSupported:metaPermissionsForCredential(scopes,'instagram')!==null}:{})};
}

export function getMetaWorkflows():MetaWorkflow[]{
  return META_API_FEATURES.flatMap(feature=>feature.id==='ads-mcp'?[
    {id:'list-tools',feature:feature.id,name:'Discover Official Tools',method:'GET' as const,resourceRequired:false,fields:[],scopes:feature.scopes,requiresConfirmation:false},
    {id:'call-tool',feature:feature.id,name:'Run Selected Official Tool',method:'POST' as const,resourceRequired:false,fields:[
      {key:'name',label:'Official Tool',type:'text' as const,location:'body' as const,required:true,defaultValue:''},
      {key:'arguments',label:'Tool Arguments',type:'json' as const,location:'body' as const,required:false,defaultValue:{},description:'Follow the selected tool’s official input schema. Include the selected parent asset and only enabled or discovered resource IDs.'},
    ],scopes:feature.scopes,requiresConfirmation:true},
  ]:feature.presets.map(preset=>workflow(feature.id,preset,feature.scopes)));
}

const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value));
function setValue(target:Record<string,unknown>,path:string,value:unknown){
  const keys=path.split('.');let current=target;
  for(const key of keys.slice(0,-1)){if(!current[key]||typeof current[key]!=='object'||Array.isArray(current[key]))current[key]={};current=current[key] as Record<string,unknown>;}
  current[keys[keys.length-1]]=value;
}
function deleteValue(target:Record<string,unknown>,path:string){
  const keys=path.split('.');let current=target;
  for(const key of keys.slice(0,-1)){if(!current[key]||typeof current[key]!=='object')return;current=current[key] as Record<string,unknown>;}
  delete current[keys[keys.length-1]];
}
function parseField(field:MetaWorkflowField,raw:unknown):unknown{
  let value=raw;
  if(value===undefined||value===null||value===''){
    if(field.required)throw new MetaApiError(400,`${field.label} is required.`);
    return undefined;
  }
  if(field.type==='number'){
    if(typeof value==='string'&&!/^\d+(?:\.\d+)?$/.test(value))throw new MetaApiError(400,`${field.label} must be a non-negative number.`);
    const number=Number(value);
    if(!Number.isFinite(number)||number<(field.min??0)||number>(field.max??1e12)||!Number.isSafeInteger(number))throw new MetaApiError(400,`${field.label} must be a whole number within its allowed range.`);
    return number;
  }
  if(field.type==='boolean'){if(typeof value!=='boolean')throw new MetaApiError(400,`${field.label} must be true or false.`);return value;}
  if(field.type==='json'){
    try{if(typeof value==='string')value=JSON.parse(value);}catch{throw new MetaApiError(400,`${field.label} must contain valid JSON.`);}
    if(!value||typeof value!=='object')throw new MetaApiError(400,`${field.label} must contain a JSON object or array.`);
    if(field.required&&!Object.keys(value).length)throw new MetaApiError(400,`${field.label} cannot be empty.`);
    return value;
  }
  if(typeof value!=='string'||value.length>10000)throw new MetaApiError(400,`${field.label} must be bounded text.`);
  value=value.trim();if(field.required&&!value)throw new MetaApiError(400,`${field.label} is required.`);
  if(field.options&&!field.options.includes(value as string))throw new MetaApiError(400,`Choose an available ${field.label.toLowerCase()}.`);
  if(field.type==='url'){
    try{const u=new URL(value as string);if(u.protocol!=='https:'||u.username||u.password)throw new Error();}catch{throw new MetaApiError(400,`${field.label} must be a public HTTPS URL without embedded credentials.`);}
  }
  return value;
}

export type BuiltMetaWorkflow={request:MetaApiRequest;references:string[]};
export function buildMetaWorkflow(input:unknown):BuiltMetaWorkflow{
  if(!input||typeof input!=='object'||Array.isArray(input))throw new MetaApiError(400,'Choose an administrator workflow.');
  const b=input as Record<string,unknown>;
  if(Object.keys(b).some(key=>!['feature','workflowId','assetId','resourceId','credential','values','reason','after'].includes(key)))throw new MetaApiError(400,'Unknown workflow input.');
  const feature=META_API_FEATURES.find(f=>f.id===b.feature),definition=getMetaWorkflows().find(w=>w.feature===b.feature&&w.id===b.workflowId);
  if(!feature||!definition)throw new MetaApiError(400,'Choose an available workflow.');
  const preset=feature.presets.find(p=>p.id===definition.id);
  const values=b.values===undefined?{}:b.values;
  if(!values||typeof values!=='object'||Array.isArray(values)||Object.keys(values).some(key=>!definition.fields.some(field=>field.key===key)||['__proto__','constructor','prototype'].includes(key)))throw new MetaApiError(400,'Unknown workflow field.');
  const resource=typeof b.resourceId==='string'?b.resourceId.trim():'';
  if(definition.resourceRequired&&!/^[A-Za-z0-9_-]{1,120}$/.test(resource))throw new MetaApiError(400,'Select a resource returned by this parent first.');
  const query:Record<string,unknown>=clone(preset?.query??{}),body=clone(preset?.body??{}),ids=new Set<string>();
  if(definition.resourceRequired)ids.add(resource);
  for(const field of definition.fields){
    const raw=(values as Record<string,unknown>)[field.key]??field.defaultValue;
    const value=parseField(field,raw);if(value===undefined){deleteValue(field.location==='query'?query:body,field.key);continue;}
    setValue(field.location==='query'?query:body,field.key,value);
    if(references.has(field.key.split('.').at(-1)!)||field.key==='recipient.id'){
      if(typeof value!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(value))throw new MetaApiError(400,`${field.label} must be a valid Meta resource ID.`);
      ids.add(value);
    }
    if(field.key==='children'){
      if(!Array.isArray(value)||value.length<2||value.length>20||value.some(id=>typeof id!=='string'||!/^\d{1,40}$/.test(id)))throw new MetaApiError(400,'Choose between 2 and 20 prepared media container IDs.');
      value.forEach(id=>ids.add(id));
    }
    if(['start_time','end_time'].includes(field.key)&&typeof value==='string'&&!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2})?(?:Z|[+-]\d{2}:?\d{2})$/.test(value))throw new MetaApiError(400,`${field.label} needs an ISO date/time with an explicit time zone.`);
  }
  if(query.date_preset==='custom'){
    const valid=(v:unknown)=>typeof v==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v;
    if(!valid(query.$dateFrom)||!valid(query.$dateTo)||String(query.$dateFrom)>String(query.$dateTo))throw new MetaApiError(400,'Choose a valid, ordered custom date range.');
    query.time_range=JSON.stringify({since:query.$dateFrom,until:query.$dateTo});delete query.date_preset;
  }
  delete query.$dateFrom;delete query.$dateTo;
  if(b.after!==undefined){if(typeof b.after!=='string'||!b.after||b.after.length>8000||definition.method!=='GET')throw new MetaApiError(400,'Invalid provider continuation.');query[feature.id==='ads-mcp'?'cursor':'after']=b.after;}
  const assetId=String(b.assetId??(feature.id==='embeds'?'me':''));
  const path=feature.id==='ads-mcp'?'tools':preset!.path.replaceAll('{asset}',assetId).replaceAll('{resource}',resource);
  const credential=String(b.credential??feature.credential) as MetaCredential;
  const request=parseMetaRequest({feature:feature.id,credential,method:definition.method,path,assetId,query:Object.fromEntries(Object.entries(query).map(([k,v])=>[k,String(v)])),body,
    reason:typeof b.reason==='string'?b.reason:'',presetId:preset?.id??null});
  return {request,references:[...ids]};
}
