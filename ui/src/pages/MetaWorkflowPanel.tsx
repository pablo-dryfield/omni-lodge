import {useEffect,useMemo,useRef,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {ActionIcon,Alert,Autocomplete,Badge,Button,Center,Checkbox,Code,Group,NumberInput,Pagination,Paper,ScrollArea,Select,SimpleGrid,Stack,Table,Text,Textarea,TextInput,Title} from '@mantine/core';
import {IconArrowDown,IconArrowUp,IconDownload,IconPlayerPlay} from '@tabler/icons-react';
import {Bar,BarChart,CartesianGrid,ResponsiveContainer,Tooltip,XAxis,YAxis} from 'recharts';
import {metaGet,metaPost,type MetaCredential,type MetaFeature,type MetaOperation,type MetaStatus,type MetaWorkflowField} from '../api/metaControl';
import {apiErrorMessage} from '../utils/apiErrorMessage';

const object=(v:unknown):Record<string,any>=>v&&typeof v==='object'&&!Array.isArray(v)?v as Record<string,any>:{};
const pretty=(v:unknown)=>JSON.stringify(v,null,2);
const text=(v:unknown)=>v===null||v===undefined?'':typeof v==='object'?JSON.stringify(v):String(v);
const label=(v:string)=>v.replace(/_/g,' ').replace(/\b\w/g,c=>c.toUpperCase());
export function metaResultData(operation:MetaOperation|null){return object(object(operation?.result).data);}
function Json({value}:{value:unknown}){return <ScrollArea.Autosize mah={350}><Code block className="meta-json">{pretty(value)}</Code></ScrollArea.Autosize>;}

function Field({field,value,onChange,disabled}:{field:MetaWorkflowField;value:unknown;onChange:(v:unknown)=>void;disabled:boolean}){
  const props={label:field.label,description:field.description,required:field.required,disabled};
  if(field.type==='boolean')return <Checkbox mt="md" label={field.label} checked={value===true} onChange={e=>onChange(e.currentTarget.checked)} disabled={disabled}/>;
  if(field.type==='number')return <NumberInput {...props} min={field.min} max={field.max} allowDecimal={false} value={typeof value==='number'||typeof value==='string'?value:''} onChange={onChange}/>;
  if(field.type==='select')return <Select {...props} data={field.options??[]} value={typeof value==='string'?value:null} onChange={onChange} searchable/>;
  if(field.type==='textarea'||field.type==='json')return <Textarea {...props} value={typeof value==='string'?value:pretty(value)} onChange={e=>onChange(e.currentTarget.value)} autosize minRows={field.type==='json'?3:2} maxRows={12}/>;
  return <TextInput {...props} type={field.type==='date'?'date':field.type==='url'?'url':'text'} value={text(value)} onChange={e=>onChange(e.currentTarget.value)} maxLength={10000}/>;
}
type Tool={name:string;description?:string;inputSchema?:{type?:string;properties?:Record<string,Record<string,any>>;required?:string[]};annotations?:{readOnlyHint?:boolean}};
function toolFields(tool?:Tool):MetaWorkflowField[]{
  return Object.entries(tool?.inputSchema?.properties??{}).map(([key,s])=>({key,label:s.title??label(key),location:'body',required:tool?.inputSchema?.required?.includes(key)??false,
    type:s.enum?'select':s.type==='boolean'?'boolean':['integer','number'].includes(s.type)?'number':['array','object'].includes(s.type)?'json':'text',
    defaultValue:s.default??(s.type==='boolean'?false:s.type==='object'?{}:s.type==='array'?[]:''),options:s.enum?.map(String),min:s.minimum,max:s.maximum,description:s.description}));
}

export default function MetaWorkflowPanel({status,feature,onFeature}:{status:MetaStatus;feature?:MetaFeature;onFeature:(v:string|null)=>void}){
  const client=useQueryClient(),epoch=useRef(0);
  const [workflowId,setWorkflowId]=useState<string|null>(null),[asset,setAsset]=useState<string|null>(null),[resource,setResource]=useState(''),[credential,setCredential]=useState<MetaCredential>('page');
  const [values,setValues]=useState<Record<string,unknown>>({}),[reason,setReason]=useState(''),[busy,setBusy]=useState(false),[error,setError]=useState(''),[preview,setPreview]=useState<MetaOperation|null>(null),[result,setResult]=useState<MetaOperation|null>(null);
  const [tools,setTools]=useState<Tool[]>([]),[toolName,setToolName]=useState<string|null>(null),[argumentsValue,setArguments]=useState<Record<string,unknown>>({});
  const workflows=status.workflows?.filter(w=>w.feature===feature?.id)??[],workflow=workflows.find(w=>w.id===workflowId),tool=tools.find(t=>t.name===toolName),fields=toolFields(tool);
  const availability=status.availability?.[feature?.id??''];
  const resources=useQuery({queryKey:['meta-control','resources',feature?.id,asset,credential],queryFn:()=>metaGet<{items:{id:string}[]}>('/resources',{feature:feature?.id,assetId:asset,credential}),enabled:Boolean(feature&&asset&&feature.id!=='embeds'),gcTime:0});
  useEffect(()=>{
    epoch.current++;setWorkflowId(status.workflows?.find(w=>w.feature===feature?.id)?.id??null);setCredential(feature?.credential??'page');
    setAsset(feature?.id==='embeds'||feature?.id==='threads'?'me':feature?.id==='instagram'?status.instagramId:feature?.credential==='page'?status.pageId:null);
    setResource('');setResult(null);setTools([]);setToolName(null);setError('');setPreview(null);
  },[feature?.id,feature?.credential,status.workflows,status.pageId,status.instagramId]);
  useEffect(()=>{setValues(Object.fromEntries((workflow?.fields??[]).map(f=>[f.key,f.defaultValue])));setPreview(null);setError('');setResult(null);},[workflow]);
  useEffect(()=>{epoch.current++;setPreview(null);},[workflowId,asset,resource,credential,values,reason,argumentsValue,toolName]);
  useEffect(()=>{setResult(null);},[asset,credential,values]);
  useEffect(()=>setArguments(Object.fromEntries(fields.map(f=>[f.key,f.defaultValue]))),[toolName]); // eslint-disable-line react-hooks/exhaustive-deps
  const perform=async(after?:string)=>{
    const current=epoch.current;setBusy(true);setError('');setPreview(null);
    try{
      let effective=values;
      if(feature?.id==='ads-mcp'&&workflowId==='call-tool'){
        const args:Record<string,unknown>={};
        for(const f of fields){let value=argumentsValue[f.key];if(value===''||value===undefined){if(f.required)throw new Error(`${f.label} is required.`);continue;}
          if(f.type==='json'&&typeof value==='string')value=JSON.parse(value);args[f.key]=value;}
        effective={name:toolName,arguments:args};
      }
      const saved=await metaPost<MetaOperation>('/workflows/prepare',{feature:feature?.id,workflowId,assetId:asset,resourceId:resource,credential,values:effective,reason,...(after?{after}:{})});
      if(current!==epoch.current)return;
      if(workflow?.requiresConfirmation){setPreview(saved);return;}
      const outcome=await metaPost<MetaOperation>(`/operations/${saved.id}/execute`,{digest:saved.digest,confirmed:true});
      if(current!==epoch.current)return;
      setResult(outcome);
      if(feature?.id==='ads-mcp')setTools(previous=>[...new Map([...previous,...(metaResultData(outcome).tools??[])].map((t:Tool)=>[t.name,t])).values()]);
      await client.invalidateQueries({queryKey:['meta-control','resources']});
    }catch(e){if(current===epoch.current)setError(apiErrorMessage(e,e instanceof Error?e.message:'The request did not complete.'));}finally{setBusy(false);}
  };
  const confirm=async()=>{
    if(!preview)return;const current=epoch.current;setBusy(true);setError('');
    const submitted=preview;setPreview(null); // Consume before dispatch; no automatic retry after a transport failure.
    try{const outcome=await metaPost<MetaOperation>(`/operations/${submitted.id}/execute`,{digest:submitted.digest,confirmed:true});if(current===epoch.current)setResult(outcome);}
    catch(e){setError(`${apiErrorMessage(e,'The response was not received.')} Check operation history before attempting this action again.`);}
    finally{setBusy(false);await client.invalidateQueries({queryKey:['meta-control','history']});await client.invalidateQueries({queryKey:['meta-control','resources']});}
  };
  const data=metaResultData(result),after=data.nextCursor??(data.paging?.next?data.paging?.cursors?.after:null);
  const facebookLinkedRequired=credential==='instagram'&&workflow?.directInstagramSupported===false;
  const missing=facebookLinkedRequired?[]:workflow?.scopes.filter(s=>{const scopes=status.credentials[credential]?.health?.scopes;return Array.isArray(scopes)&&!scopes.includes(credential==='instagram'?(s==='instagram_basic'?'instagram_business_basic':s.replace(/^instagram_/,'instagram_business_')):s);})??[];
  return <Stack><Paper withBorder p={{base:'sm',sm:'lg'}} radius="lg"><Stack>
    <Title order={3} ta="center">{feature?.name??'Choose a Use Case'}</Title>
    {error&&<Alert color="red" role="alert">{error}</Alert>}
    {availability?.status!=='ready'&&availability?.message&&<Alert color={availability.blocked?'orange':'blue'}>{availability.message}</Alert>}
    <SimpleGrid cols={{base:1,sm:2}}><Select label="Use Case" data={status.features.map(f=>({value:f.id,label:f.name}))} value={feature?.id??null} onChange={onFeature} disabled={busy} searchable/>
      <Select label="Action" data={workflows.map(w=>({value:w.id,label:w.name}))} value={workflowId} onChange={setWorkflowId} disabled={busy} searchable/>
      {feature?.id!=='embeds'&&<Select label="Parent Asset" data={[...new Set([...status.allowedAssets,...(['threads','instagram','fundraisers','app-ads'].includes(feature?.id??'')?['me']:[])])]} value={asset} onChange={v=>{setAsset(v);setResource('');}} disabled={busy} searchable/>}
      {feature&&feature.id!=='embeds'&&<Select label="Connection" data={(feature.host==='threads'?['threads']:feature.id==='instagram'?['page','instagram','user','system']:feature.credential==='page'?['page','user','system']:['user','system']).map(v=>({value:v,label:label(v)}))} value={credential} onChange={v=>{setCredential(v as MetaCredential);setResource('');if(feature.id==='instagram')setAsset(v==='instagram'?'me':status.instagramId);}} disabled={busy}/>}
      {workflow?.resourceRequired&&<Autocomplete label="Selected Resource" placeholder="Browse the parent first" data={resources.data?.items.map(i=>i.id)??[]} value={resource} onChange={setResource} disabled={busy}/>}
    </SimpleGrid>
    {feature?.id==='ads-mcp'&&workflowId==='call-tool'?<><Select label="Official Tool" searchable value={toolName} data={tools.map(t=>({value:t.name,label:t.name}))} onChange={setToolName} disabled={busy} placeholder="Discover official tools first"/>{tool?.description&&<Text size="sm">{tool.description}</Text>}<SimpleGrid cols={{base:1,sm:2}}>{fields.map(f=><Field key={f.key} field={f} value={argumentsValue[f.key]} onChange={v=>setArguments(a=>({...a,[f.key]:v}))} disabled={busy}/>)}</SimpleGrid></>:
      <SimpleGrid cols={{base:1,sm:2}}>{workflow?.fields.filter(f=>!f.key.startsWith('$date')||values.date_preset==='custom').map(f=><Field key={f.key} field={f} value={values[f.key]} onChange={v=>setValues(a=>({...a,[f.key]:v}))} disabled={busy}/>)}</SimpleGrid>}
    {workflow?.requiresConfirmation&&<Textarea label="Reason" required value={reason} onChange={e=>setReason(e.currentTarget.value)} disabled={busy} maxLength={500}/>}
    {facebookLinkedRequired&&<Alert color="orange">Use the Facebook-linked Page or User connection for this action.</Alert>}
    {missing.length>0&&<Alert color="orange">Additional permissions required: {missing.join(', ')}</Alert>}
    {workflow?.requiresConfirmation&&!status.writesEnabled&&<Badge color="orange" mx="auto">Writes Disabled In Control Panel</Badge>}
    <Center><Button leftSection={<IconPlayerPlay size={16}/>} loading={busy} disabled={!workflow||!asset||availability?.blocked||facebookLinkedRequired||Boolean(missing.length)||(workflow.requiresConfirmation&&(!status.writesEnabled||!reason.trim()))||(workflowId==='call-tool'&&!toolName)} onClick={()=>perform()}>{workflow?.requiresConfirmation?'Review Action':'Load Results'}</Button></Center>
  </Stack></Paper>
    {preview&&<Paper withBorder p="lg" radius="lg"><Stack><Title order={3} ta="center">Review Before Confirming</Title><Alert color="orange">This action changes Meta. Check the target, content and any budget or financial effect before confirming.</Alert><Json value={preview.request}/><Text size="xs" ta="center">Preview expires {new Date(preview.expiresAt).toLocaleString()}</Text><Center><Button color={preview.method==='DELETE'?'red':'blue'} loading={busy} onClick={confirm}>Confirm Action</Button></Center></Stack></Paper>}
    {result&&<Paper withBorder radius="lg" p={{base:'sm',sm:'lg'}}><Stack><Group justify="center"><Title order={3}>Results</Title><Badge color={result.status==='completed'?'green':result.status==='uncertain'?'orange':'red'}>{result.status}</Badge></Group>
      {object(result.result).message&&<Alert color={result.status==='uncertain'?'orange':'red'}>{object(result.result).message}</Alert>}
      {result.status==='uncertain'&&<Alert color="orange">Check Meta and record the outcome in History. This action will not be retried automatically.</Alert>}
      <MetaResults data={data} reporting={feature?.id==='reporting'} onResource={setResource}/>
      {typeof result.presentationHtml==='string'&&<iframe title="Static Embed Preview" sandbox="" referrerPolicy="no-referrer" srcDoc={`<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><style>body{font-family:system-ui;text-align:center;overflow-wrap:anywhere;padding:16px}</style>${result.presentationHtml}`} style={{width:'100%',height:350,border:'1px solid #dee2e6',borderRadius:12}}/>}
      {after&&<Center><Button variant="light" loading={busy} onClick={()=>perform(after)}>Next Provider Page</Button></Center>}
      <details><summary>Saved Provider Response</summary><Json value={result.result}/></details>
    </Stack></Paper>}
  </Stack>;
}

export function MetaResults({data,reporting,onResource}:{data:Record<string,any>;reporting:boolean;onResource:(id:string)=>void}){
  const [search,setSearch]=useState(''),[sort,setSort]=useState<{key:string;descending:boolean}|null>(null),[page,setPage]=useState(1),[limit,setLimit]=useState('25');
  const rows:Record<string,any>[]=Array.isArray(data.data)?data.data.map(object):Array.isArray(data.tools)?data.tools.map(object):Object.keys(data).length?[data]:[];
  const columns=[...new Set(rows.flatMap(r=>Object.keys(r)))].filter(k=>!['paging','html','inputSchema','annotations'].includes(k)).slice(0,30);
  const filtered=useMemo(()=>{
    const result=rows.filter(row=>text(row).toLowerCase().includes(search.toLowerCase()));
    if(sort)result.sort((a,b)=>{const x=a[sort.key],y=b[sort.key];const diff=typeof x==='number'&&typeof y==='number'?x-y:text(x).localeCompare(text(y),undefined,{numeric:true});return sort.descending?-diff:diff;});return result;
  },[data,search,sort]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(()=>setPage(1),[data,search,sort,limit]);
  const exportRows=()=>{
    const cell=(v:unknown)=>{let value=text(v);if(/^[=+\-@\t\r]/.test(value))value=`'${value}`;return `"${value.replace(/"/g,'""')}"`;};
    const csv=[columns.map(cell).join(','),...filtered.map(row=>columns.map(c=>cell(row[c])).join(','))].join('\r\n');
    const url=URL.createObjectURL(new Blob(['\uFEFF',csv],{type:'text/csv;charset=utf-8'}));const a=document.createElement('a');a.href=url;a.download='meta-loaded-results.csv';a.click();URL.revokeObjectURL(url);
  };
  const chart=reporting?filtered.map((row,index)=>({name:row.date_start??row.campaign_name??row.ad_name??String(index+1),spend:Number(row.spend),clicks:Number(row.clicks),impressions:Number(row.impressions)})).filter(r=>Number.isFinite(r.spend)):[];
  return <Stack><Group justify="space-between"><TextInput aria-label="Search loaded records" placeholder="Search loaded records" value={search} onChange={e=>setSearch(e.currentTarget.value)} style={{flex:1,minWidth:160}}/><ActionIcon aria-label="Export loaded records" variant="light" onClick={exportRows} disabled={!filtered.length}><IconDownload size={18}/></ActionIcon></Group>
    {chart.length>0&&<div role="img" aria-label="Spend for loaded result rows" style={{width:'100%',height:260}}><ResponsiveContainer><BarChart data={chart} margin={{top:8,right:16,left:0,bottom:8}}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="name"/><YAxis/><Tooltip/><Bar dataKey="spend" name="Spend (Account Currency)" fill="#228be6"/></BarChart></ResponsiveContainer></div>}
    {!filtered.length?<Center p="lg"><Text c="dimmed">No Results Found</Text></Center>:<ScrollArea><Table striped highlightOnHover withTableBorder><Table.Thead><Table.Tr>{columns.map(c=><Table.Th ta="center" key={c}><Button variant="subtle" size="compact-xs" onClick={()=>setSort({key:c,descending:sort?.key===c?!sort.descending:false})} rightSection={sort?.key===c?sort.descending?<IconArrowDown size={12}/>:<IconArrowUp size={12}/>:undefined}>{label(c)}</Button></Table.Th>)}</Table.Tr></Table.Thead><Table.Tbody>{filtered.slice((page-1)*Number(limit),page*Number(limit)).map((row,i)=><Table.Tr key={i}>{columns.map(c=><Table.Td ta="center" key={c} maw={360} style={{overflowWrap:'anywhere'}}>{c==='id'&&/^\d[\d_]*$/.test(String(row[c]))?<Button size="compact-xs" variant="subtle" onClick={()=>onResource(String(row[c]))}>{row[c]}</Button>:text(row[c]).slice(0,1500)}</Table.Td>)}</Table.Tr>)}</Table.Tbody></Table></ScrollArea>}
    <Group justify="center"><Text size="sm" c="dimmed">{filtered.length} Loaded Records</Text><Pagination total={Math.max(1,Math.ceil(filtered.length/Number(limit)))} value={page} onChange={setPage}/><Select aria-label="Records per page" w={85} data={['10','25','50','100']} value={limit} onChange={v=>setLimit(v??'25')}/></Group>
  </Stack>;
}
