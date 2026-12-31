import {catalogQuerySchema,selectCatalogRows,catalogRows,catalogCsvCell} from '../mcp/catalogQuery';

const fields=['id','name','basePrice','isActive','updatedAt'];
const schema=catalogQuerySchema(fields);
const records=[{id:2,name:'Beta',basePrice:'12.50',isActive:false,updatedAt:'2026-12-30T12:00:00Z'},
  {id:3,name:'Alpha',basePrice:'25.00',isActive:true,updatedAt:'2026-12-29T12:00:00Z'},
  {id:1,name:'Alpha',basePrice:'12.50',isActive:true,updatedAt:null}];
const select=(input:unknown)=>selectCatalogRows(records,schema.parse(input),fields,['basePrice']);

test('string-key catalogs search their code and keep a stable code order and configured date semantics',()=>{
  const currencyFields=['code','name','exchangeRateToPln','lastRateUpdatedAt'];
  const rows=[{code:'USD',name:'Dollar',exchangeRateToPln:'4.000000',lastRateUpdatedAt:'2026-12-30T12:00:00Z'},
    {code:'EUR',name:'Euro',exchangeRateToPln:'4.300000',lastRateUpdatedAt:'2026-12-29T12:00:00Z'}];
  const currencySchema=catalogQuerySchema(currencyFields);
  const options={searchFields:['code','name'],stableField:'code',dateFields:['lastRateUpdatedAt']};
  expect(selectCatalogRows(rows,currencySchema.parse({}),currencyFields,['exchangeRateToPln'],options).selected.map(r=>r.code)).toEqual(['EUR','USD']);
  expect(selectCatalogRows(rows,currencySchema.parse({search:'usd'}),currencyFields,['exchangeRateToPln'],options).selected.map(r=>r.code)).toEqual(['USD']);
  expect(selectCatalogRows(rows,currencySchema.parse({filters:[{field:'lastRateUpdatedAt',operator:'gte',value:'2026-12-30T13:00:00+01:00'}]}),currencyFields,['exchangeRateToPln'],options).selected.map(r=>r.code)).toEqual(['USD']);
});
test('all/any conditions and numeric decimals preserve exact scope and stable sorting',()=>{
  const all=select({filters:[{field:'isActive',operator:'equals',value:true},{field:'basePrice',operator:'gte',value:20}]});
  expect(all.selected.map(row=>row.id)).toEqual([3]);
  const any=select({filterMode:'any',filters:[{field:'isActive',operator:'equals',value:false},{field:'basePrice',operator:'gte',value:20}],sort:[{field:'basePrice',direction:'desc'}]});
  expect(any.selected.map(row=>row.id)).toEqual([3,2]);expect(any.loaded).toBe(3);
  expect(select({sort:[{field:'name',direction:'asc'}]}).selected.map(row=>row.id)).toEqual([1,3,2]);
  expect(select({filters:[{field:'basePrice',operator:'in',value:[12.5]}]}).selected.map(row=>row.id)).toEqual([1,2]);
});
test('date ranges use actual instants and null sorting is consistent in either direction',()=>{
  expect(select({filters:[{field:'updatedAt',operator:'gte',value:'2026-12-30T13:00:00+01:00'}]}).selected.map(row=>row.id)).toEqual([2]);
  expect(select({sort:[{field:'updatedAt',direction:'desc'}]}).selected.map(row=>row.id)).toEqual([2,3,1]);
  expect(select({sort:[{field:'updatedAt',direction:'asc'}]}).selected.map(row=>row.id)).toEqual([3,2,1]);
});
test('search is literal and selection never exposes an unselected property',()=>{
  const selected=select({search:'ALP',columns:['name']});expect(selected.selected.map(selected.project)).toEqual([{name:'Alpha'},{name:'Alpha'}]);
  expect(select({search:'.*'}).total).toBe(0);expect(()=>schema.parse({columns:['password']})).toThrow();
  expect(()=>schema.parse({filters:[{field:'constructor',operator:'equals',value:1}]})).toThrow();
});
test('invalid range/filter values fail even against an empty catalog',()=>{
  for(const filter of [{field:'name',operator:'gt',value:'Alpha'},{field:'basePrice',operator:'gte',value:'not a number'},
    {field:'updatedAt',operator:'gte',value:'not a date'},{field:'name',operator:'in',value:'one'},
    {field:'name',operator:'equals'},{field:'name',operator:'contains',value:null}]){
    expect(()=>selectCatalogRows([],schema.parse({filters:[filter]}),fields,['basePrice'])).toThrow();
  }
  expect(catalogRows([{data:records}])).toBe(records);expect(()=>catalogRows([{data:null}])).toThrow();
});
test('CSV preserves text, quotes and line breaks while neutralizing spreadsheet formulas',()=>{
  expect(catalogCsvCell('=HYPERLINK("bad")')).toBe('"\'=HYPERLINK(""bad"")"');
  expect(catalogCsvCell('  +1+1')).toBe('"\'  +1+1"');expect(catalogCsvCell('@SUM(1)')).toBe('"\'@SUM(1)"');
  expect(catalogCsvCell('\tmalicious')).toBe('"\'\tmalicious"');expect(catalogCsvCell('one,"two"\nthree')).toBe('"one,""two""\nthree"');
  expect(catalogCsvCell(25)).toBe('"25"');expect(catalogCsvCell(null)).toBe('""');
});
