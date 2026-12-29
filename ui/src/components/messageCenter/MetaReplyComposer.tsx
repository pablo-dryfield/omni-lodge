import {useEffect,useRef,useState} from 'react';
import {Alert,Badge,Button,Checkbox,FileInput,Group,Image,Modal,Paper,Stack,Text,Textarea} from '@mantine/core';
import {IconEye,IconPaperclip,IconSend,IconRefresh} from '@tabler/icons-react';
import {metaInboxApi,type MetaConversation,type MetaMedia,type MetaReply,type MetaStatus} from '../../api/metaInbox';
import {messageError} from '../../api/messageCenter';

export default function MetaReplyComposer({conversation,status,replyTo,attemptId,onClose,onSent}:{conversation:MetaConversation;status:MetaStatus;replyTo?:string;attemptId?:string;onClose:()=>void;onSent:()=>void}){
  const key='omni-meta-reply:'+conversation.id;
  const [id,setId]=useState(()=>attemptId??sessionStorage.getItem(key)??crypto.randomUUID());
  const [text,setText]=useState(''),[media,setMedia]=useState<MetaMedia|null>(null),[file,setFile]=useState<File|null>(null),[url,setUrl]=useState<string|null>(null);
  const [quoted,setQuoted]=useState(replyTo);
  const [human,setHuman]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState(''),[prepared,setPrepared]=useState<MetaReply|null>(null),[recovering,setRecovering]=useState(Boolean(attemptId??sessionStorage.getItem(key)));
  const [reviewReason,setReviewReason]=useState(''),[reviewOpen,setReviewOpen]=useState(false);
  const initial=useRef(true);
  useEffect(()=>()=>{if(url)URL.revokeObjectURL(url);},[url]);
  useEffect(()=>{
    if(!initial.current)return;initial.current=false;
    const saved=attemptId??sessionStorage.getItem(key);if(!saved)return;
    void metaInboxApi.result(saved).then(r=>{if(r.conversationId!==conversation.id)throw new Error('The saved reply belongs to a different conversation.');setPrepared(r);setText(r.draft.text);setMedia(r.draft.media??null);setHuman(r.draft.humanAgent);setQuoted(r.draft.replyTo??undefined);})
      .catch(e=>{setError(messageError(e));sessionStorage.removeItem(key);setId(crypto.randomUUID());}).finally(()=>setRecovering(false));
  },[key,attemptId,conversation.id]);
  useEffect(()=>{
    if(prepared?.status!=='sending')return;
    const timer=setInterval(()=>{void metaInboxApi.result(prepared.id).then(r=>{setPrepared(r);if(r.status==='sent')onSent();}).catch(e=>setError(messageError(e)));},5000);
    return()=>clearInterval(timer);
  },[prepared?.id,prepared?.status,onSent]);
  const reset=()=>{setPrepared(null);setId(crypto.randomUUID());sessionStorage.removeItem(key);setError('');};
  const newReply=()=>{reset();setText('');setMedia(null);setFile(null);setUrl(null);setHuman(false);setQuoted(undefined);};
  const frozen=!!prepared&&['sending','sent','unknown'].includes(prepared.status);
  const last=conversation.lastInboundAt?Date.parse(conversation.lastInboundAt):NaN;
  const age=Date.now()-last,canHuman=status.humanAgent&&age>=86400000&&age<7*86400000;
  const canReply=Number.isFinite(age)&&(age<86400000||(canHuman&&human));
  const upload=async(value:File|null)=>{
    reset();setFile(value);setMedia(null);setUrl(null);if(!value)return;
    setBusy(true);try{const m=await metaInboxApi.upload(conversation.channel,value);setMedia(m);setUrl(m.type==='image'?URL.createObjectURL(value):null);}catch(e){setError(messageError(e));setFile(null);}finally{setBusy(false);}
  };
  const preview=async()=>{
    setBusy(true);setError('');try{const r=await metaInboxApi.prepare({id,conversationId:conversation.id,text,mediaId:media?.id,replyTo:quoted,humanAgent:human});setPrepared(r);sessionStorage.setItem(key,r.id);}catch(e){setError(messageError(e));}finally{setBusy(false);}
  };
  const refresh=async()=>{setBusy(true);try{const r=await metaInboxApi.result(prepared?.id??id);setPrepared(r);if(r.status==='sent')onSent();}catch(e){setError(messageError(e));}finally{setBusy(false);}};
  const send=async()=>{
    if(!prepared?.digest)return;
    setBusy(true);setError('');try{const r=await metaInboxApi.send(prepared.id,prepared.digest);setPrepared(r);if(r.status==='sent')onSent();}
    catch(e){setError(messageError(e));setPrepared(p=>p?{...p,status:'sending'}:p);}finally{setBusy(false);}
  };
  const uncertain=prepared?.status==='unknown'&&!prepared.reviewedAt;
  return <Modal opened onClose={onClose} title={prepared?'Review Reply':'Reply'} size="lg" centered>
    <Stack align="stretch" gap="md">
      <Group justify="center"><Badge>{conversation.channel==='instagram'?'Instagram':'Messenger'}</Badge><Text fw={700}>{conversation.name||conversation.address}</Text></Group>
      {error&&<Alert color="red">{error}</Alert>}
      {recovering?<Text ta="center">Loading saved reply…</Text>:prepared?<>
        <Paper withBorder p="md" radius="md"><Stack align="center"><Badge color={prepared.status==='sent'?'teal':uncertain?'orange':'blue'}>{prepared.status}</Badge>
          {prepared.draft.text&&<Text style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{prepared.draft.text}</Text>}
          {prepared.draft.media&&<Text>{prepared.draft.media.filename}</Text>}{url&&<Image src={url} alt="Selected attachment" maw={280} fit="contain"/>}
          {prepared.draft.humanAgent&&<Badge variant="outline">Manual support reply</Badge>}</Stack></Paper>
        {prepared.error&&<Alert color="red">{prepared.error}</Alert>}
        {uncertain&&<Alert color="orange">The outcome is unconfirmed. Check the conversation and ask an administrator to reconcile this reply before sending again.</Alert>}
        {prepared.status==='sent'&&<Text ta="center" size="sm">Sent. The conversation updates from Meta’s message history.</Text>}
        <Group justify="center">
          {(prepared.status==='prepared'||prepared.status==='expired'||prepared.status==='failed'||!!prepared.reviewedAt||prepared.status==='sent')&&<Button variant="default" onClick={prepared.status==='sent'?newReply:reset}>{prepared.status==='sent'?'New Reply':'Edit Reply'}</Button>}
          {prepared.status==='prepared'&&prepared.canConfirm!==false&&<Button leftSection={<IconSend size={17}/>} loading={busy} onClick={()=>void send()}>Confirm & Send</Button>}
          {['sending','unknown'].includes(prepared.status)&&<Button variant="light" leftSection={<IconRefresh size={17}/>} loading={busy} onClick={()=>void refresh()}>Refresh Status</Button>}
          {uncertain&&prepared.canReview&&<Button variant="default" onClick={()=>setReviewOpen(v=>!v)}>Reconcile</Button>}
        </Group>
        {reviewOpen&&<Stack><Textarea label="Provider checks and review reason" value={reviewReason} maxLength={500} onChange={e=>setReviewReason(e.currentTarget.value)}/><Alert color="orange">Recording this review permits a new reply. It does not prove that the earlier message failed; sending again could create a duplicate.</Alert><Button disabled={reviewReason.trim().length<10} loading={busy} onClick={()=>{setBusy(true);void metaInboxApi.review(prepared.id,reviewReason).then(r=>{setPrepared(r);setReviewOpen(false);}).catch(e=>setError(messageError(e))).finally(()=>setBusy(false));}}>Record Review</Button></Stack>}
      </>:<>
        <Textarea label="Message" placeholder="Write your reply…" value={text} minRows={4} autosize maxRows={10} maxLength={1000} disabled={busy||frozen} onChange={e=>{reset();setText(e.currentTarget.value);}}/>
        <FileInput label="Attachment" leftSection={<IconPaperclip size={17}/>} value={file} clearable disabled={busy||frozen} accept="image/jpeg,image/png,image/gif,video/mp4,audio/mp4,audio/mpeg,audio/ogg,application/pdf" onChange={v=>void upload(v)}/>
        {media&&<Text ta="center" size="sm">{media.filename}</Text>}{url&&<Image src={url} alt="Selected attachment" maw={280} mx="auto" fit="contain"/>}
        {text&&media&&<Alert color="orange">Send the text and attachment as separate replies.</Alert>}
        {canHuman&&<Checkbox label="Manual customer-support reply" checked={human} onChange={e=>{reset();setHuman(e.currentTarget.checked);}}/>}
        {!canReply&&<Alert color="orange">{canHuman?'Choose a manual support reply to continue.':'The reply window is closed. The customer needs to send a new message.'}</Alert>}
        <Group justify="center"><Button variant="default" onClick={onClose}>Cancel</Button><Button leftSection={<IconEye size={17}/>} loading={busy} disabled={!canReply||(!text.trim()&&!media)||(!!text.trim()&&!!media)} onClick={()=>void preview()}>Preview Reply</Button></Group>
      </>}
    </Stack>
  </Modal>;
}
