import {useState} from 'react';
import {useParams} from 'react-router-dom';
import {useQuery} from '@tanstack/react-query';
import {isAxiosError} from 'axios';
import {Alert,Badge,Button,Card,Code,Container,Group,Loader,Stack,Text,Title} from '@mantine/core';
import {IconShieldCheck} from '@tabler/icons-react';
import axios from '../utils/axiosInstance';
import {useAppSelector} from '../store/hooks';
import McpEmailPreview, {mcpEmailChange} from './McpEmailPreview';
type Preview={id:string;capability:string;status:string;expiresAt:string;previewHash:string;summary:string;before:unknown;change:unknown;effects:string[];errorReference:string|null};
const errorText=(error:unknown)=>isAxiosError(error)?String(error.response?.data?.message??error.message):'This action could not be reviewed.';
export default function McpActionReview(){
  const {id}=useParams(),userId=useAppSelector(state=>state.session.loggedUserId),[busy,setBusy]=useState(false),[error,setError]=useState<string|null>(null);
  const query=useQuery<Preview>({queryKey:['mcp-action',userId,id],enabled:Boolean(userId&&id),queryFn:async()=>(await axios.get(`/mcp/manage/actions/${encodeURIComponent(id??'')}`)).data,retry:false});
  const preview=query.data;
  const emailChange=preview?.capability==='messages.send_saved_email'?mcpEmailChange(preview.change):null;
  const decide=async(allow:boolean)=>{if(!preview)return;setBusy(true);setError(null);try{await axios.post(`/mcp/manage/actions/${preview.id}`,{allow,previewHash:preview.previewHash});await query.refetch();}catch(e){setError(errorText(e));}finally{setBusy(false);}};
  return <Container size="md" py="xl"><Stack gap="lg" ta="center">
    <Group justify="center"><IconShieldCheck size={30}/><Title order={1}>Review ChatGPT Action</Title></Group>
    {(error||query.error)&&<Alert color="red">{error??errorText(query.error)}</Alert>}
    {query.isLoading&&<Group justify="center"><Loader/></Group>}
    {preview&&<Card withBorder radius="lg" p="lg"><Stack gap="lg">
      <Title order={2}>{preview.summary}</Title><Group justify="center"><Badge color={preview.status==='approved'?'teal':preview.status==='prepared'?'yellow':'gray'}>{preview.status}</Badge></Group>
      <Text size="sm" c="dimmed">Expires {new Date(preview.expiresAt).toLocaleString()}</Text>
      {emailChange?<McpEmailPreview change={emailChange}/>:<Card withBorder radius="md"><Stack align="center" gap="sm"><Title order={3}>Requested Change</Title><Code block style={{textAlign:'left',maxWidth:'100%',overflowWrap:'anywhere',whiteSpace:'pre-wrap'}}>{JSON.stringify(preview.change,null,2)}</Code></Stack></Card>}
      <Stack gap="xs">{preview.effects.map((effect,index)=><Text key={index}>{effect}</Text>)}</Stack>
      <details><summary style={{cursor:'pointer',fontWeight:600}}>Current Information</summary><Code block mt="sm" style={{textAlign:'left',maxHeight:400,overflow:'auto',whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{JSON.stringify(preview.before,null,2)}</Code></details>
      {preview.status==='prepared'&&<Group justify="center" grow><Button variant="default" disabled={busy} onClick={()=>void decide(false)}>Reject</Button><Button loading={busy} onClick={()=>void decide(true)}>Approve This Exact Action</Button></Group>}
      {preview.status==='approved'&&<Alert color="teal">Approved. Return to ChatGPT to execute this operation. Changes to the underlying information require a new preview.</Alert>}
      {preview.errorReference&&<Alert color="orange">The outcome needs review in application history. Do not repeat this action. Reference: {preview.errorReference}</Alert>}
    </Stack></Card>}
  </Stack></Container>;
}
