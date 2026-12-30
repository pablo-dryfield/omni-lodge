import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { Alert, Badge, Button, Card, Code, Container, Group, Loader, Stack, Text, ThemeIcon, Title } from '@mantine/core';
import { IconLink, IconShieldLock } from '@tabler/icons-react';
import axios from '../utils/axiosInstance';
import { useAppSelector } from '../store/hooks';
type Connection={id:string;clientName:string;scopes:string[];expiresAt:string;revokedAt:string|null;createdAt:string};
type Preview={clientName:string;scopes:string[];companyId:string;expiresAt:string};
type List={enabled:boolean;serverUrl:string;connections:Connection[]};
const message=(error:unknown)=>isAxiosError(error)?String(error.response?.data?.message??error.message):'The connection request could not be completed.';
export default function McpConnections(){
  const [params]=useSearchParams(),request=params.get('request');
  const userId=useAppSelector(state=>state.session.loggedUserId);
  const [busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null),[disconnect,setDisconnect]=useState<string|null>(null);
  const query=useQuery<Preview|List>({queryKey:['mcp-connections',userId,request],enabled:Boolean(userId),queryFn:async()=>(await axios.get(request?`/mcp/manage/authorization/${encodeURIComponent(request)}`:'/mcp/manage/connections')).data,retry:false});
  const approve=async(allow:boolean)=>{if(!request)return;setBusy(true);setError(null);try{const {data}=await axios.post<{redirectUrl:string}>(`/mcp/manage/authorization/${encodeURIComponent(request)}`,{allow});window.location.assign(data.redirectUrl);}catch(e){setError(message(e));setBusy(false);}};
  const revoke=async(id:string)=>{setBusy(true);setError(null);try{await axios.delete(`/mcp/manage/connections/${id}`);setDisconnect(null);await query.refetch();}catch(e){setError(message(e));}finally{setBusy(false);}};
  const preview=query.data&&'clientName'in query.data?query.data:null,list=query.data&&'connections'in query.data?query.data:null;
  return <Container size="sm" py="xl"><Stack align="stretch" gap="lg" ta="center">
    <Group justify="center"><ThemeIcon size="lg" variant="light"><IconLink size={22}/></ThemeIcon><Title order={1}>{request?'Connect ChatGPT':'ChatGPT Connections'}</Title></Group>
    {(error||query.error)&&<Alert color="red">{error??message(query.error)}</Alert>}
    {query.isLoading&&<Group justify="center"><Loader/></Group>}
    {preview&&<Card withBorder radius="lg" p="xl"><Stack align="center" gap="md">
      <IconShieldLock size={36}/><Title order={2}>{preview.clientName}</Title>
      <Text>This connection uses your OmniLodge permissions. It cannot grant access you do not have.</Text>
      <Group justify="center">{preview.scopes.map(scope=><Badge key={scope} variant="light">{scope==='app:read'?'Read permitted data':scope==='app:write'?'Prepare permitted actions':'Keep connection signed in'}</Badge>)}</Group>
      <Text size="sm" c="dimmed">High-impact actions require approval. You can disconnect at any time.</Text>
      <Group justify="center" grow style={{width:'100%'}}><Button variant="default" disabled={busy} onClick={()=>void approve(false)}>Decline</Button><Button loading={busy} onClick={()=>void approve(true)}>Connect</Button></Group>
    </Stack></Card>}
    {list&&<>
      {!list.enabled&&<Alert color="yellow">ChatGPT access is currently suspended.</Alert>}
      <Card withBorder radius="lg" p="lg"><Stack align="center"><Text fw={700}>MCP Server</Text><Code style={{overflowWrap:'anywhere',whiteSpace:'normal'}}>{list.serverUrl}</Code></Stack></Card>
      {list.connections.length===0&&<Text c="dimmed">No connections found.</Text>}
      {list.connections.map(c=>{const active=!c.revokedAt&&new Date(c.expiresAt).getTime()>Date.now();return <Card key={c.id} withBorder radius="lg" p="lg"><Stack align="center">
        <Title order={3}>{c.clientName}</Title><Badge color={active?'teal':'gray'}>{c.revokedAt?'Disconnected':active?'Active':'Expired'}</Badge>
        <Text size="sm" c="dimmed">Expires {new Date(c.expiresAt).toLocaleString()}</Text>
        {active&&(disconnect===c.id?<Group justify="center"><Button variant="default" disabled={busy} onClick={()=>setDisconnect(null)}>Cancel</Button><Button color="red" loading={busy} onClick={()=>void revoke(c.id)}>Confirm Disconnect</Button></Group>:<Button color="red" variant="light" disabled={busy} onClick={()=>setDisconnect(c.id)}>Disconnect</Button>)}
      </Stack></Card>;})}
    </>}
  </Stack></Container>;
}
