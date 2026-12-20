import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Accordion, Alert, Anchor, Badge, Button, Group, Loader, Modal, NumberInput, Pagination, Paper, SegmentedControl, Select, SimpleGrid, Stack, Switch, Table, Text, Textarea, TextInput, Title } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { IconChartLine, IconCheck, IconCopy, IconDownload, IconRefresh, IconSettings, IconStar } from '@tabler/icons-react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { PageAccessGuard } from '../components/access/PageAccessGuard';
import { PAGE_SLUGS } from '../constants/pageSlugs';
import { useModuleAccess } from '../hooks/useModuleAccess';
import { useAppDispatch } from '../store/hooks';
import { navigateToPage } from '../actions/navigationActions';
import { checkCompetitors, getCompetitors, saveCompetitorConfig, saveCompetitorObservation, type CompetitorOverview, type CompetitorSource, type CompetitorTrackingConfig } from '../api/competitors';
import classes from './Competitors.module.css';
import {competitorLanguageLabel,competitorLanguageOptions} from '../utils/competitorListingLanguage';
import {competitorChartData,competitorChartSeries,competitorPlatformCoverage,competitorPlatformSources} from '../utils/competitorReviewViews';
export {competitorChartData,competitorPlatformCoverage} from '../utils/competitorReviewViews';

