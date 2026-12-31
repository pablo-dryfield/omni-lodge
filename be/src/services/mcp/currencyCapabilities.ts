import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';
import {currencyRecordDigest} from '../currencyMutationService.js';
import {read,readData,query,type Capability} from './contracts.js';
import {catalogQuerySchema,catalogRows,selectCatalogRows,catalogCsvCell} from './catalogQuery.js';

const code=z.string().regex(/^[A-Z]{3}$/),reason=z.string().trim().min(3).max(2000);
const rate=z.number().finite().min(0.000001).max(999999.999999);
const values=z.strictObject({name:z.string().trim().min(1).max(120),exchangeRateToPln:rate,isActive:z.boolean()});
const numericRate=z.union([z.number(),z.string().regex(/^\d+(?:\.\d+)?$/)]);
const currency=z.looseObject({code,name:z.string(),exchangeRateToPln:numericRate,isActive:z.boolean(),lastRateUpdatedAt:z.string().nullable(),createdAt:z.string(),updatedAt:z.string()});
const fields=['code','name','exchangeRateToPln','isActive','lastRateUpdatedAt','createdAt','updatedAt'] as const;
const searchInput=catalogQuerySchema(fields),exportInput=searchInput.omit({page:true,pageSize:true});
const policy={version:1,module:'Currencies',roles:['admin'],pageAnyOf:['settings-product-prices'],
  permission:'Existing administrator role, Product Prices/Currencies settings page and company-wide account boundary. Native currency validation and foreign keys remain authoritative.'};
const base='/api/currencies';
function selection(payload:unknown,input:z.infer<typeof searchInput>){
  return selectCatalogRows(catalogRows(payload),input,fields,['exchangeRateToPln'],{searchFields:['code','name'],stableField:'code',dateFields:['lastRateUpdatedAt']});
}
async function current(accessToken:string,capability:string,currencyCode:string){
  const rows=catalogRows(await readData(accessToken,capability,base));
  const record=rows.find(row=>row.code===currencyCode);
  if(!record)throw new HttpError(404,'Currency not found.');
  return currency.parse(record);
}
const createInput=z.strictObject({code,...values.shape,reason});
const updateInput=z.strictObject({code,changes:values.partial().refine(v=>Object.keys(v).length>0,'Choose at least one editable currency field.'),note:z.string().max(1000).optional(),reason});
const deletion=z.looseObject({currency,sourceHash:z.string().regex(/^[a-f0-9]{64}$/),canDelete:z.boolean(),blockers:z.array(z.string()),rateHistory:z.number().int().min(0),financeAccounts:z.number().int().min(0),productPrices:z.number().int().min(0),effects:z.array(z.string())});
const path=(currencyCode:string)=>base+'/'+encodeURIComponent(currencyCode);

