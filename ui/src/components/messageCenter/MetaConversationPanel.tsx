import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {useInfiniteQuery,useQuery,useQueryClient} from '@tanstack/react-query';
import {Accordion,ActionIcon,Alert,Badge,Button,Group,Loader,Paper,ScrollArea,Stack,Text} from '@mantine/core';
import {IconArrowDown,IconArrowBackUp,IconLink,IconRefresh,IconTicket,IconUnlink} from '@tabler/icons-react';
import {metaInboxApi,type MetaMessage,type MetaStatus,type MetaChannel} from '../../api/metaInbox';
import {messageApi,messageError} from '../../api/messageCenter';
import {useModuleAccess} from '../../hooks/useModuleAccess';
import MessageCard from './MessageCard';
import MetaAttachments from './MetaAttachments';
import MetaReplyComposer from './MetaReplyComposer';
import MetaBookingLink from './MetaBookingLink';

export default function MetaConversationPanel({id,channel,status,onBooking}:{id:string;channel:MetaChannel;status:MetaStatus;onBooking:(id:number)=>void}){
  const access=useModuleAccess('message-center-conversations'),cache=useQueryClient();
  const [error,setError]=useState(''),[older,setOlder]=useState<MetaMessage[]>([]),[more,setMore]=useState<boolean|null>(null),[cursor,setCursor]=useState<string|null>(null),[loading,setLoading]=useState(false);
  const [compose,setCompose]=useState<{replyTo?:string;attemptId?:string}|null>(null),[linking,setLinking]=useState(false),[newMessages,setNewMessages]=useState(false);
  const viewport=useRef<HTMLDivElement>(null),first=useRef(true),nearBottom=useRef(true);
  const detail=useQuery({queryKey:['mc-meta-detail',id],queryFn:()=>metaInboxApi.detail(id,undefined,channel),retry:false,refetchInterval:5000});
  const provider=useQuery({queryKey:['mc-meta-refresh',id],queryFn:()=>metaInboxApi.refresh(id),retry:false,staleTime:60000,refetchOnWindowFocus:false});
  const refreshProvider=provider.refetch;
  const bookings=useInfiniteQuery({queryKey:['mc-bookings',id],initialPageParam:0,queryFn:({pageParam})=>messageApi.bookings(id,pageParam),getNextPageParam:(p,_all,previous)=>p.hasMore?previous+25:undefined,retry:false});
  const attempts=useInfiniteQuery({queryKey:['mc-meta-attempts',id],initialPageParam:0,queryFn:({pageParam})=>metaInboxApi.attempts(id,pageParam),getNextPageParam:(p,_all,previous)=>p.hasMore?previous+25:undefined,retry:false,refetchInterval:5000});
  const active=detail.data;
  const messages=useMemo(()=>[...new Map([...older,...(active?.messages??[])].map(m=>[m.id,m])).values()].sort((a,b)=>Date.parse(a.at)-Date.parse(b.at)||a.id.localeCompare(b.id)),[older,active?.messages]);
  const linked=bookings.data?.pages.flatMap(p=>p.rows)??[],issues=attempts.data?.pages.flatMap(p=>p.rows)??[];
  useEffect(()=>{setOlder([]);setMore(null);setCursor(null);setError('');setCompose(null);setLinking(false);first.current=true;},[id]);
  useEffect(()=>{if(provider.data){setCursor(provider.data.nextCursor);void cache.invalidateQueries({queryKey:['mc-meta-detail',id]});void cache.invalidateQueries({queryKey:['mc-meta-conversations']});}},[provider.dataUpdatedAt,provider.data,id,cache]);
  useEffect(()=>{if(active?.id)void messageApi.read(id).then(()=>cache.invalidateQueries({queryKey:['mc-meta-conversations']})).catch(()=>undefined);},[id,active?.id,active?.lastInboundAt,cache]);
  const lastId=messages[messages.length-1]?.id;
  useEffect(()=>{if(!lastId)return;if(first.current||nearBottom.current){first.current=false;requestAnimationFrame(()=>viewport.current?.scrollTo({top:viewport.current.scrollHeight}));setNewMessages(false);}else setNewMessages(true);},[lastId,id]);
  const sent=useCallback(()=>{
    void cache.invalidateQueries({queryKey:['mc-meta-detail',id]});void cache.invalidateQueries({queryKey:['mc-meta-attempts',id]});void cache.invalidateQueries({queryKey:['mc-meta-conversations']});void refreshProvider();
  },[cache,id,refreshProvider]);
  const earlier=async()=>{
    setLoading(true);setError('');try{
      if(!(more??active?.hasMore)&&cursor){const r=await metaInboxApi.refresh(id,cursor);setCursor(r.nextCursor);}
      const before=messages[0],r=await metaInboxApi.detail(id,before,channel);setOlder(p=>[...r.messages,...p]);setMore(r.hasMore);void detail.refetch();
    }catch(e){setError(messageError(e));}finally{setLoading(false);}
  };
  if(detail.isLoading)return <Loader mx="auto"/>;
  return <Stack gap="sm" style={{minWidth:0}}>
    {(error||detail.error)&&<Alert color="red">{error||messageError(detail.error)}</Alert>}
    {provider.error&&<Alert color="orange">Refresh failed: {messageError(provider.error)}. Saved messages remain available.</Alert>}
    {active&&<>
      <Group justify="space-between" wrap="nowrap"><Stack gap={2} style={{minWidth:0}}><Text fw={700} style={{overflowWrap:'anywhere'}}>{active.name||active.address}</Text><Group gap={6}><Badge variant="light">{active.channel==='instagram'?'Instagram':'Messenger'}</Badge><Text size="xs" c="dimmed">{active.address}</Text></Group></Stack>
        <ActionIcon size="lg" variant="light" aria-label="Refresh conversation" loading={provider.isFetching} onClick={()=>void provider.refetch()}><IconRefresh size={18}/></ActionIcon></Group>
      {(linked.length>0||access.canUpdate)&&<Group justify="center" gap="xs">
        {linked.map(b=><Group key={b.id} gap={0}><Button size="compact-xs" variant="light" leftSection={<IconTicket size={14}/>} onClick={()=>onBooking(b.id)}>Booking #{b.id}</Button>{access.canUpdate&&<ActionIcon variant="subtle" size="sm" aria-label={'Remove link to booking '+b.id} onClick={()=>void metaInboxApi.unlinkBooking(id,b.id).then(()=>bookings.refetch()).catch(e=>setError(messageError(e)))}><IconUnlink size={14}/></ActionIcon>}</Group>)}
        {bookings.hasNextPage&&<Button size="compact-xs" variant="subtle" loading={bookings.isFetchingNextPage} onClick={()=>void bookings.fetchNextPage()}>More Bookings</Button>}
        {access.canUpdate&&<Button size="compact-xs" variant="subtle" leftSection={<IconLink size={14}/>} onClick={()=>setLinking(true)}>Link Booking</Button>}
      </Group>}
      {bookings.error&&<Alert color="orange">{messageError(bookings.error)}</Alert>}
      {attempts.error&&<Alert color="orange">Reply status: {messageError(attempts.error)}</Alert>}
      {!!issues.length&&<Accordion variant="contained" defaultValue="issues"><Accordion.Item value="issues"><Accordion.Control><Badge color="orange">{issues.length} reply {issues.length===1?'issue':'issues'}</Badge></Accordion.Control><Accordion.Panel><Stack gap="xs">{issues.map(a=><Paper key={a.id} withBorder p="sm"><Stack gap={5}><Group justify="space-between"><Badge color={a.status==='failed'?'red':'orange'}>{a.status}</Badge><Text size="xs" c="dimmed">{new Date(a.createdAt).toLocaleString('en-GB')}</Text></Group><Text size="sm" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{a.draft.text||a.draft.media?.filename}</Text>{a.canOpen&&<Button size="compact-xs" variant="light" onClick={()=>setCompose({attemptId:a.id})}>View Result</Button>}</Stack></Paper>)}{attempts.hasNextPage&&<Button variant="subtle" loading={attempts.isFetchingNextPage} onClick={()=>void attempts.fetchNextPage()}>Earlier Reply Issues</Button>}</Stack></Accordion.Panel></Accordion.Item></Accordion>}
      <ScrollArea h="clamp(280px,52vh,680px)" viewportRef={viewport} onScrollPositionChange={()=>{const e=viewport.current;nearBottom.current=!!e&&e.scrollHeight-e.scrollTop-e.clientHeight<120;if(nearBottom.current)setNewMessages(false);}}><Stack gap="sm" p={2}>
        {provider.data?.historyLimited&&!cursor&&<Text size="xs" c="dimmed" ta="center">Meta provides only recent Instagram message history. Older messages saved here remain available.</Text>}
        {((more??active.hasMore)||cursor)&&<Button variant="subtle" loading={loading} onClick={()=>void earlier()}>Earlier Messages</Button>}
        {!messages.length&&<Text ta="center" c="dimmed" py="xl">{provider.isFetching?'Loading messages…':'No saved messages yet.'}</Text>}
        {messages.map(m=><MessageCard key={m.id} message={m} conversation={id} onError={setError}
          emptyLabel={m.meta?.unsupported?'Unsupported message':m.meta?.attachments.length?'Attachment':'No message text'}
          extraContent={!m.revoked&&m.meta?<MetaAttachments attachments={m.meta.attachments} conversation={id} providerId={m.providerId} onError={setError}/>:undefined}
          onReply={access.canCreate&&!m.revoked?()=>setCompose({replyTo:m.providerId}):undefined}/>) }
      </Stack></ScrollArea>
      {newMessages&&<Button size="compact-xs" variant="light" leftSection={<IconArrowDown size={16}/>} onClick={()=>{viewport.current?.scrollTo({top:viewport.current.scrollHeight,behavior:'smooth'});setNewMessages(false);}}>New Messages</Button>}
      {access.canCreate&&<Group justify="center"><Button leftSection={<IconArrowBackUp size={17}/>} onClick={()=>setCompose({})}>Reply</Button></Group>}
      {compose&&<MetaReplyComposer key={compose.attemptId??compose.replyTo??'new'} conversation={active} status={status} replyTo={compose.replyTo} attemptId={compose.attemptId} onClose={()=>setCompose(null)} onSent={sent}/>}
      {linking&&<MetaBookingLink conversation={id} messages={messages} onClose={()=>setLinking(false)} onLinked={()=>{void bookings.refetch();void detail.refetch();}}/>}
    </>}
  </Stack>;
}
