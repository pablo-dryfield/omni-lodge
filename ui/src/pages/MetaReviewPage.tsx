import {useEffect,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {ActionIcon,Alert,Anchor,Badge,Button,Center,Code,Group,Loader,Paper,Select,Stack,Table,Textarea,Text,Title} from '@mantine/core';
import {IconApi,IconCheck,IconHistory,IconPlayerPlay,IconTrash} from '@tabler/icons-react';
import {PageAccessGuard} from '../components/access/PageAccessGuard';
import {useModuleAccess} from '../hooks/useModuleAccess';
import axios from '../utils/axiosInstance';
import type {MetaOperation} from '../api/metaControl';
import {apiErrorMessage} from '../utils/apiErrorMessage';
type Action={id:string;name:string;feature:string;method:'GET'|'POST'|'DELETE';resourceKind?:string;createdOnly?:boolean;text?:boolean};
type ReviewStatus={expiresAt:string;testPrefix:string;actions:Action[];resources:{id:string;kind:string;created:boolean}[];imageUrl:string;testers:{messenger:boolean;instagram:boolean};testerProofs:{messenger:string|null;instagram:string|null}};
type Challenge={id:string;platform:'messenger'|'instagram';message:string;expiresAt:string;recipient:string};
const get=async<T,>(path:string):Promise<T>=>(await axios.get(`/meta-review${path}`,{timeout:45000})).data;
const post=async<T,>(path:string,body:unknown):Promise<T>=>(await axios.post(`/meta-review${path}`,body,{timeout:45000})).data;
const color=(s:string)=>s==='completed'?'teal':s==='failed'||s==='uncertain'?'red':'blue';
const json=(value:unknown)=>JSON.stringify(value,null,2);
export default function MetaReviewPage(){
  const permissions=useModuleAccess('meta-review'),cache=useQueryClient();
  const [challenge,setChallenge]=useState<Challenge|null>(null);
  const status=useQuery({queryKey:['meta-review','status'],queryFn:()=>get<ReviewStatus>('/status'),retry:false,refetchInterval:challenge?5000:false});
  const history=useQuery({queryKey:['meta-review','history'],queryFn:()=>get<{items:MetaOperation[]}>('/operations'),retry:false,enabled:Boolean(status.data)});
  const [feature,setFeature]=useState<string|null>(null),[actionId,setActionId]=useState<string|null>(null),[resource,setResource]=useState<string|null>(null),[text,setText]=useState(''),[preview,setPreview]=useState<MetaOperation|null>(null),[result,setResult]=useState<MetaOperation|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const actions=status.data?.actions??[],action=actions.find(a=>a.id===actionId),resources=(status.data?.resources??[]).filter(r=>r.kind===action?.resourceKind&&(!action?.createdOnly||r.created));
  useEffect(()=>{setActionId(null);setResource(null);setPreview(null);setResult(null);setError('');},[feature]);
  useEffect(()=>{setResource(null);setText(status.data?.testPrefix??'');setPreview(null);setResult(null);setError('');},[actionId,status.data?.testPrefix]);
  useEffect(()=>setPreview(null),[resource,text]);
  useEffect(()=>{if(challenge&&status.data?.testerProofs[challenge.platform]===challenge.id)setChallenge(null);},[challenge,status.data?.testerProofs]);
  useEffect(()=>{if(!challenge)return;const timer=window.setTimeout(()=>{setChallenge(null);setError('The linking code expired. Request a new code.');},Math.max(1,Date.parse(challenge.expiresAt)-Date.now()));return()=>window.clearTimeout(timer);},[challenge]);
  const perform=async(fn:()=>Promise<void>)=>{setBusy(true);setError('');try{await fn();}catch(e){setError(apiErrorMessage(e,'Reviewer request failed.'));}finally{setBusy(false);}};
  const prepare=()=>perform(async()=>{setPreview(await post('/prepare',{actionId,...(action?.resourceKind?{resourceId:resource}:{}),...(action?.text?{text}:{})}));setResult(null);});
  const execute=()=>perform(async()=>{if(!preview)return;const value=await post<MetaOperation>(`/operations/${preview.id}/execute`,{digest:preview.digest,confirmed:true});setResult(value);setPreview(null);await cache.invalidateQueries({queryKey:['meta-review']});});
  const open=(id:string)=>perform(async()=>{setResult(await get<MetaOperation>(`/operations/${id}`));setPreview(null);});
  const link=(platform:Challenge['platform'])=>perform(async()=>setChallenge(await post('/challenges',{platform})));
  return <PageAccessGuard pageSlug="meta-review"><Stack maw={1180} mx="auto" w="100%" gap="lg">
    <Group justify="center"><IconApi size={30}/><Title order={1}>Meta Review</Title></Group>
    {status.isLoading&&<Center><Loader/></Center>}
    {(status.error||error)&&<Alert color="red">{error||apiErrorMessage(status.error,'The reviewer workspace is unavailable.')}</Alert>}
    {status.data&&<><Text ta="center" c="dimmed">Designated test conversations and technical content only. Advertising test campaigns stay paused.</Text>
      <Paper withBorder radius="lg" p="lg"><Stack><Title order={3} ta="center">My Test Conversations</Title><Text ta="center" size="sm">Link your own real account before messaging tests. Send the one-time code to the business in a direct message. Only your conversation after linking is available here.</Text>
        <Group justify="center">{(['messenger','instagram'] as const).map(platform=><Button key={platform} variant="light" loading={busy} disabled={!permissions.canUpdate} onClick={()=>void link(platform)}>{status.data?.testers[platform]?'Relink':'Link'} {platform==='messenger'?'Messenger':'Instagram'}</Button>)}</Group>
        <Group justify="center"><Badge color={status.data.testers.messenger?'teal':'gray'}>Messenger {status.data.testers.messenger?'Linked':'Not Linked'}</Badge><Badge color={status.data.testers.instagram?'teal':'gray'}>Instagram {status.data.testers.instagram?'Linked':'Not Linked'}</Badge></Group>
        {challenge&&<Alert color="blue"><Stack gap="xs"><Text ta="center">Send this exact direct message:</Text><Code block style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:480,overflow:'auto'}}>{challenge.message}</Code><Anchor ta="center" href={challenge.recipient} target="_blank" rel="noopener noreferrer">Open {challenge.platform==='messenger'?'Messenger':'Instagram'}</Anchor><Text size="sm" ta="center">Expires {new Date(challenge.expiresAt).toLocaleTimeString('en-GB')}. Waiting for the verified message…</Text></Stack></Alert>}
      </Stack></Paper>
      <Paper withBorder radius="lg" p={{base:'md',sm:'xl'}}><Stack>
        <Group justify="center"><Badge variant="light">Restricted Workspace</Badge><Text size="sm">Access expires {new Date(status.data.expiresAt).toLocaleDateString('en-GB')}</Text></Group>
        <Select label="Use Case" placeholder="Choose a use case" data={[...new Set(actions.map(a=>a.feature))].map(v=>({value:v,label:({pages:'Facebook Page',instagram:'Instagram',threads:'Threads',messenger:'Messenger',reporting:'Ads Reporting',ads:'Ads Management',catalog:'Catalog'} as Record<string,string>)[v]??v}))} value={feature} onChange={setFeature}/>
        <Select label="Action" placeholder="Choose an action" data={actions.filter(a=>a.feature===feature).map(a=>({value:a.id,label:a.name}))} value={actionId} onChange={setActionId} searchable disabled={!feature}/>
        {action?.resourceKind&&<Select label="Returned Test Resource" placeholder="Run the preceding workflow first" data={resources.map(r=>({value:r.id,label:r.id}))} value={resource} onChange={setResource} searchable/>}
        {action?.text&&<Textarea label="Technical Test Message" value={text} onChange={e=>setText(e.currentTarget.value)} autosize minRows={2} maxLength={500}/>}
        {actionId&&<Center><Button onClick={()=>void prepare()} loading={busy} disabled={!permissions.canCreate||Boolean(action?.resourceKind&&!resource)}>{action?.method==='GET'?'Review Read Request':'Review Test Action'}</Button></Center>}
      </Stack></Paper>
      {preview&&<Paper withBorder radius="lg" p="lg"><Stack><Title order={3} ta="center">Saved Request Preview</Title><Code block style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:480,overflow:'auto'}}>{json(preview.request)}</Code><Center><Button color={action?.method==='DELETE'?'red':'blue'} leftSection={action?.method==='DELETE'?<IconTrash size={18}/>:<IconPlayerPlay size={18}/>} loading={busy} disabled={!permissions.canUpdate} onClick={()=>void execute()}>{action?.method==='GET'?'Run Read Request':'Confirm Technical Test'}</Button></Center></Stack></Paper>}
      {result&&<Paper withBorder radius="lg" p="lg"><Stack><Group justify="center"><Title order={3}>Saved Result</Title><Badge color={color(result.status)} leftSection={result.status==='completed'?<IconCheck size={12}/>:undefined}>{result.status}</Badge><Text size="sm">HTTP {result.httpStatus??'Unavailable'}</Text></Group>
        {result.status==='uncertain'&&<Alert color="orange">The provider outcome is uncertain. An administrator must inspect it before another write is prepared. This action will not retry automatically.</Alert>}
        <Code block style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',maxHeight:480,overflow:'auto'}}>{json(result.result)}</Code></Stack></Paper>}
      <Paper withBorder radius="lg" p="lg"><Stack><Group justify="center"><IconHistory size={22}/><Title order={3}>My Review Operations</Title></Group>
        {history.error&&<Alert color="red">{apiErrorMessage(history.error,'Review history unavailable.')}</Alert>}
        <Table.ScrollContainer minWidth={500}><Table striped highlightOnHover><Table.Thead><Table.Tr>{['Date','Use Case','Action','Status','Details'].map(t=><Table.Th ta="center" key={t}>{t}</Table.Th>)}</Table.Tr></Table.Thead><Table.Tbody>{history.data?.items.map(o=><Table.Tr key={o.id}><Table.Td ta="center">{new Date(o.createdAt).toLocaleString('en-GB')}</Table.Td><Table.Td ta="center">{o.feature}</Table.Td><Table.Td ta="center">{o.method}</Table.Td><Table.Td ta="center"><Badge color={color(o.status)}>{o.status}</Badge></Table.Td><Table.Td ta="center"><ActionIcon variant="light" aria-label={`Open operation ${o.id}`} onClick={()=>void open(o.id)}><IconHistory size={17}/></ActionIcon></Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer>
        {!history.isLoading&&!history.data?.items.length&&<Text ta="center" c="dimmed">No Review Operations Yet</Text>}
      </Stack></Paper></>}
  </Stack></PageAccessGuard>;
}
