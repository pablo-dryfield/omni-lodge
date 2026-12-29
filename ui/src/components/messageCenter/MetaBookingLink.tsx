import {useState} from 'react';
import {Alert,Button,Group,Modal,Paper,Select,Stack,Text,TextInput} from '@mantine/core';
import {IconLink,IconSearch} from '@tabler/icons-react';
import {metaInboxApi,type MetaMessage,type MetaBookingPreview} from '../../api/metaInbox';
import {messageError} from '../../api/messageCenter';
export default function MetaBookingLink({conversation,messages,onClose,onLinked}:{conversation:string;messages:MetaMessage[];onClose:()=>void;onLinked:()=>void}){
  const [reference,setReference]=useState(''),[source,setSource]=useState<string|null>(null),[preview,setPreview]=useState<MetaBookingPreview|null>(null),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const candidates=messages.filter(m=>m.direction==='inbound'&&!m.revoked&&m.text.trim());
  const message=candidates.find(m=>m.providerId===source);
  return <Modal opened onClose={onClose} title="Link Booking" centered size="lg"><Stack>
    {error&&<Alert color="red">{error}</Alert>}
    <Select label="Customer message" placeholder="Choose the message with the booking reference" searchable data={candidates.map(m=>({value:m.providerId,label:new Date(m.at).toLocaleString('en-GB')+' · '+m.text.slice(0,100)}))} value={source} onChange={v=>{setSource(v);setPreview(null);}}/>
    {message&&<Paper p="sm" withBorder><Text size="sm" style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{message.text}</Text></Paper>}
    <TextInput label="Booking reference" placeholder="Full platform reference or #OmniLodge booking ID" value={reference} maxLength={120} onChange={e=>{setReference(e.currentTarget.value);setPreview(null);}}/>
    {preview&&<Paper withBorder p="md"><Stack align="center" gap={4}><Text fw={700}>Booking #{preview.booking.id}</Text><Text>{preview.booking.reference}</Text><Text>{preview.booking.product}</Text><Text size="sm">{preview.booking.date} · {preview.booking.status}</Text></Stack></Paper>}
    <Group justify="center"><Button variant="default" onClick={onClose}>Cancel</Button>{preview?<Button leftSection={<IconLink size={17}/>} loading={busy} onClick={()=>{setBusy(true);void metaInboxApi.linkBooking(conversation,preview).then(()=>{onLinked();onClose();}).catch(e=>setError(messageError(e))).finally(()=>setBusy(false));}}>Confirm Link</Button>:<Button leftSection={<IconSearch size={17}/>} disabled={!source||!reference.trim()} loading={busy} onClick={()=>{setBusy(true);setError('');void metaInboxApi.bookingPreview(conversation,reference,source!).then(setPreview).catch(e=>setError(messageError(e))).finally(()=>setBusy(false));}}>Find Booking</Button>}</Group>
  </Stack></Modal>;
}
