import {useEffect,useState} from 'react';
import {useQuery,useQueryClient} from '@tanstack/react-query';
import {ActionIcon,Alert,Anchor,Badge,Button,Card,Center,Checkbox,Group,Loader,Modal,Pagination,Select,SimpleGrid,Stack,Table,Tabs,Text,Textarea,TextInput,Title,Tooltip} from '@mantine/core';
import {DateTimePicker} from '@mantine/dates';
import {useMediaQuery} from '@mantine/hooks';
import {IconArrowDown,IconArrowUp,IconBrandFacebook,IconBrandInstagram,IconBrandThreads,IconCalendarTime,IconExternalLink,IconPlus,IconRefresh} from '@tabler/icons-react';
import {Link,useSearchParams} from 'react-router-dom';
import {publisherApi,type Publication,type PublicationMetrics,type PublisherPlatform} from '../api/socialPublisher';
import {useSocialMediaContentList} from '../api/socialMedia';
import {publicationColor,publicationDate,publicationLabels,publicationSchedule,defaultPublicationCaption} from '../components/socialMedia/publisherPresentation';
import {useModuleAccess} from '../hooks/useModuleAccess';

const platformNames={instagram:'Instagram',facebook:'Facebook',threads:'Threads'};
const PlatformIcon=({platform}:{platform:PublisherPlatform})=>platform==='facebook'?<IconBrandFacebook size={18}/>:platform==='threads'?<IconBrandThreads size={18}/>:<IconBrandInstagram size={18}/>;
const errorText=(error:unknown)=>(error as {response?:{data?:{message?:string}}})?.response?.data?.message??(error instanceof Error?error.message:'Unable to complete this request.');
const metricNames:Record<keyof PublicationMetrics,string>={views:'Views',reach:'Reach',interactions:'Interactions',likes:'Likes',comments:'Comments',reactions:'Reactions',shares:'Shares',replies:'Replies',reposts:'Reposts',quotes:'Quotes'};
function MediaPreview({job,index}:{job:Publication;index:number}){
  const [url,setUrl]=useState(''),[error,setError]=useState(''),[attempt,setAttempt]=useState(0);
  useEffect(()=>{let active=true,objectUrl='';setUrl('');setError('');
    publisherApi.media(job.id,index).then(blob=>{objectUrl=URL.createObjectURL(blob);if(active)setUrl(objectUrl);else URL.revokeObjectURL(objectUrl);}).catch(e=>{if(active)setError(errorText(e));});
    return ()=>{active=false;if(objectUrl)URL.revokeObjectURL(objectUrl);};
  },[job.id,index,attempt]);
  const file=job.files[index];
  return <Card withBorder radius="md" p="sm"><Stack align="center" gap="xs">
    {error?<Alert color="red">{error}<Button size="xs" variant="light" onClick={()=>setAttempt(a=>a+1)}>Retry Preview</Button></Alert>:!url?<Center h={120}><Loader size="sm"/></Center>:file.kind==='final_video'?<video src={url} controls muted preload="metadata" aria-label={file.name} style={{width:'100%',maxHeight:340,borderRadius:8}}/>:<img src={url} alt={job.selection.altTexts[String(file.assetId)]||file.name} style={{width:'100%',maxHeight:340,objectFit:'contain',borderRadius:8}}/>}
    <Text size="sm" ta="center" style={{overflowWrap:'anywhere'}}>{index+1}. {file.name}</Text>
    {job.selection.altTexts[String(file.assetId)]&&<Text size="xs" c="dimmed" ta="center">{job.selection.altTexts[String(file.assetId)]}</Text>}
  </Stack></Card>;
}
function PublicationDetails({id,close,zone,canApprove,canReview,actorId}:{id:string;close:()=>void;zone:string;canApprove:boolean;canReview:boolean;actorId:number}){
  const client=useQueryClient(),query=useQuery({queryKey:['social-publisher','job',id],queryFn:()=>publisherApi.get(id),refetchInterval:10000});
  const [tab,setTab]=useState<string|null>('preview'),[confirmed,setConfirmed]=useState(false),[reason,setReason]=useState(''),[action,setAction]=useState<'cancel'|'review'|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState(''),[viewed,setViewed]=useState('0');
  useEffect(()=>setViewed('0'),[id]);
  const stats=useQuery({queryKey:['social-publisher','insights',id],queryFn:()=>publisherApi.insights(id),enabled:query.data?.status==='published'&&tab==='performance'});
  const job=query.data;
  const perform=async(fn:()=>Promise<unknown>)=>{setBusy(true);setError('');try{await fn();setAction(null);setConfirmed(false);await client.invalidateQueries({queryKey:['social-publisher']});}catch(e){setError(errorText(e));}finally{setBusy(false);}};
  return <Modal opened onClose={close} title="Publication Details" closeButtonProps={{'aria-label':'Close publication details'}} size="xl" centered>
    {!job?(query.error?<Alert color="red">{errorText(query.error)}</Alert>:<Center p="xl"><Loader/></Center>):<Stack>
      <Group justify="center"><PlatformIcon platform={job.platform}/><Title order={3} ta="center">{job.title}</Title><Badge color={publicationColor(job.status)}>{publicationLabels[job.status]}</Badge></Group>
      <Text ta="center" size="sm">{platformNames[job.platform]} · Public · {publicationDate(job.publishAt,zone)}</Text>
      <Group justify="center"><Anchor component={Link} to={`/social-media?section=planner&editor=${job.contentId}`}>Open Planner Idea</Anchor>{job.permalink&&<Anchor href={job.permalink} target="_blank" rel="noopener noreferrer">View Published Post <IconExternalLink size={14}/></Anchor>}</Group>
      {job.error&&<Alert color={job.status==='published'?'yellow':'red'}>{job.error}</Alert>}
      {error&&<Alert color="red">{error}</Alert>}
      <Tabs value={tab} onChange={setTab}><Tabs.List justify="center"><Tabs.Tab value="preview">Post Preview</Tabs.Tab><Tabs.Tab value="performance" disabled={job.status!=='published'}>Performance</Tabs.Tab></Tabs.List></Tabs>
      {tab==='performance'?<Stack>
        <Group justify="center"><Button variant="light" leftSection={<IconRefresh size={16}/>} loading={busy} onClick={()=>perform(()=>publisherApi.refreshInsights(id))}>Refresh Performance</Button></Group>
        {stats.error&&<Alert color="red">{errorText(stats.error)}</Alert>}
        {stats.isLoading?<Center><Loader/></Center>:!stats.data?.rows.length?<Text ta="center" c="dimmed">No performance observations yet.</Text>:<>
          <Text ta="center" size="sm" c="dimmed">Observed {publicationDate(stats.data.rows[0].observedAt,zone)}</Text>
          {stats.data.rows[0].error&&<Alert color="yellow">{stats.data.rows[0].error}</Alert>}
          <SimpleGrid cols={{base:2,sm:3}}>{Object.entries(metricNames).filter(([key])=>stats.data?.rows[0].metrics[key as keyof PublicationMetrics]!==null).map(([key,label])=><Card key={key} withBorder radius="md" ta="center"><Text size="sm" c="dimmed">{label}</Text><Text fw={700} size="xl">{stats.data?.rows[0].metrics[key as keyof PublicationMetrics]?.toLocaleString()??'Unavailable'}</Text></Card>)}</SimpleGrid>
          {Object.values(stats.data.rows[0].metrics).every(value=>value===null)&&<Text ta="center" c="dimmed">Metrics are not available from Meta yet.</Text>}
          <Table.ScrollContainer minWidth={500}><Table striped><Table.Thead><Table.Tr><Table.Th ta="center">Observed</Table.Th><Table.Th ta="center">Available Metrics</Table.Th></Table.Tr></Table.Thead><Table.Tbody>{stats.data.rows.map(row=><Table.Tr key={row.id}><Table.Td ta="center">{publicationDate(row.observedAt,zone)}</Table.Td><Table.Td ta="center">{Object.entries(row.metrics).filter(([,v])=>v!==null).map(([k,v])=>`${metricNames[k as keyof PublicationMetrics]}: ${v}`).join(' · ')||'Unavailable'}</Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer>
        </>}
      </Stack>:<>
        <Card withBorder radius="md"><Text style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}} ta="center">{job.selection.caption||'No caption'}</Text></Card>
        {job.files.length>1&&<Select label="Preview File" comboboxProps={{withinPortal:false}} styles={{option:{whiteSpace:'normal',overflowWrap:'anywhere'}}} value={viewed} onChange={v=>setViewed(v??'0')} data={job.files.map((file,i)=>({value:String(i),label:`${i+1}. ${file.name}`}))}/>}
        <MediaPreview key={job.id+':'+viewed} job={job} index={Math.min(Number(viewed),job.files.length-1)}/>
        {job.platform==='instagram'&&job.format==='reel'&&<Text size="sm" ta="center">Show in Instagram feed: {job.selection.shareToFeed?'Yes':'No'}</Text>}
        {job.status==='preview'&&canApprove&&<Stack align="center"><Checkbox label="I approve publishing this exact content publicly at the selected time." checked={confirmed} onChange={e=>setConfirmed(e.currentTarget.checked)}/><Button loading={busy} disabled={!confirmed} onClick={()=>perform(()=>publisherApi.approve(job))}>{job.selection.immediate?'Approve & Publish Now':'Approve Schedule'}</Button></Stack>}
        <Group justify="center">{!['published','unknown','cancelled'].includes(job.status)&&(canApprove||(job.status==='preview'&&job.actorId===actorId))&&<Button variant="light" color="red" onClick={()=>{setAction('cancel');setReason('');setConfirmed(false);}}>Cancel Publication</Button>}
          {job.status==='unknown'&&canReview&&!job.reviewedAt&&<Button color="orange" variant="light" onClick={()=>{setAction('review');setReason('');setConfirmed(false);}}>Review Uncertain Outcome</Button>}</Group>
        {job.reviewedAt&&<Text c="dimmed" size="sm" ta="center">Reviewed {publicationDate(job.reviewedAt,zone)} · {job.reviewReason}</Text>}
        {action&&<Card withBorder><Stack><Textarea label={action==='review'?'Provider checks and evidence':'Cancellation reason'} value={reason} onChange={e=>setReason(e.currentTarget.value)} maxLength={1000}/>{action==='review'&&<Checkbox label="I checked Meta and understand a new publication could create a duplicate. This result stays Unknown." checked={confirmed} onChange={e=>setConfirmed(e.currentTarget.checked)}/>}<Group justify="center"><Button variant="default" onClick={()=>setAction(null)}>Back</Button><Button color={action==='cancel'?'red':'orange'} loading={busy} disabled={!reason.trim()||(action==='review'&&!confirmed)} onClick={()=>perform(()=>action==='review'?publisherApi.review(id,reason):publisherApi.cancel(id,reason))}>{action==='review'?'Save Review':'Confirm Cancellation'}</Button></Group></Stack></Card>}
      </>}
    </Stack>}
  </Modal>;
}
function NewPublication({close,onPrepared,zone,maxDays,maxCaption,platforms,initialId}:{close:()=>void;onPrepared:(job:Publication)=>void;zone:string;maxDays:number;maxCaption:number;platforms:{platform:PublisherPlatform;connected:boolean}[];initialId:string|null}){
  const content=useSocialMediaContentList({status:'ready'}),[ideaId,setIdeaId]=useState<string|null>(initialId),[platform,setPlatform]=useState<PublisherPlatform>('instagram'),[assetIds,setAssetIds]=useState<number[]>([]),[caption,setCaption]=useState(''),[altTexts,setAltTexts]=useState<Record<string,string>>({}),[shareToFeed,setShareToFeed]=useState(true),[mode,setMode]=useState<string|null>('now'),[at,setAt]=useState<Date|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  const idea=content.data?.items.find(i=>String(i.id)===ideaId);
  useEffect(()=>{setAssetIds(idea?.assets.filter(a=>['final_image','final_video'].includes(a.kind)).map(a=>a.id)??[]);setCaption(idea?defaultPublicationCaption(idea.platformCaption,idea.hashtags):'');setAltTexts({});},[idea]);
  const move=(index:number,delta:number)=>setAssetIds(previous=>{const next=[...previous];[next[index],next[index+delta]]=[next[index+delta],next[index]];return next;});
  const prepare=async()=>{if(!idea)return;setBusy(true);setError('');try{const job=await publisherApi.prepare(idea.id,crypto.randomUUID(),{platform,assetIds,caption,altTexts,shareToFeed,publishAt:mode==='now'?'now':publicationSchedule(at,zone)});onPrepared(job);}catch(e){setError(errorText(e));}finally{setBusy(false);}};
  return <Modal opened onClose={close} title="Prepare Publication" closeButtonProps={{'aria-label':'Close prepare publication'}} size="lg" centered><Stack>
    {error&&<Alert color="red">{error}</Alert>}{content.error&&<Alert color="red">{errorText(content.error)}</Alert>}
    <Select comboboxProps={{withinPortal:false}} label="Ready Idea" searchable nothingFoundMessage="No ready ideas" value={ideaId} onChange={setIdeaId} data={content.data?.items.map(i=>({value:String(i.id),label:i.title}))??[]} disabled={busy}/>
    <Select comboboxProps={{withinPortal:false}} label="Platform" value={platform} onChange={v=>setPlatform(v as PublisherPlatform)} data={platforms.map(p=>({value:p.platform,label:platformNames[p.platform],disabled:!p.connected}))} disabled={busy}/>
    {idea&&<><Text fw={600} ta="center">Final Files</Text><Text size="xs" ta="center" c="dimmed">Choose files, then arrange their publication order.</Text>
      {idea.assets.filter(a=>['final_image','final_video'].includes(a.kind)).map(a=><Checkbox key={a.id} label={a.originalName} checked={assetIds.includes(a.id)} disabled={busy} onChange={e=>{const checked=e.currentTarget.checked;setAssetIds(ids=>checked?[...ids,a.id]:ids.filter(id=>id!==a.id));setAltTexts(values=>{const next={...values};if(!checked)delete next[a.id];return next;});}}/>)}
      {assetIds.map((id,index)=>{const a=idea.assets.find(a=>a.id===id)!;return <Card key={id} withBorder radius="md" p="sm"><Stack gap="xs"><Group wrap="nowrap" justify="space-between"><Text size="sm" style={{overflowWrap:'anywhere'}}>{index+1}. {a.originalName}</Text><Group gap={4} wrap="nowrap"><ActionIcon aria-label={`Move ${a.originalName} up`} variant="light" disabled={!index||busy} onClick={()=>move(index,-1)}><IconArrowUp size={16}/></ActionIcon><ActionIcon aria-label={`Move ${a.originalName} down`} variant="light" disabled={index===assetIds.length-1||busy} onClick={()=>move(index,1)}><IconArrowDown size={16}/></ActionIcon></Group></Group>{a.kind==='final_image'&&<TextInput label="Image Description (Alt Text)" value={altTexts[id]??''} onChange={e=>setAltTexts({...altTexts,[id]:e.currentTarget.value})} maxLength={1000} disabled={busy}/>}</Stack></Card>;})}
      <Textarea label="Caption" description={`${platform==='threads'?new TextEncoder().encode(caption).length:Array.from(caption).length} / ${Math.min(maxCaption,platform==='threads'?500:platform==='instagram'?2200:63206)}${platform==='threads'?' bytes':' characters'}`} autosize minRows={4} maxRows={12} value={caption} onChange={e=>setCaption(e.currentTarget.value)} disabled={busy}/>
      {platform==='instagram'&&assetIds.length===1&&idea.assets.find(a=>a.id===assetIds[0])?.kind==='final_video'&&<Checkbox label="Show Reel in Instagram feed" checked={shareToFeed} onChange={e=>setShareToFeed(e.currentTarget.checked)} disabled={busy}/>}
      <Select comboboxProps={{withinPortal:false}} label="Publication Time" value={mode} onChange={setMode} data={[{value:'now',label:'After Manager Approval'},{value:'schedule',label:'Schedule'}]} disabled={busy}/>
      {mode==='schedule'&&<DateTimePicker popoverProps={{withinPortal:false}} label={`Date & Time · ${zone}`} value={at} onChange={setAt} clearable disabled={busy} description={`Schedule up to ${maxDays} days ahead.`}/>}
      <Text size="sm" ta="center" c="dimmed">Public on {platformNames[platform]}. Review the rendered content before approval.</Text>
    </>}
    <Group justify="center"><Button variant="default" onClick={close} disabled={busy}>Cancel</Button><Button loading={busy} disabled={!idea||!assetIds.length||!platforms.some(p=>p.platform===platform&&p.connected)} onClick={prepare}>Create Preview</Button></Group>
  </Stack></Modal>;
}
export default function SocialPublishingPage(){
  const [params]=useSearchParams();
  const access=useModuleAccess('social-media-content'),mobile=useMediaQuery('(max-width: 48em)'),[q,setQ]=useState(''),[status,setStatus]=useState<string|null>(null),[page,setPage]=useState(1),[limit,setLimit]=useState('25'),[sort,setSort]=useState<'publishAt'|'createdAt'|'title'|'status'>('publishAt'),[direction,setDirection]=useState<'asc'|'desc'>('desc'),[create,setCreate]=useState(Boolean(params.get('content'))),[selected,setSelected]=useState<string|null>(null);
  const settings=useQuery({queryKey:['social-publisher','status'],queryFn:publisherApi.status,enabled:access.canView});
  const list=useQuery({queryKey:['social-publisher','queue',q,status,page,limit,sort,direction],queryFn:()=>publisherApi.list({q,status:status??'',offset:(page-1)*Number(limit),limit:Number(limit),sort,direction}),enabled:access.canView,refetchInterval:30000});
  useEffect(()=>setPage(1),[q,status,limit]);
  const zone=settings.data?.timezone??'Europe/Warsaw',sortBy=(key:typeof sort)=>{setSort(key);setDirection(sort===key&&direction==='desc'?'asc':'desc');};
  if(!access.canView)return <Alert color="red">Social Media access is required.</Alert>;
  return <Stack>
    <Group justify="center"><IconCalendarTime/><Title order={2}>Publishing</Title></Group>
    {settings.error&&<Alert color="red">{errorText(settings.error)}</Alert>}
    {settings.data&&<Group justify="center">{settings.data.platforms.map(p=><Tooltip key={p.platform} label={p.error??p.accountId??'Connected'}><Badge color={p.connected?'teal':'gray'} leftSection={<PlatformIcon platform={p.platform}/>}>{platformNames[p.platform]} · {p.connected?'Connected':'Not Connected'}</Badge></Tooltip>)}</Group>}
    {settings.data&&(!settings.data.enabled||!settings.data.writesEnabled||!settings.data.originConfigured)&&<Alert color="yellow" ta="center">Enable Planner publishing, Meta writes and the media origin in Control Panel to prepare new publications.</Alert>}
    <Card withBorder radius="lg" p={{base:'sm',sm:'lg'}}><Stack>
      <Group justify="space-between" wrap="nowrap"><Tooltip label="Refresh saved publications"><ActionIcon variant="light" size="lg" aria-label="Refresh publications" onClick={()=>void list.refetch()}><IconRefresh size={18}/></ActionIcon></Tooltip><Title order={3} ta="center">Publications</Title><Tooltip label="Prepare publication"><ActionIcon variant="filled" size="lg" aria-label="Prepare publication" disabled={!access.canUpdate||!settings.data?.enabled||!settings.data.writesEnabled||!settings.data.originConfigured} onClick={()=>setCreate(true)}><IconPlus size={18}/></ActionIcon></Tooltip></Group>
      <SimpleGrid cols={{base:1,sm:2}}><TextInput aria-label="Search publications" placeholder="Search idea or ID" value={q} onChange={e=>setQ(e.currentTarget.value)}/><Select aria-label="Publication status" placeholder="All Statuses" clearable value={status} onChange={setStatus} data={Object.entries(publicationLabels).map(([value,label])=>({value,label}))}/></SimpleGrid>
      {list.error&&<Alert color="red">{errorText(list.error)}</Alert>}
      {list.isLoading?<Center p="xl"><Loader/></Center>:!list.data?.rows.length?<Text ta="center" c="dimmed" p="xl">No Publications Found</Text>:mobile?<Stack gap="sm"><Group justify="center">{(['publishAt','title','status'] as const).map(key=><Button key={key} size="xs" variant="light" onClick={()=>sortBy(key)}>{key==='publishAt'?'Time':key==='title'?'Idea':'Status'} {sort===key?(direction==='desc'?'↓':'↑'):''}</Button>)}</Group>{list.data.rows.map(job=><Card key={job.id} withBorder radius="md" padding="md"><Stack align="center" gap="xs"><Group justify="center"><PlatformIcon platform={job.platform}/><Text fw={700} ta="center">{job.title}</Text></Group><Badge color={publicationColor(job.status)}>{publicationLabels[job.status]}</Badge><Text ta="center" size="sm">{publicationDate(job.publishAt,zone)}</Text><Button size="xs" variant="light" onClick={()=>setSelected(job.id)}>Open Publication</Button></Stack></Card>)}</Stack>:<Table.ScrollContainer minWidth={700}><Table striped highlightOnHover><Table.Thead><Table.Tr>{[['title','Idea'],['platform','Platform'],['publishAt','Publication Time'],['status','Status'],['action','Details']].map(([key,label])=><Table.Th ta="center" key={key}>{['title','publishAt','status'].includes(key)?<Button color="dark" variant="subtle" size="compact-sm" onClick={()=>sortBy(key as typeof sort)}>{label} {sort===key?(direction==='desc'?'↓':'↑'):'↕'}</Button>:label}</Table.Th>)}</Table.Tr></Table.Thead><Table.Tbody>{list.data.rows.map(job=><Table.Tr key={job.id}><Table.Td ta="center">{job.title}</Table.Td><Table.Td><Group justify="center" gap="xs"><PlatformIcon platform={job.platform}/>{platformNames[job.platform]}</Group></Table.Td><Table.Td ta="center">{publicationDate(job.publishAt,zone)}</Table.Td><Table.Td ta="center"><Badge color={publicationColor(job.status)}>{publicationLabels[job.status]}</Badge></Table.Td><Table.Td ta="center"><Button variant="light" size="xs" onClick={()=>setSelected(job.id)}>Open</Button></Table.Td></Table.Tr>)}</Table.Tbody></Table></Table.ScrollContainer>}
      <Group justify="center"><Text size="sm" c="dimmed">{list.data?.total??0} publications</Text><Pagination getControlProps={control=>({'aria-label':typeof control==='number'?`Page ${control}`:`${control} page`})} total={Math.max(1,Math.ceil((list.data?.total??0)/Number(limit)))} value={page} onChange={setPage} siblings={mobile?0:1}/><Select aria-label="Publications per page" w={85} value={limit} onChange={v=>setLimit(v??'25')} data={['10','25','50','100']}/></Group>
    </Stack></Card>
    {create&&settings.data?.enabled&&settings.data.writesEnabled&&settings.data.originConfigured&&access.canUpdate&&<NewPublication initialId={params.get('content')} close={()=>setCreate(false)} zone={zone} maxDays={settings.data.maxDays} maxCaption={settings.data.maxCaption} platforms={settings.data.platforms} onPrepared={job=>{setCreate(false);setSelected(job.id);void list.refetch();}}/>}
    {selected&&settings.data&&<PublicationDetails id={selected} close={()=>setSelected(null)} zone={zone} actorId={settings.data.actorId} canApprove={settings.data.canApprove} canReview={settings.data.canReview}/>}
  </Stack>;
}
