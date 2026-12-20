import { useEffect, useState } from "react";
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Accordion, Alert, Badge, Button, Group, Loader, Stack, Text } from "@mantine/core";
import { IconRefresh } from "@tabler/icons-react";
import { messageApi, messageError, type Channel } from "../../api/messageCenter";
import { useModuleAccess } from "../../hooks/useModuleAccess";
import ConversationPanel from "./ConversationPanel";
import MessageCard from "./MessageCard";

function MailboxRefresh({bookingId,account,onRefreshed}:{bookingId:number;account:string;onRefreshed:()=>void}) {
  const [cursor,setCursor]=useState<string|null>(null);
  const refresh=useMutation({mutationFn:(next:string|undefined)=>messageApi.refreshBookingEmail(bookingId,account,next),
    onSuccess:data=>{setCursor(data.nextCursor);onRefreshed();}});
  const {mutate}=refresh;
  useEffect(()=>{mutate(undefined);},[mutate]);
  return <Stack gap="xs">
    <Group gap="xs">
      <Button size="compact-xs" variant="light" loading={refresh.isPending} leftSection={<IconRefresh size={14}/>} onClick={()=>mutate(undefined)}>Refresh {account} mail</Button>
      {cursor&&<Button size="compact-xs" variant="subtle" disabled={refresh.isPending} onClick={()=>mutate(cursor)}>More matching {account} mail</Button>}
    </Group>
    {refresh.isPending&&<Text size="xs" c="dimmed">Searching {account} Gmail…</Text>}
    {refresh.error&&<Alert color="orange">{messageError(refresh.error)}</Alert>}
    {refresh.data?.warnings.map(w=><Alert key={w} color="orange">{w}</Alert>)}
  </Stack>;
}
function StoredEmail({id}:{id:string}) {
  const preview=useQuery({queryKey:['mc-import',id],queryFn:()=>messageApi.importPreview(id),retry:false});
  return <>{preview.isLoading&&<Loader size="sm"/>}{preview.error&&<Alert color="red">{messageError(preview.error)}</Alert>}
    {preview.data&&<MessageCard message={preview.data.message} onError={()=>undefined}/>}</>;
}
export default function BookingCommunications({bookingId,channel,readOnly=false}:{bookingId:number;channel:Channel;readOnly?:boolean}) {
  const access=useModuleAccess('message-center-conversations'),cache=useQueryClient();
  const [selected,setSelected]=useState<string|null>(null);
  useEffect(()=>setSelected(null),[bookingId,channel]);
  const key=['mc-booking-conversations',bookingId,channel];
  // Start mailbox lookup without waiting for the archive search. Gmail failures
  // never replace the saved preview, and a slow archive cannot prevent Gmail search.
  const mailbox=useQuery({queryKey:['mc-booking-contact',bookingId],
    queryFn:({signal})=>messageApi.bookingContact(bookingId,signal),
    enabled:access.canView&&channel==='email',retry:false,staleTime:60000,refetchOnWindowFocus:false});
  const query=useInfiniteQuery({queryKey:key,initialPageParam:0,
    queryFn:({pageParam,signal})=>messageApi.bookingConversations(bookingId,pageParam,channel,signal),
    getNextPageParam:(last,_all,previous)=>last.hasMore?previous+25:undefined,
    enabled:access.canView,retry:false,staleTime:60000,refetchOnWindowFocus:false});
  const deliveries=useInfiniteQuery({queryKey:['mc-booking-deliveries',bookingId,channel],initialPageParam:0,
    queryFn:({pageParam})=>messageApi.bookingDeliveries(bookingId,channel,pageParam),
    getNextPageParam:(last,_all,previous)=>last.hasMore?previous+25:undefined,
    enabled:access.canView,retry:false,refetchInterval:30000});
  if(!access.ready)return <Loader size="sm"/>;
  if(!access.canView)return <Text size="sm" c="dimmed">Message Center access is required to view customer conversations.</Text>;
  const items=[...new Map((query.data?.pages.flatMap(p=>p.rows).filter(c=>c.channel===channel)??[]).map(c=>[c.id,c])).values()];
  const imports=[...new Map((query.data?.pages.flatMap(p=>p.imports??[])??[]).map(m=>[m.messageId||m.id,m])).values()];
  const choices=[...items.map(c=>({id:c.id,label:c.subject||c.name||c.address||'Conversation',at:c.lastMessageAt})),
    ...imports.map(m=>({id:'import:'+m.id,label:m.subject||m.fromAddress||'Stored email',at:m.at}))]
    .sort((a,b)=>Date.parse(b.at)-Date.parse(a.at));
  const active=choices.find(c=>c.id===selected)??(selected&&!selected.startsWith('import:')?{id:selected,label:'Conversation',at:''}:choices[0]);
  const contact=mailbox.data?.contact??query.data?.pages[0]?.contact;
  const mailboxes=mailbox.data?.mailboxes??query.data?.pages[0]?.mailboxes??[];
  const attempts=deliveries.data?.pages.flatMap(p=>p.rows)??[];
  return <Stack gap="sm" style={{minWidth:0}}>
    <Group justify="space-between">
      <Text fw={600} style={{overflowWrap:'anywhere'}}>{channel==='whatsapp'?contact?.phone:contact?.email}</Text>
      <Button size="compact-xs" variant="subtle" aria-label="Refresh saved messages" onClick={()=>{void query.refetch();void deliveries.refetch();}}><IconRefresh size={16}/></Button>
    </Group>
    {query.isLoading&&<Loader size="sm"/>}
    {query.error&&<Alert color="red">{messageError(query.error)} <Button size="compact-xs" onClick={()=>void query.refetch()}>Retry</Button></Alert>}
    {channel==='email'&&mailboxes.map(account=><MailboxRefresh key={`${bookingId}:${account}`} bookingId={bookingId} account={account} onRefreshed={()=>void cache.invalidateQueries({queryKey:key})}/>)}
    {mailbox.error&&<Alert color="orange">Gmail lookup: {messageError(mailbox.error)}</Alert>}
    {deliveries.error&&<Alert color="orange">Delivery history: {messageError(deliveries.error)}</Alert>}
    {!!attempts.length&&<Accordion variant="contained" defaultValue={attempts.some(d=>['failed','unknown','blocked'].includes(d.status))?'deliveries':null}><Accordion.Item value="deliveries"><Accordion.Control>Delivery History</Accordion.Control><Accordion.Panel><Stack gap="sm">
      {attempts.map(d=><Stack key={d.id} gap={4} p="sm" style={{borderBottom:'1px solid var(--mantine-color-gray-3)'}}>
        <Group justify="space-between"><Text fw={600} size="sm">{d.name}</Text><Badge color={['failed','unknown','blocked'].includes(d.status)?'red':['sent','delivered','read'].includes(d.status)?'teal':'gray'}>{d.status}</Badge></Group>
        <Text size="xs" c="dimmed">{d.address} ? {new Date(d.at).toLocaleString('en-GB')}</Text>
        {d.dueAt&&<Text size="xs">Scheduled: {new Date(d.dueAt).toLocaleString('en-GB')}</Text>}
        {d.error&&<Alert color={d.status==='failed'?'red':'orange'}>{d.error}</Alert>}
        {d.conversationId&&<Button variant="light" size="compact-xs" onClick={()=>setSelected(d.conversationId)}>View Conversation</Button>}
        {d.draft&&!d.providerId&&<details><summary>Submitted draft</summary><Text size="sm" style={{whiteSpace:'pre-wrap'}}>{d.draft.text||d.draft.templateName||'No text body'}</Text></details>}
      </Stack>)}
      {deliveries.hasNextPage&&<Button size="compact-xs" loading={deliveries.isFetchingNextPage} onClick={()=>void deliveries.fetchNextPage()}>More deliveries</Button>}
    </Stack></Accordion.Panel></Accordion.Item></Accordion>}
    {choices.length>1&&<Group gap="xs">{choices.map(c=><Button key={c.id} size="compact-xs" variant={active?.id===c.id?'filled':'light'} style={{maxWidth:'100%',height:'auto',minHeight:30}} styles={{label:{whiteSpace:'normal',overflowWrap:'anywhere'}}} onClick={()=>setSelected(c.id)}>{c.label}</Button>)}</Group>}
    {active?(active.id.startsWith('import:')?<StoredEmail key={active.id} id={active.id.slice(7)}/>:<ConversationPanel key={active.id} id={active.id} readOnly={readOnly}/>):!query.isLoading&&!query.error&&<Text size="sm" c="dimmed">No linked {channel==='email'?'email':'WhatsApp'} conversations.</Text>}
    {query.hasNextPage&&<Button size="compact-xs" loading={query.isFetchingNextPage} onClick={()=>void query.fetchNextPage()}>More conversations</Button>}
  </Stack>;
}