const collectionLabel=(method:string)=>method==='manual'?'Manual observation':method==='google-maps'?'Google Maps via SerpApi':'Public listing';
const colors=['#228be6','#e8590c','#7950f2','#0ca678','#d6336c','#1098ad'];
const message=(error:unknown):string=>{
  const e=error as {response?:{data?:{error?:string|{message?:string;reference?:string}}};message?:string};
  const detail=e.response?.data?.error;
  return (typeof detail==='string'?detail:detail?.message)||e.message||'The request could not be completed.';
};
const timestamp=(value:string,zone:string)=>new Intl.DateTimeFormat('en-GB',{timeZone:zone,dateStyle:'medium',timeStyle:'short'}).format(new Date(value));
export function competitorDiagnostics(data:CompetitorOverview,source:CompetitorSource):string{
  return JSON.stringify({feature:'Competitors',competitor:data.config.competitors.find(c=>c.id===source.competitorId)?.name,platform:data.platforms.find(p=>p.id===source.platformId)?.name,listing:source.label,url:source.url,sourceKey:source.key,check:source.check,lastSuccessfulObservation:source.latest,timeZone:data.timeZone},null,2);
}
function CompetitorsContent(){
  const dispatch=useAppDispatch(),client=useQueryClient(),access=useModuleAccess('competitor-reviews');
  const mobile=useMediaQuery('(max-width: 48em)');
  const [params,setParams]=useSearchParams();
  const days=[7,30,90,365].includes(Number(params.get('days')))?Number(params.get('days')):30;
  const query=useQuery({queryKey:['competitors',days],queryFn:()=>getCompetitors(days),enabled:access.canView,refetchInterval:q=>q.state.data?.running?5000:60000});
  const data=query.data;
  const [metric,setMetric]=useState('reviewCount');
  const [draft,setDraft]=useState<CompetitorTrackingConfig|null>(null),[reason,setReason]=useState('');
  const [settingsCompetitor,setSettingsCompetitor]=useState<string|null>(null);
  const [observation,setObservation]=useState<CompetitorSource|null>(null),[count,setCount]=useState<number|string>(''),[rating,setRating]=useState<number|string>(''),[scale,setScale]=useState<number|string>(5),[note,setNote]=useState('');
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[notice,setNotice]=useState<string|null>(null),[page,setPage]=useState(1);
  useEffect(()=>{dispatch(navigateToPage('Competitors'));},[dispatch]);
  const platforms=data?.platforms??[];
  const selected=Number(params.get('platform'));
  const platform=platforms.find(p=>p.id===selected)??platforms.find(p=>/google/i.test(p.slug))??platforms[0];
  const platformId=platform?.id??0;
  const hasLanguages=/civitatis/i.test(platform?.slug??'');
  const language=hasLanguages&&competitorLanguageOptions.some(l=>l.value===params.get('language'))?params.get('language')!:'all';
  const active=data?.config.competitors.filter(c=>c.enabled)??[];
  const sources=useMemo(()=>data?competitorPlatformSources(data,platformId,language):[],[data,platformId,language]);
  const series=useMemo(()=>data?competitorChartSeries(data,platformId,language):[],[data,platformId,language]);
  const chart=useMemo(()=>data?competitorChartData(data,platformId,metric,language):[],[data,platformId,metric,language]);
  const observed=useMemo(()=>data?data.snapshots.filter(r=>sources.some(s=>s.key===r.sourceKey)).sort((a,b)=>b.date.localeCompare(a.date)||a.sourceKey.localeCompare(b.sourceKey)):[],[data,sources]);
  useEffect(()=>{setPage(1);},[platformId,days,language]);
  const reload=()=>client.invalidateQueries({queryKey:['competitors']});
  function openConfig(competitorId?:string,addPlatformId?:number){
    if(!data)return;
    const config:CompetitorTrackingConfig=JSON.parse(JSON.stringify(data.config));
    const competitor=config.competitors.find(c=>c.id===competitorId);
    if(competitor&&addPlatformId&&!competitor.listings.some(l=>l.platformId===addPlatformId)){
      competitor.listings.push({platformId:addPlatformId,url:'',label:competitor.name,enabled:true,method:platforms.find(p=>p.id===addPlatformId)?.slug==='google'?'google-maps':'public-page'});
    }
    setSettingsCompetitor(competitorId??config.competitors[0]?.id??null);setDraft(config);setReason('');setError(null);
  }
  async function act(fn:()=>Promise<void>,success:string){
    setBusy(true);setError(null);setNotice(null);
    try{await fn();setNotice(success);await reload();}catch(e){setError(message(e));}finally{setBusy(false);}
  }
  async function copy(source:CompetitorSource){
    if(!data)return;
    try{await navigator.clipboard.writeText(competitorDiagnostics(data,source));setNotice('Diagnostics copied. You can paste them into your support conversation.');}
    catch{setError('Clipboard unavailable. Open the diagnostic details below and copy the text.');}
  }
  function exportCsv(){
    if(!data)return;
    const cell=(v:unknown)=>'"'+String(v??'').replace(/^[=+@-]/,"'$&").replace(/"/g,'""')+'"';
    const rows=[['Date','Competitor','Platform','Language','Listing','Review count','Rating','Rating scale','Observed at','Method','Listing URL'],...observed.map(r=>{const s=data.sources.find(s=>s.key===r.sourceKey)!;return[r.date,data.config.competitors.find(c=>c.id===s.competitorId)?.name,platform?.name,competitorLanguageLabel(s.url),s.label,r.reviewCount,r.rating,r.ratingMax,r.observedAt,r.method,s.url];})];
    const url=URL.createObjectURL(new Blob(['\uFEFF'+rows.map(r=>r.map(cell).join(',')).join('\r\n')],{type:'text/csv;charset=utf-8'}));
    const a=document.createElement('a');a.href=url;a.download=`competitor-reviews-${data.today}.csv`;a.click();URL.revokeObjectURL(url);
  }
  if(query.isLoading)return <Group justify="center" p="xl"><Loader/><Text>Loading competitor tracking…</Text></Group>;
  if(query.isError)return <Alert color="red" title="Unable to load Competitors">{message(query.error)}<Button variant="light" onClick={()=>query.refetch()} mt="sm">Retry</Button></Alert>;
  if(!data)return null;
  const auto=data.sources.filter(s=>s.enabled&&data.config.competitors.find(c=>c.id===s.competitorId)?.listings.find(l=>l.platformId===s.platformId&&l.url===s.url)?.method!=='manual').length;
  const failures=data.sources.filter(s=>s.enabled&&s.check?.status==='failed');
  const coverage=competitorPlatformCoverage(data,platformId,language);
  return <Stack gap="lg" className={classes.page}>
    <div className={classes.hero}><Group justify="space-between" align="flex-start"><div><Group gap="xs"><IconChartLine/><Text size="sm" fw={700} tt="uppercase" c="blue">Reputation intelligence</Text></Group><Title order={1} mt="xs">Competitors</Title><Text c="dimmed" mt="xs">Daily review counts and ratings, compared platform by platform.</Text></div><Badge color={data.config.enabled?'teal':'gray'}>{data.config.enabled?'Tracking enabled':'Tracking paused'}</Badge></Group>
      <Group mt="lg" justify="space-between"><Text size="sm">{data.config.checksPerDay} {data.config.checksPerDay===1?'check':'checks'} per day · {data.timeZone}</Text><Group className={classes.heroActions}><Button variant="default" leftSection={<IconDownload size={16}/>} aria-label="Export CSV" onClick={exportCsv} disabled={!observed.length}>{mobile?'Export':'Export CSV'}</Button>{access.canUpdate&&<Button variant="default" leftSection={<IconSettings size={16}/>} aria-label="Manage tracking" onClick={()=>openConfig()}>{mobile?'Settings':'Manage tracking'}</Button>}<Button leftSection={<IconRefresh size={16}/>} loading={busy||data.running} disabled={!auto||!data.config.enabled} onClick={()=>act(()=>checkCompetitors(),'Checks started. Results will update here as each listing finishes.')}>Check now</Button></Group></Group>
      <Text size="xs" c="dimmed" mt="sm">Scheduled at {data.schedule.join(', ')}. Each day keeps its latest successful observation; check attempts and corrections are audited.</Text>
    </div>
    {error&&<Alert color="red" title="Action failed" withCloseButton onClose={()=>setError(null)}>{error}</Alert>}
    {notice&&<Alert color="teal" icon={<IconCheck size={18}/>} withCloseButton onClose={()=>setNotice(null)}>{notice}</Alert>}
    {!data.sources.length&&<Alert color="blue" title="Set up the listing links">Add the exact listing for each crawl on each review platform in Manage tracking. History begins with the first successful check; missing data is never shown as zero.</Alert>}
    {!!failures.length&&<Paper withBorder p="md" radius="lg"><Group justify="space-between"><Title order={3} c="red">{failures.length} {failures.length===1?'listing needs':'listings need'} attention</Title><Badge color="red">Check errors</Badge></Group><Accordion mt="md">{failures.map(s=><Accordion.Item value={s.key} key={s.key}><Accordion.Control><Text fw={600}>{data.config.competitors.find(c=>c.id===s.competitorId)?.name} · {platforms.find(p=>p.id===s.platformId)?.name}{competitorLanguageLabel(s.url)?` · ${competitorLanguageLabel(s.url)}`:''}</Text><Text size="sm" c="red">{s.check?.error}</Text></Accordion.Control><Accordion.Panel><Stack gap="sm"><Text size="sm">Last attempt: {timestamp(s.check!.checkedAt,data.timeZone)} · {s.label}</Text><Anchor href={s.url} target="_blank" rel="noopener noreferrer">Open the source listing</Anchor><Text size="sm">{s.latest?`Last good observation: ${s.latest.reviewCount.toLocaleString()} reviews on ${s.latest.date}.`:'No successful observation is available.'}</Text><Button variant="light" leftSection={<IconCopy size={16}/>} onClick={()=>copy(s)}>Copy diagnostics</Button><Button variant="default" disabled={busy||data.running} onClick={()=>act(()=>checkCompetitors(s.key),'Retry requested for this listing. Other listings will not be fetched.')}>Retry listing</Button><details><summary>Diagnostic details</summary><pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere',fontSize:12}}>{competitorDiagnostics(data,s)}</pre></details></Stack></Accordion.Panel></Accordion.Item>)}</Accordion></Paper>}
    <div className={classes.toolbar}>
      <Select label="Review platform" data={platforms.map(p=>({value:String(p.id),label:p.name+(p.isActive?'':' (inactive)')}))} value={String(platformId)} onChange={v=>setParams(p=>{const n=new URLSearchParams(p);n.set('platform',v??'');n.delete('language');return n;})}/>
      {hasLanguages&&<Select label="Listing language" value={language} data={[{value:'all',label:'All Languages'},...competitorLanguageOptions]} onChange={v=>setParams(p=>{const n=new URLSearchParams(p);if(v&&v!=='all')n.set('language',v);else n.delete('language');return n;})}/>}
      <Select label="History period" value={String(days)} data={[{value:'7',label:'Last 7 days'},{value:'30',label:'Last 30 days'},{value:'90',label:'Last 90 days'},{value:'365',label:'Last 365 days'}]} onChange={v=>setParams(p=>{const n=new URLSearchParams(p);n.set('days',v??'30');return n;})}/>
      <SegmentedControl aria-label="Chart measure" value={metric} onChange={setMetric} data={[{value:'reviewCount',label:'Review count'},{value:'rating',label:'Rating'}]}/>
    </div>
    {coverage.current<coverage.total&&<Alert color={coverage.failed.length?'yellow':'blue'} title={`${platform?.name??'Platform'}: ${coverage.current} of ${coverage.total} crawls recorded today`}>
      <Stack gap={4}>
        {!!coverage.missing.length&&<Text size="sm">Listing links still needed: {coverage.missing.join(', ')}.</Text>}
        {!!coverage.failed.length&&<Text size="sm">Automatic checks failed for: {coverage.failed.join(', ')}. Open the diagnostics above for the reason.</Text>}
        <Text size="sm">Unavailable totals stay blank. Verified totals can be recorded manually while collection is unavailable; older observations keep their original date.</Text>
      </Stack>
    </Alert>}
    <div className={classes.cards}>{active.map((c,index)=>{
      const listings=sources.filter(s=>s.competitorId===c.id);
      const displayed:Array<CompetitorSource|undefined>=listings.length?listings:[undefined];
      return <Paper key={c.id} withBorder radius="lg" p="md" className={classes.card} style={{'--competitor-color':colors[index%colors.length]} as CSSProperties}>
        <Stack gap="xs" align="center"><Title order={4}>{c.name}</Title><Badge variant="light" style={{visibility:c.isOwn?'visible':'hidden'}} aria-hidden={!c.isOwn}>Your crawl</Badge>
          {displayed.map((s,si)=>{
            const latest=s?.latest,stale=latest&&latest.date!==data.today;
            return <Stack key={s?.key??'missing'} gap="xs" align="center" className={classes.listingObservation} data-testid={s?`listing-${s.key}`:undefined} style={si?{borderTop:'1px solid var(--mantine-color-gray-3)',paddingTop:16}:undefined}>
              {s&&hasLanguages&&<Badge variant="outline">{competitorLanguageLabel(s.url)}</Badge>}
              <div className={classes.value}>{latest?latest.reviewCount.toLocaleString():'—'}</div><Text size="sm" c="dimmed">{latest?'reviews':'No observation yet'}</Text>
              {latest?.rating!=null&&<Group gap={4}><IconStar size={17} color="#e9a400"/><Text fw={600}>{latest.rating.toFixed(2)} / {latest.ratingMax}</Text></Group>}
              <Badge variant="light" color={!s?'gray':!s.enabled?'gray':s.check?.status==='failed'?'red':stale?'yellow':latest?'teal':'gray'}>{!s?'Listing not configured':!s.enabled?'Listing paused':s.check?.status==='failed'?'Check failed':stale?'Older observation':latest?'Observed today':'Awaiting a check'}</Badge>
              <Text size="xs" c="dimmed">{s?.dailyChange!=null?`${s.dailyChange>0?'+':''}${s.dailyChange} since yesterday`:'No comparable observation yesterday'}</Text>
              {latest&&<Text size="xs" c="dimmed">{timestamp(latest.observedAt,data.timeZone)} · {collectionLabel(latest.method)}</Text>}
              {s&&<Text size="xs" c="dimmed">Listing: {s.label}</Text>}{s&&<Anchor size="sm" href={s.url} target="_blank" rel="noopener noreferrer">View listing</Anchor>}
              {s?.enabled&&s.check?.status==='failed'&&<Text size="xs" c="red">{s.check.error}</Text>}
              {!s&&access.canUpdate&&<Button size="xs" variant="light" aria-label={`Configure listing for ${c.name}`} onClick={()=>openConfig(c.id,platformId)}>Configure listing</Button>}
              {s&&access.canCreate&&<Button variant="subtle" size="xs" onClick={()=>{setObservation(s);setCount(latest?.reviewCount??'');setRating(latest?.rating??'');setScale(latest?.ratingMax??5);setNote('');setError(null);}}>Record observation</Button>}
            </Stack>;
          })}
        </Stack>
      </Paper>;
    })}</div>
    <Paper withBorder radius="lg" p="md"><Title order={3} ta="center">{platform?.name??'Platform'} · {metric==='rating'?'rating trend (out of 5)':'review count trend'}</Title>
      <Text size="sm" ta="center" c="dimmed" mt="xs">Latest successful observation per day. Gaps mean no observation; decreases can reflect removed reviews.</Text>
      {observed.length?<div className={classes.chart}><ResponsiveContainer><LineChart data={chart} margin={{top:20,left:mobile?-20:0,right:12,bottom:8}}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date" tickFormatter={d=>String(d).slice(5)} minTickGap={35}/><YAxis domain={metric==='rating'?[0,5]:['auto','auto']} allowDecimals={metric==='rating'}/><Tooltip/><Legend/>{series.map(s=><Line key={s.sourceKey} dataKey={s.key} name={s.name} stroke={colors[s.colorIndex%colors.length]} dot={{r:3}} connectNulls={false}/>)}</LineChart></ResponsiveContainer></div>:<Text ta="center" c="dimmed" py="xl">No observations for this platform in the selected period.</Text>}
    </Paper>
    <Paper withBorder radius="lg" p="md"><Title order={3} ta="center">Daily observations</Title>
      <Table.ScrollContainer minWidth={650}><Table className={classes.table} mt="md"><Table.Thead><Table.Tr><Table.Th>Date</Table.Th><Table.Th>Competitor</Table.Th>{hasLanguages&&<Table.Th>Language</Table.Th>}<Table.Th>Reviews</Table.Th><Table.Th>Rating</Table.Th><Table.Th>Collection</Table.Th></Table.Tr></Table.Thead><Table.Tbody>
        {observed.slice((page-1)*20,page*20).map(r=>{const s=data.sources.find(s=>s.key===r.sourceKey)!;return <Table.Tr key={r.sourceKey+r.date}><Table.Td>{r.date}</Table.Td><Table.Td>{data.config.competitors.find(c=>c.id===s.competitorId)?.name}</Table.Td>{hasLanguages&&<Table.Td>{competitorLanguageLabel(s.url)}</Table.Td>}<Table.Td>{r.reviewCount.toLocaleString()}</Table.Td><Table.Td>{r.rating===null?'—':`${r.rating.toFixed(2)} / ${r.ratingMax}`}</Table.Td><Table.Td>{collectionLabel(r.method)}</Table.Td></Table.Tr>;})}
        {!observed.length&&<Table.Tr><Table.Td colSpan={hasLanguages?6:5}>No observations yet.</Table.Td></Table.Tr>}
      </Table.Tbody></Table></Table.ScrollContainer>
      {observed.length>20&&<Group justify="center" mt="md"><Pagination total={Math.ceil(observed.length/20)} value={page} onChange={setPage}/></Group>}
      <Text size="xs" c="dimmed" ta="center" mt="md">Counts belong to each listing. Translated listings and platforms can share reviews; their counts are not added together.</Text>
    </Paper>
    <Modal opened={draft!==null} onClose={()=>!busy&&setDraft(null)} title="Competitor tracking settings" size="xl" fullScreen={mobile}>
      {draft&&<Stack>{error&&<Alert color="red">{error}</Alert>}<Switch label="Enable automatic checks" checked={draft.enabled} onChange={e=>setDraft({...draft,enabled:e.currentTarget.checked})}/><SimpleGrid cols={2}><NumberInput label="Checks per day" description="Evenly spaced through the day" min={1} max={24} allowDecimal={false} value={draft.checksPerDay} onChange={v=>setDraft({...draft,checksPerDay:Number(v)})}/><NumberInput label="Anchor hour" description={data.timeZone} min={0} max={23} allowDecimal={false} value={draft.hour} onChange={v=>setDraft({...draft,hour:Number(v)})}/></SimpleGrid><Text size="sm" c="dimmed">Checks are spread evenly through the day from this hour. Changes also appear in Settings / Control Panel → Competitors. Missed checks are not backfilled.</Text><Accordion multiple defaultValue={[settingsCompetitor??draft.competitors[0]?.id]}>{draft.competitors.map((c,ci)=>{
        const change=(patch:Partial<typeof c>)=>setDraft({...draft,competitors:draft.competitors.map((v,i)=>i===ci?{...v,...patch}:v)});
        return <Accordion.Item key={c.id} value={c.id}><Accordion.Control>{c.name} · {c.listings.length} listings</Accordion.Control><Accordion.Panel><Stack><TextInput label="Competitor name" value={c.name} onChange={e=>change({name:e.currentTarget.value})}/><Switch label="Track this competitor" checked={c.enabled} onChange={e=>change({enabled:e.currentTarget.checked})}/>{c.listings.map((l,li)=>{
          const patch=(value:Partial<typeof l>)=>change({listings:c.listings.map((v,i)=>i===li?{...v,...value}:v)});
          return <div className={classes.listing} key={li}><Stack gap="sm"><div className={classes.listFields}><Select label="Platform" value={String(l.platformId)} data={platforms.filter(p=>p.id===l.platformId||!c.listings.some(v=>v.platformId===p.id)).map(p=>({value:String(p.id),label:p.name}))} onChange={v=>patch({platformId:Number(v),method:platforms.find(p=>p.id===Number(v))?.slug==='google'?'google-maps':'public-page'})}/><Select label="Collection method" value={l.method} data={[...(platforms.find(p=>p.id===l.platformId)?.slug==='google'?[{value:'google-maps',label:'Google Maps / SerpApi'}]:[]),{value:'public-page',label:'Automatic · public listing metadata'},{value:'manual',label:'Manual observations'}]} onChange={v=>patch({method:v as typeof l.method})}/></div><TextInput label="Exact listing title" value={l.label} onChange={e=>patch({label:e.currentTarget.value})}/><TextInput label="Listing URL" placeholder="https://…" value={l.url} onChange={e=>patch({url:e.currentTarget.value})}/><Group justify="space-between"><Switch label="Enabled" checked={l.enabled} onChange={e=>patch({enabled:e.currentTarget.checked})}/><Button variant="subtle" color="red" onClick={()=>change({listings:c.listings.filter((_,i)=>i!==li)})}>Remove listing</Button></Group></Stack></div>;
        })}{platforms.filter(p=>/civitatis/i.test(p.slug)).map(p=>c.listings.some(l=>l.platformId===p.id)&&c.listings.filter(l=>l.platformId===p.id).length<5&&<Button key={p.id} variant="light" onClick={()=>change({listings:[...c.listings,{platformId:p.id,label:c.name,url:'',method:'public-page',enabled:true}]})}>Add Civitatis Language</Button>)}<Button variant="light" disabled={!platforms.some(p=>!c.listings.some(l=>l.platformId===p.id))} onClick={()=>{const p=platforms.find(p=>!c.listings.some(l=>l.platformId===p.id));if(p)change({listings:[...c.listings,{platformId:p.id,label:c.name,url:'',method:p.slug==='google'?'google-maps':'public-page',enabled:true}]});}}>Add platform listing</Button></Stack></Accordion.Panel></Accordion.Item>;
      })}</Accordion><Alert color="blue">Use one canonical listing per platform and per Civitatis language. Automatic checks depend on the platform exposing identifiable totals and allowing access. No challenge bypass is used. Changing a URL starts a new history; existing observations remain stored.</Alert>{draft.competitors.some(c=>c.enabled&&c.listings.some(l=>l.enabled&&l.method==='google-maps'))&&<Alert color="yellow" title="Shared SerpApi search quota">Google Maps uses one provider search per enabled listing and check, approximately {draft.competitors.reduce((sum,c)=>sum+(c.enabled?c.listings.filter(l=>l.enabled&&l.method==='google-maps').length:0),0)*draft.checksPerDay*30} searches per 30 days at this frequency. The same key is used by SEO analysis. No credits are purchased automatically.</Alert>}<Textarea label="Reason for change" required minRows={2} value={reason} onChange={e=>setReason(e.currentTarget.value)}/><Button loading={busy} disabled={reason.trim().length<5} onClick={()=>act(async()=>{await saveCompetitorConfig(draft,reason);setDraft(null);},'Tracking settings saved. The new schedule applies on the next scheduler tick.')}>Save tracking settings</Button></Stack>}
    </Modal>
    <Modal opened={observation!==null} onClose={()=>!busy&&setObservation(null)} title="Record today’s observation" size="md">
      <Stack>{error&&<Alert color="red">{error}</Alert>}<Text size="sm">{observation?.label}</Text><NumberInput label="Exact review count" min={0} max={2147483647} allowDecimal={false} value={count} onChange={setCount}/><SimpleGrid cols={2}><NumberInput label="Rating" min={0} max={Number(scale)||5} decimalScale={4} value={rating} onChange={setRating}/><NumberInput label="Rating scale maximum" min={1} max={100} value={scale} onChange={setScale}/></SimpleGrid><Textarea label="Observation note / correction reason" minRows={3} required value={note} onChange={e=>setNote(e.currentTarget.value)}/><Text size="xs" c="dimmed">Use the exact platform total. Zero reviews can have a blank rating. The observation and any replacement are audited.</Text><Button loading={busy} disabled={count===''||scale===''||note.trim().length<5} onClick={()=>act(async()=>{await saveCompetitorObservation(observation!.key,Number(count),rating===''?null:Number(rating),Number(scale),note);setObservation(null);},'Observation recorded.')}>Save observation</Button></Stack>
    </Modal>
  </Stack>;
}
export default function Competitors(){return <PageAccessGuard pageSlug={PAGE_SLUGS.competitors}><CompetitorsContent/></PageAccessGuard>;}
