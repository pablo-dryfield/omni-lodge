import {useEffect,useState} from 'react';
import {useInfiniteQuery,useQuery,useQueryClient} from '@tanstack/react-query';
import {ActionIcon,Alert,Avatar,Badge,Button,Center,Group,Loader,Paper,ScrollArea,Stack,Switch,Text,TextInput} from '@mantine/core';
import {useDebouncedValue,useMediaQuery} from '@mantine/hooks';
import {IconArrowLeft,IconRefresh,IconSearch} from '@tabler/icons-react';
import {metaInboxApi,type MetaChannel} from '../../api/metaInbox';
import {messageError} from '../../api/messageCenter';
import MetaConversationPanel from './MetaConversationPanel';
import classes from './MetaInboxView.module.css';

export default function MetaInboxView({channel,selected,params,update,onBooking}:{channel:MetaChannel;selected:string|null;params:URLSearchParams;update:(patch:Record<string,string|null>)=>void;onBooking:(id:number)=>void}){
  const mobile=useMediaQuery('(max-width:48em)'),cache=useQueryClient();
  const [search,setSearch]=useState(params.get('q')??''),[q]=useDebouncedValue(search,350),[cursor,setCursor]=useState<string|null>(null),[syncing,setSyncing]=useState(false),[error,setError]=useState('');
  const unread=params.get('unread')==='1';
  const status=useQuery({queryKey:['mc-meta-status'],queryFn:metaInboxApi.status,retry:false,refetchInterval:60000});
  const ready=status.data?.enabled&&status.data.channels.some(c=>c.channel===channel&&c.configured&&c.valid!==false);
  const list=useInfiniteQuery({queryKey:['mc-meta-conversations',channel,q,unread],initialPageParam:0,queryFn:({pageParam})=>metaInboxApi.list(channel,q,unread,pageParam),getNextPageParam:(p,_all,previous)=>p.hasMore?previous+25:undefined,enabled:!!ready,retry:false,refetchInterval:10000});
  const provider=useQuery({queryKey:['mc-meta-discovery',channel],queryFn:()=>metaInboxApi.sync(channel),enabled:!!ready,retry:false,staleTime:60000,refetchOnWindowFocus:false});
  useEffect(()=>{if(provider.data){setCursor(provider.data.nextCursor);void cache.invalidateQueries({queryKey:['mc-meta-conversations',channel]});}},[provider.dataUpdatedAt,provider.data,channel,cache]);
  useEffect(()=>{if((params.get('q')??'')!==q)update({q:q||null});},[q,update,params]);
  const rows=[...new Map((list.data?.pages.flatMap(p=>p.rows)??[]).map(c=>[c.id,c])).values()];
  const more=async()=>{if(!cursor)return;setSyncing(true);setError('');try{const r=await metaInboxApi.sync(channel,cursor);setCursor(r.nextCursor);void list.refetch();}catch(e){setError(messageError(e));}finally{setSyncing(false);}};
  if(status.isLoading)return <Center mih={180}><Loader/></Center>;
  if(status.error)return <Alert color="red">{messageError(status.error)}</Alert>;
  if(!status.data?.enabled)return <Alert color="yellow">Messenger and Instagram inbox is disabled in Control Panel.</Alert>;
  if(!ready)return <Alert color="orange">Connect the business account in Social Media → Meta before using this inbox.</Alert>;
  return <Stack gap="sm" style={{minWidth:0}}>
    {(error||list.error||provider.error)&&<Alert color="orange">{error||messageError(list.error||provider.error)}</Alert>}
    <div className={classes.workspace}>
      {(!mobile||!selected)&&<Paper withBorder radius="md" p="sm" className={classes.list}><Stack gap="sm">
        <Group wrap="nowrap"><TextInput aria-label="Search conversations" placeholder="Name or contact ID" leftSection={<IconSearch size={16}/>} value={search} onChange={e=>setSearch(e.currentTarget.value)} style={{flex:1,minWidth:0}}/><ActionIcon variant="light" size="lg" aria-label="Refresh conversations" loading={provider.isFetching} onClick={()=>void provider.refetch()}><IconRefresh size={18}/></ActionIcon></Group>
        <Group justify="center"><Switch label="Unread only" checked={unread} onChange={e=>update({unread:e.currentTarget.checked?'1':null})}/></Group>
        <ScrollArea h={mobile?'auto':'66vh'}><Stack gap="xs">
          {list.isLoading&&<Center><Loader size="sm"/></Center>}
          {!rows.length&&!list.isLoading&&<Text ta="center" c="dimmed" py="xl">{provider.isFetching?'Loading conversations…':'No saved conversations found.'}</Text>}
          {rows.map(c=><button type="button" className={classes.row+' '+(selected===c.id?classes.selected:'')} key={c.id} onClick={()=>update({conversation:c.id})} aria-current={selected===c.id?'true':undefined}>
            <Group gap="sm" wrap="nowrap"><Avatar radius="xl" color={channel==='instagram'?'grape':'blue'}>{(c.name||c.address||'?').slice(0,2).toUpperCase()}</Avatar><div className={classes.name}><Group justify="space-between" gap="xs" wrap="nowrap"><Text fw={c.unread?700:500} size="sm" style={{overflowWrap:'anywhere'}}>{c.name||c.address}</Text>{c.unread&&<Badge size="xs" circle aria-label="Unread">●</Badge>}</Group><Text size="xs" c="dimmed">{new Date(c.lastMessageAt).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'})}</Text></div></Group>
          </button>)}
          {list.hasNextPage&&<Button variant="subtle" loading={list.isFetchingNextPage} onClick={()=>void list.fetchNextPage()}>More Conversations</Button>}
          {cursor&&<Button variant="light" loading={syncing} onClick={()=>void more()}>Earlier Conversations from Meta</Button>}
        </Stack></ScrollArea>
      </Stack></Paper>}
      {(!mobile||selected)&&<Paper withBorder p={{base:'sm',sm:'md'}} radius="md" className={classes.conversation}>
        {mobile&&selected&&<Button mb="sm" variant="subtle" leftSection={<IconArrowLeft size={17}/>} onClick={()=>update({conversation:null})}>Conversations</Button>}
        {selected?<MetaConversationPanel key={selected} id={selected} channel={channel} status={status.data} onBooking={onBooking}/>:<Center mih={280}><Text c="dimmed" ta="center">Select a conversation</Text></Center>}
      </Paper>}
    </div>
  </Stack>;
}
