export function facebookReelPostId(pageId:string,value:unknown):string|null{
  if(typeof value!=='string'||!/^\d{1,40}$/.test(pageId))return null;
  if(/^\d{1,40}$/.test(value))return `${pageId}_${value}`;
  return value.startsWith(pageId+'_')&&/^\d{1,40}_\d{1,40}$/.test(value)?value:null;
}
export function facebookReelStatus(value:unknown){
  const s=value&&typeof value==='object'?value as Record<string,any>:{};
  const complete=(v:unknown)=>v==='complete'||v==='completed';
  return {
    uploadReady:s.video_status==='upload_complete'||s.video_status==='ready'||complete(s.uploading_phase?.status),
    published:s.video_status==='ready'&&complete(s.publishing_phase?.status)&&s.publishing_phase?.publish_status==='published',
    failed:['error','expired','upload_failed'].includes(s.video_status)||[s.uploading_phase?.status,s.processing_phase?.status,s.publishing_phase?.status,s.publishing_phase?.publish_status].some(v=>v==='error'||v==='failed'),
  };
}
export function facebookReelPostFromList(pageId:string,videoId:string,rows:unknown):string|null{
  if(!Array.isArray(rows))return null;
  for(const row of rows){
    const id=facebookReelPostId(pageId,row?.id);
    if(!id||typeof row?.permalink_url!=='string')continue;
    try{const u=new URL(row.permalink_url);if(u.protocol==='https:'&&['facebook.com','www.facebook.com'].includes(u.hostname)&&!u.username&&!u.password&&(u.pathname===`/reel/${videoId}`||u.pathname===`/reel/${videoId}/`||u.pathname==='/watch/'&&u.searchParams.get('v')===videoId))return id;}catch{/* Ignore unrelated or malformed links. */}
  }
  return null;
}