export const currencyCapabilities:Capability[]=[
  {...policy,name:'catalog.currencies',risk:'read',description:'Search all configured currencies with all/any column conditions, code/name search, stable sorting, selected columns and pagination. Rates express PLN per unit; no rate is changed.',backend:'GET /api/currencies',input:searchInput,
    output:z.strictObject({rows:z.array(z.record(z.string(),z.json())),columns:z.array(z.string()),total:z.number().int().min(0),loaded:z.number().int().min(0),page:z.number().int().positive(),pageSize:z.number().int().positive(),hasMore:z.boolean()}),
    request:()=>({capability:'catalog.currencies',method:'GET',path:base,write:false}),
    projectRead:(payload,raw)=>{const p=searchInput.parse(raw),s=selection(payload,p),start=(p.page-1)*p.pageSize;return {rows:s.selected.slice(start,start+p.pageSize).map(s.project),columns:s.columns,total:s.total,loaded:s.loaded,page:p.page,pageSize:p.pageSize,hasMore:start+p.pageSize<s.total};}},
  {...policy,name:'catalog.currencies.export',risk:'read',description:'Export matching authorized currency rows as bounded inline UTF-8 CSV using the same column filters and sorting. Does not export a server path or credentials.',backend:'GET /api/currencies',input:exportInput,
    output:z.strictObject({filename:z.string(),mimeType:z.literal('text/csv; charset=utf-8'),rows:z.number().int().min(0),columns:z.array(z.string()),text:z.string()}),
    request:()=>({capability:'catalog.currencies.export',method:'GET',path:base,write:false}),
    projectRead:(payload,raw)=>{const s=selection(payload,searchInput.parse({...exportInput.parse(raw),page:1,pageSize:200}));return {filename:'omnilodge-currencies.csv',mimeType:'text/csv; charset=utf-8',rows:s.total,columns:s.columns,text:'\ufeff'+[s.columns,...s.selected.map(row=>s.columns.map(field=>row[field]))].map(row=>row.map(catalogCsvCell).join(',')).join('\r\n')+'\r\n'};}},
  {...policy,name:'catalog.currencies.details',risk:'read',description:'Read the exact configured currency by its ISO code with its current rate, active flag and revision.',backend:'GET /api/currencies',input:z.strictObject({code}),output:currency,
    request:()=>({capability:'catalog.currencies.details',method:'GET',path:base,write:false}),
    projectRead:(payload,raw)=>{const p=z.strictObject({code}).parse(raw),record=catalogRows(payload).find(row=>row.code===p.code);if(!record)throw new HttpError(404,'Currency not found.');return currency.parse(record);}},
  read({...policy,name:'catalog.currencies.options',pageAnyOf:['settings-product-prices','finance'],roles:undefined,
    description:'Read active currency choices used by the existing finance-account and product-price forms. Does not expose inactive currencies or change rates.',permission:'Existing Finance or Product Prices page and native authenticated options/product/account boundaries',backend:'GET /api/currencies/options',input:z.strictObject({}),path:()=>base+'/options'}),
  read({...policy,name:'catalog.currencies.history',description:'Read saved currency rate history in stable newest-first pages, including effective time, source, note and actor. hasMore/nextOffset indicate older history. Does not obtain live market rates or alter historical entries.',backend:'GET /api/currencies/:code/history',input:z.strictObject({code,limit:z.number().int().min(1).max(200).default(50),offset:z.number().int().min(0).max(1000000).default(0)}),path:p=>query(path(p.code)+'/history',{limit:p.limit,offset:p.offset})}),
  read({...policy,name:'catalog.currencies.deletion_preview',description:'Preview exact currency deletion dependencies and cascading rate-history removal without deleting anything. PLN and currencies used by finance accounts or product prices remain blocked.',backend:'GET /api/currencies/:code/deletion-preview',input:z.strictObject({code}),path:p=>path(p.code)+'/deletion-preview'}),
  {...policy,name:'catalog.currencies.create',risk:'high-impact',recovery:'transactional-database-receipt-v1',description:'Create one reviewed currency and its initial manual rate history atomically. Rate means PLN per currency unit; PLN is always one. Does not convert historical bookings or request a provider rate.',backend:'POST /api/currencies',input:createInput,output:currency,
    preview:async(accessToken,raw)=>{const p=createInput.parse(raw),rows=catalogRows(await readData(accessToken,'catalog.currencies.create',base));
      if(rows.some(row=>row.code===p.code))throw new HttpError(409,'This currency already exists. Review an update instead.');
      const {reason:why,...body}=p;if(p.code==='PLN')body.exchangeRateToPln=1;
      return {summary:'Create currency '+p.code,before:{matchingCode:null},change:{...body,reason:why},guard:{matchingCode:null,body},effects:['Saves the currency and initial manual rate history in one transaction.','The PLN rate is always 1; other rates apply to existing future calculation workflows, not a rewrite of historical payments.'],request:{capability:'catalog.currencies.create',method:'POST',path:base,body,write:true}};}},
  {...policy,name:'catalog.currencies.update',risk:'high-impact',recovery:'transactional-database-receipt-v1',description:'Update selected fields of one reviewed currency, preserving unspecified fields. A changed rate and its manual history commit together. Native PLN rules, source locking and recovery receipts apply; no historical booking amount is rewritten.',backend:'PUT /api/currencies/:code',input:updateInput,output:currency,
    preview:async(accessToken,raw)=>{const p=updateInput.parse(raw),before=await current(accessToken,'catalog.currencies.update',p.code);
      const body={name:before.name,exchangeRateToPln:Number(before.exchangeRateToPln),isActive:before.isActive,...p.changes,...(p.note!==undefined?{note:p.note}:{}),expectedRecordDigest:currencyRecordDigest(before)};
      if(p.code==='PLN')body.exchangeRateToPln=1;
      return {summary:'Update currency '+p.code,before,change:{fields:{...p.changes,...(p.code==='PLN'&&p.changes.exchangeRateToPln!==undefined?{exchangeRateToPln:1}:{})},note:p.note??null,reason:p.reason},guard:{before,body},effects:['A rate change records native manual history in the same transaction.','Deactivating removes this currency from active choices; existing account/price/booking records are retained.','PLN always has a rate of 1. No historical payment or booking amount is converted.'],request:{capability:'catalog.currencies.update',method:'PUT',path:path(p.code),body,write:true}};}},
  {...policy,name:'catalog.currencies.delete',risk:'destructive',recovery:'transactional-database-receipt-v1',description:'Permanently delete an unused reviewed currency and its saved exchange-rate history. Shows the exact dependent counts, preserves native account/price restrictions and refuses PLN. No automatic recreation restores its former history.',backend:'DELETE /api/currencies/:code',input:z.strictObject({code,reason}),output:z.null(),
    preview:async(accessToken,raw)=>{const p=z.strictObject({code,reason}).parse(raw),before=deletion.parse(await readData(accessToken,'catalog.currencies.delete',path(p.code)+'/deletion-preview'));
      if(!before.canDelete)throw new HttpError(409,before.blockers.join(' '));
      const body={expectedRecordDigest:currencyRecordDigest(before.currency),expectedDeletionSourceHash:before.sourceHash};
      return {summary:'Delete currency '+p.code,before,change:{deleteCode:p.code,reason:p.reason},guard:{before,body},effects:[...before.effects,'Deletion is permanent. A verified receipt can recover its outcome without deleting again; it is not an undo.'],request:{capability:'catalog.currencies.delete',method:'DELETE',path:path(p.code),body,write:true}};}},
];
