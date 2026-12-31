import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';
import {catalogRecordDigest} from '../catalogMutationGuard.js';
import {mcpOAuthProvider} from './oauth.js';
import {resultDigest} from './canonicalJson.js';
import {positiveId as id,readData,type Capability} from './contracts.js';
import {catalogQuerySchema,catalogRows,selectCatalogRows,catalogCsvCell} from './catalogQuery.js';

const name=z.string().trim().min(1).max(255),description=z.string().max(10000).nullable().optional();
const amount=z.number().finite().min(0).max(1000000).nullable().optional();
const reason=z.string().trim().min(3).max(2000);
type CatalogDefinition={key:string;module:string;path:string;page:string;moduleSlug:string;data:z.ZodObject<z.ZodRawShape>;writeRoles?:readonly string[];actorFields?:boolean;numericFields?:readonly string[]};
const definitions:CatalogDefinition[]=[
  {key:'addons',module:'Add-Ons',path:'/api/addons',page:'settings-addons',moduleSlug:'addon-management',writeRoles:['admin'],numericFields:['basePrice','taxRate'],
    data:z.strictObject({name,description,imageUrl:z.string().max(2048).url().regex(/^https?:\/\//).nullable().optional(),basePrice:amount,taxRate:z.number().finite().min(0).max(9.9999).nullable().optional(),isActive:z.boolean().optional()})},
  {key:'venues',module:'Venues',path:'/api/venues',page:'settings-venues',moduleSlug:'venue-directory',
    data:z.strictObject({name,sortOrder:z.number().int().min(0).max(2147483647).optional(),allowsOpenBar:z.boolean().optional(),isActive:z.boolean().optional(),financeVendorId:id.nullable().optional(),financeClientId:id.nullable().optional()})},
  {key:'payment_methods',module:'Payment Methods',path:'/api/paymentMethods',page:'settings-payment-methods',moduleSlug:'payment-method-management',writeRoles:['admin'],
    data:z.strictObject({name,description:z.string().max(255).nullable().optional()})},
  {key:'product_types',module:'Product Types',path:'/api/productTypes',page:'settings-product-types',moduleSlug:'product-taxonomy',actorFields:true,
    data:z.strictObject({name,add:z.boolean().nullable().optional(),sub:z.boolean().nullable().optional(),mul:z.boolean().nullable().optional(),div:z.boolean().nullable().optional()})},
];
const column=z.looseObject({header:z.string(),accessorKey:z.string(),type:z.string()});
function rows(payload:unknown):Record<string,unknown>[]{
  if(!Array.isArray(payload))throw new HttpError(502,'The catalog response format changed.');
  if(payload.length===1&&payload[0]&&typeof payload[0]==='object'&&'data'in payload[0]){
    const data=payload[0].data;return Array.isArray(data)?data:data&&typeof data==='object'?[data]:[];
  }
  return payload;
}
async function actorBody(accessToken:string,definition:CatalogDefinition,body:Record<string,unknown>,create:boolean){
  if(!definition.actorFields)return body;
  const auth=await mcpOAuthProvider.verifyAccessToken(accessToken);
  return {...body,[create?'createdBy':'updatedBy']:Number(auth.extra?.userId)};
}
function recordSchema(definition:CatalogDefinition){
  const fields={...definition.data.partial().shape};
  for(const field of definition.numericFields??[])fields[field]=z.union([z.number(),z.string().regex(/^-?\d+(?:\.\d+)?$/)]).nullable().optional();
  return z.looseObject({...fields,id,createdAt:z.string().optional(),updatedAt:z.string().nullable().optional(),createdBy:id.optional(),updatedBy:id.nullable().optional()});
}
function responseSchema(definition:CatalogDefinition){const row=recordSchema(definition);return z.union([z.null(),z.array(row),z.array(z.looseObject({data:z.union([row,z.array(row)]),columns:z.array(column).optional()}))]);}
function matchingRecord(payload:unknown,recordId:number){const record=rows(payload).find(row=>Number(row.id)===recordId);if(!record)throw new HttpError(404,'Catalog record not found.');return record;}
function editableValues(definition:CatalogDefinition,record:Record<string,unknown>){
  const data:Record<string,unknown>={};
  for(const field of Object.keys(definition.data.shape))if(record[field]!==undefined)data[field]=record[field];
  for(const field of definition.numericFields??[])if(typeof data[field]==='string')data[field]=Number(data[field]);
  return data;
}
export const catalogCrudCapabilities:Capability[]=definitions.flatMap(definition=>{
  const prefix=`catalog.${definition.key}`,output=responseSchema(definition),permission=`${definition.page} page and ${definition.moduleSlug} view/action; existing API role and object boundaries`,common={version:1,module:definition.module,permission,pageAnyOf:[definition.page]};
  const fields=['id',...Object.keys(definition.data.shape),'createdAt','updatedAt','createdBy','updatedBy'];
  const numeric=['financeVendorId','financeClientId','sortOrder',...(definition.numericFields??[])],queryInput=catalogQuerySchema(fields);
  const queryOutput=z.strictObject({rows:z.array(z.record(z.string(),z.json())),columns:z.array(z.string()),total:z.number().int().min(0),loaded:z.number().int().min(0),page:z.number().int().positive(),pageSize:z.number().int().positive(),hasMore:z.boolean()});
  const list:Capability={...common,name:prefix,description:'Search and filter the permitted catalog with all/any conditions, stable multi-column sorting and selected columns. Pagination applies after filtering. Large API responses fail explicitly rather than reporting incomplete totals.',risk:'read',input:queryInput,output:queryOutput,moduleActions:[[definition.moduleSlug,'view']],backend:`GET ${definition.path}`,
    request:()=>({capability:prefix,method:'GET',path:definition.path+'?format=table',write:false}),
    projectRead:(payload,raw)=>{const input=queryInput.parse(raw),selection=selectCatalogRows(catalogRows(payload),input,fields,numeric),start=(input.page-1)*input.pageSize;return {rows:selection.selected.slice(start,start+input.pageSize).map(selection.project),columns:selection.columns,total:selection.total,loaded:selection.loaded,page:input.page,pageSize:input.pageSize,hasMore:start+input.pageSize<selection.total};}};
  const exportInput=queryInput.omit({page:true,pageSize:true});
  const exportCapability:Capability={...common,name:prefix+'.export',description:'Return a UTF-8 CSV of all matching permitted catalog rows, using the same filters, selected columns and sorting as the catalog search. Spreadsheet formula-like text is escaped. This is a bounded inline export, never a server file path or credential-bearing download.',risk:'read',input:exportInput,output:z.strictObject({filename:z.string(),mimeType:z.literal('text/csv; charset=utf-8'),rows:z.number().int().min(0),columns:z.array(z.string()),text:z.string()}),moduleActions:[[definition.moduleSlug,'view']],backend:`GET ${definition.path}`,
    request:()=>({capability:prefix+'.export',method:'GET',path:definition.path+'?format=table',write:false}),
    projectRead:(payload,raw)=>{const input=queryInput.parse({...exportInput.parse(raw),page:1,pageSize:200}),selection=selectCatalogRows(catalogRows(payload),input,fields,numeric);return {filename:'omnilodge-'+definition.key+'.csv',mimeType:'text/csv; charset=utf-8',rows:selection.total,columns:selection.columns,text:'\ufeff'+[selection.columns,...selection.selected.map(row=>selection.columns.map(field=>row[field]))].map(row=>row.map(catalogCsvCell).join(',')).join('\r\n')+'\r\n'};}};
  const createInput=z.strictObject({data:definition.data,reason});
  const updateInput=z.strictObject({id,changes:definition.data.partial().refine(value=>Object.keys(value).length>0,'Choose at least one editable field.'),reason});
  const deleteInput=z.strictObject({id,reason});
  const detail:Capability={...common,name:prefix+'.details',description:'Read the exact catalog record with its current editable fields and revision. Does not change it.',risk:'read',input:z.strictObject({id}),output,moduleActions:[[definition.moduleSlug,'view']],backend:`GET ${definition.path}/:id`,
    request:raw=>({capability:prefix+'.details',method:'GET',path:`${definition.path}/${z.strictObject({id}).parse(raw).id}`,write:false})};
  const create:Capability={...common,name:prefix+'.create',recovery:'transactional-database-receipt-v1',description:'Create one catalog record using the existing application validation. Review the exact fields and any matching names first; no credentials or arbitrary model fields are accepted.',roles:definition.writeRoles,risk:'high-impact',input:createInput,output,moduleActions:[[definition.moduleSlug,'view'],[definition.moduleSlug,'create']],backend:`POST ${definition.path}`,
    preview:async(accessToken,raw)=>{
      const p=createInput.parse(raw),existing=rows(await readData(accessToken,prefix+'.create',definition.path+'?format=table')).sort((a,b)=>Number(a.id)-Number(b.id));
      const body=await actorBody(accessToken,definition,p.data,true),matches=existing.filter(r=>String(r.name??'').toLowerCase()===String(p.data.name).toLowerCase()).map(r=>({id:r.id,name:r.name}));
      return {summary:`Create ${definition.module}: ${p.data.name}`,before:{existingRecords:existing.length,matchingNames:matches},change:{data:p.data,reason:p.reason},effects:['The existing catalog validation and foreign-key rules apply.','No customer communication is sent.'],guard:{catalogFingerprint:resultDigest(existing),body},request:{capability:prefix+'.create',method:'POST',path:definition.path,body,write:true}};
    }};
  const update:Capability={...common,name:prefix+'.update',recovery:'transactional-database-receipt-v1',description:'Update selected fields on a reviewed catalog record. Unchanged editable fields are preserved. An atomic row lock and full-record digest reject concurrent edits before saving.',roles:definition.writeRoles,risk:'high-impact',input:updateInput,output,moduleActions:[[definition.moduleSlug,'view'],[definition.moduleSlug,'update']],backend:`PUT ${definition.path}/:id`,
    preview:async(accessToken,raw)=>{
      const p=updateInput.parse(raw),before=matchingRecord(await readData(accessToken,prefix+'.update',`${definition.path}/${p.id}`),p.id);
      const values=definition.data.parse({...editableValues(definition,before),...p.changes}),body={...await actorBody(accessToken,definition,values,false),expectedRecordDigest:catalogRecordDigest(before)};
      return {summary:`Update ${definition.module} #${p.id}`,before,change:{fields:p.changes,reason:p.reason},effects:['Only editable catalog fields are submitted.','A changed or deleted source record rejects this action atomically.','Active flags can disable or restore records where the catalog supports them.'],guard:{before,body},request:{capability:prefix+'.update',method:'PUT',path:`${definition.path}/${p.id}`,body,write:true}};
    }};
  const remove:Capability={...common,name:prefix+'.delete',recovery:'transactional-database-receipt-v1',description:'Permanently delete the exact reviewed catalog record if the existing application permits it. Dependencies can block deletion. This does not promise a restore of IDs or references.',roles:definition.writeRoles,risk:'destructive',input:deleteInput,output,moduleActions:[[definition.moduleSlug,'view'],[definition.moduleSlug,'delete']],backend:`DELETE ${definition.path}/:id`,
    preview:async(accessToken,raw)=>{
      const p=deleteInput.parse(raw),before=matchingRecord(await readData(accessToken,prefix+'.delete',`${definition.path}/${p.id}`),p.id),body={expectedRecordDigest:catalogRecordDigest(before)};
      return {summary:`Delete ${definition.module} #${p.id}`,before,change:{deleteId:p.id,reason:p.reason},effects:['This is a permanent catalog deletion.','The existing database dependencies and business checks can refuse it.','No automatic recreation or provider rollback is attempted.'],guard:{before,body},request:{capability:prefix+'.delete',method:'DELETE',path:`${definition.path}/${p.id}`,body,write:true}};
    }};
  return [list,exportCapability,detail,create,update,remove];
});
