import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';

const scalar=z.union([z.string().max(2000),z.number().finite(),z.boolean(),z.null()]);
export function catalogQuerySchema(fields:readonly string[]){
  const field=z.enum(fields as [string,...string[]]);
  return z.strictObject({search:z.string().max(200).default(''),filters:z.array(z.strictObject({field,operator:z.enum(['equals','not_equals','contains','not_contains','is_empty','is_not_empty','in','gt','gte','lt','lte']),value:z.union([scalar,z.array(scalar).max(100)]).optional()})).max(40).default([]),
    filterMode:z.enum(['all','any']).default('all'),sort:z.array(z.strictObject({field,direction:z.enum(['asc','desc'])})).max(5).default([]),
    columns:z.array(field).min(1).max(fields.length).optional(),page:z.number().int().min(1).max(1000000).default(1),pageSize:z.number().int().min(1).max(200).default(25)});
}
export function catalogRows(payload:unknown):Record<string,unknown>[]{
  if(!Array.isArray(payload))throw new HttpError(502,'The catalog response format changed.');
  const data=payload.length===1&&payload[0]&&typeof payload[0]==='object'&&'data'in payload[0]?payload[0].data:payload;
  if(!Array.isArray(data)||data.some(row=>!row||typeof row!=='object'||Array.isArray(row)))throw new HttpError(502,'The catalog rows are unavailable.');
  return data;
}
type Query=ReturnType<ReturnType<typeof catalogQuerySchema>['parse']>;
const text=(value:unknown)=>value==null?'':String(value).toLocaleLowerCase('en');
const empty=(value:unknown)=>value==null||value==='';
export function selectCatalogRows(records:Record<string,unknown>[],input:Query,fields:readonly string[],numericFields:readonly string[],options:{searchFields?:readonly string[];stableField?:string;dateFields?:readonly string[]}={}){
  const numbers=new Set(['id','createdBy','updatedBy',...numericFields]),dates=new Set(['createdAt','updatedAt',...(options.dateFields??[])]);
  const compareValue=(field:string,value:unknown)=>{
    if(empty(value))return null;
    if(numbers.has(field)){const n=typeof value==='number'||typeof value==='string'?Number(value):NaN;if(!Number.isFinite(n))throw new HttpError(400,`Use a numeric value for ${field}.`);return n;}
    if(dates.has(field)){const n=typeof value==='string'?Date.parse(value):NaN;if(!Number.isFinite(n))throw new HttpError(400,`Use an ISO date/time for ${field}.`);return n;}
    return text(value);
  };
  const equals=(field:string,a:unknown,b:unknown)=>compareValue(field,a)===compareValue(field,b);
  const matches=(record:Record<string,unknown>,filter:Query['filters'][number])=>{
    const actual=record[filter.field],expected=filter.value;
    if(filter.operator==='is_empty')return empty(actual);
    if(filter.operator==='is_not_empty')return !empty(actual);
    if(expected===undefined)throw new HttpError(400,'This filter requires a value.');
    if(filter.operator==='in'){if(!Array.isArray(expected))throw new HttpError(400,'The in filter requires a list.');return expected.some(value=>equals(filter.field,actual,value));}
    if(Array.isArray(expected))throw new HttpError(400,'Use one value for this filter.');
    if(filter.operator==='equals'||filter.operator==='not_equals'){const same=equals(filter.field,actual,expected);return filter.operator==='equals'?same:!same;}
    if(filter.operator==='contains'||filter.operator==='not_contains'){if(typeof expected!=='string')throw new HttpError(400,'Use text for a contains filter.');const has=text(actual).includes(text(expected));return filter.operator==='contains'?has:!has;}
    if(!numbers.has(filter.field)&&!dates.has(filter.field))throw new HttpError(400,'Range filters require a numeric or date column.');
    const a=compareValue(filter.field,actual),b=compareValue(filter.field,expected);if(a===null||b===null)return false;
    return filter.operator==='gt'?Number(a)>Number(b):filter.operator==='gte'?Number(a)>=Number(b):filter.operator==='lt'?Number(a)<Number(b):Number(a)<=Number(b);
  };
  // Validate filter values even when the response is empty; a malformed query
  // must not change its meaning merely because there are currently no rows.
  for(const filter of input.filters)matches({},filter);
  const search=input.search.trim().toLocaleLowerCase('en');
  const selected=records.filter(record=>(!search||(options.searchFields??['name','description']).filter(field=>fields.includes(field)).some(field=>text(record[field]).includes(search)))&&(!input.filters.length||(input.filterMode==='any'?input.filters.some(filter=>matches(record,filter)):input.filters.every(filter=>matches(record,filter)))));
  const sort=[...input.sort,{field:options.stableField??'id',direction:'asc' as const}];
  selected.sort((left,right)=>{for(const entry of sort){const a=compareValue(entry.field,left[entry.field]),b=compareValue(entry.field,right[entry.field]);if(a===b)continue;if(a===null)return 1;if(b===null)return -1;const direction=entry.direction==='asc'?1:-1;return (typeof a==='number'&&typeof b==='number'?a-b:String(a).localeCompare(String(b),'en'))*direction;}return 0;});
  const columns=input.columns??[...fields],project=(record:Record<string,unknown>)=>Object.fromEntries(columns.filter(field=>record[field]!==undefined).map(field=>[field,record[field]]));
  return {selected,columns,project,total:selected.length,loaded:records.length};
}
export function catalogCsvCell(value:unknown){
  let cell=value==null?'':typeof value==='string'?value:JSON.stringify(value);
  if(typeof value==='string'&&(/^[\s]*[=+\-@]/.test(cell)||/^[\t\r\n]/.test(cell)))cell="'"+cell;
  return '"'+cell.replace(/"/g,'""')+'"';
}
