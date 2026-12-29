import {useEffect,useState} from 'react';
import {Anchor,Button,Image,Stack,Text} from '@mantine/core';
import {IconDownload,IconExternalLink,IconPhoto} from '@tabler/icons-react';
import {metaInboxApi,type MetaAttachment} from '../../api/metaInbox';
import {messageError} from '../../api/messageCenter';
function Attachment({attachment,index,conversation,providerId,onError}:{attachment:MetaAttachment;index:number;conversation:string;providerId:string;onError:(message:string)=>void}){
  const [busy,setBusy]=useState(false),[preview,setPreview]=useState<{url:string;mime:string}|null>(null);
  useEffect(()=>()=>{if(preview)URL.revokeObjectURL(preview.url);},[preview]);
  const name=attachment.name||attachment.type.replace(/_/g,' ');
  const open=async()=>{
    setBusy(true);try{const blob=await metaInboxApi.attachment(conversation,providerId,index),url=URL.createObjectURL(blob);
      if(blob.type.startsWith('image/')||blob.type.startsWith('audio/')||blob.type.startsWith('video/'))setPreview({url,mime:blob.type});
      else{const a=document.createElement('a');a.href=url;a.download=attachment.name||'attachment.pdf';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
    }catch(e){onError(messageError(e));}finally{setBusy(false);}
  };
  if(attachment.url)return <Anchor href={attachment.url} target="_blank" rel="noopener noreferrer" size="sm">{name} <IconExternalLink size={14}/></Anchor>;
  return <Stack gap="xs">
    {attachment.available?<Button size="compact-sm" variant="light" loading={busy} leftSection={attachment.type==='image'?<IconPhoto size={16}/>:<IconDownload size={16}/>} onClick={()=>void open()}>{name}</Button>:<Text size="sm" c="dimmed">{name} · Preview unavailable</Text>}
    {preview?.mime.startsWith('image/')&&<Image src={preview.url} alt={name} fit="contain" maw={360} mah={360} radius="sm"/>}
    {preview?.mime.startsWith('audio/')&&<audio controls src={preview.url} style={{width:'100%'}}/>}
    {preview?.mime.startsWith('video/')&&<video controls src={preview.url} style={{maxWidth:'100%',maxHeight:360}}/>}
  </Stack>;
}
export default function MetaAttachments({attachments,conversation,providerId,onError}:{attachments:MetaAttachment[];conversation:string;providerId:string;onError:(message:string)=>void}){
  return <Stack gap="xs" mt={attachments.length?'sm':0}>{attachments.map((a,i)=><Attachment key={i} attachment={a} index={i} conversation={conversation} providerId={providerId} onError={onError}/>)}</Stack>;
}
