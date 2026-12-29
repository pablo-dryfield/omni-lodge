import type {PublisherSnapshot,Publication} from './socialPublisherService.js';
import type {PublisherPlatform} from './socialPublisherPolicy.js';
import type {PublisherTarget} from './socialPublisherTarget.js';
export type PublisherStep={path:string;presetId:string;body:Record<string,unknown>;knownId?:string};
export const validPublicationId=(platform:PublisherPlatform,value:unknown)=>typeof value==='string'&&(platform==='facebook'?/^\d{1,40}(?:_\d{1,40})?$/:/^\d{1,40}$/).test(value)?value:null;
export function publicationPermalink(platform:PublisherPlatform,value:unknown){
  if(typeof value!=='string'||value.length>2000)return null;
  try{
    const u=new URL(value),hosts=platform==='facebook'?['www.facebook.com','facebook.com']:platform==='threads'?['www.threads.com','threads.com','www.threads.net','threads.net']:['www.instagram.com','instagram.com'];
    if(u.protocol!=='https:'||u.username||u.password||!hosts.includes(u.hostname))return null;
    if(platform==='instagram'&&!/^\/(?:p|reel|tv)\/[A-Za-z0-9_-]+\/?$/.test(u.pathname))return null;
    if(platform==='threads'&&!/^\/@[A-Za-z0-9_.]+\/post\/[A-Za-z0-9_-]+\/?$/.test(u.pathname))return null;
    u.hash='';if(platform!=='facebook')u.search='';return u.toString();
  }catch{return null;}
}
export function publicationAssetStep(job:Publication,s:PublisherSnapshot,target:PublisherTarget,index:number):PublisherStep{
  const file=s.files[index],image=file.kind==='final_image',carousel=s.format==='carousel',url=`${s.origin}/api/social-media/publishing/media/${job.id}/${index}/${s.mediaKey}`,alt=s.selection.altTexts[String(file.assetId)];
  if(job.platform==='facebook')return {path:`${target.assetId}/photos`,presetId:'publish-photo',body:{url,published:false,...(alt?{alt_text_custom:alt}:{})}};
  const threads=job.platform==='threads';
  return {path:`${target.assetId}/${threads?'threads':'media'}`,presetId:carousel?(threads?(image?'prepare-image':'prepare-video'):'prepare-carousel-item'):image?'prepare-image':threads?'prepare-video':'prepare-reel',
    body:{...(image?{image_url:url}:{video_url:url}),...(threads?{media_type:image?'IMAGE':'VIDEO'}:image?{}:{media_type:carousel?'VIDEO':'REELS'}),
      ...(carousel?{is_carousel_item:true}:threads?{text:s.selection.caption}:{caption:s.selection.caption,...(image?{}:{share_to_feed:s.selection.shareToFeed})}),
      ...(image&&alt?{alt_text:alt}:{})}};
}
export function publicationPublishStep(job:Publication,s:PublisherSnapshot,target:PublisherTarget,rootId:string):PublisherStep{
  if(job.platform==='facebook')return {path:`${target.assetId}/video_reels`,presetId:'finish-reel',body:{upload_phase:'finish',video_id:rootId,video_state:'PUBLISHED',description:s.selection.caption},knownId:rootId};
  return {path:`${target.assetId}/${job.platform==='threads'?'threads_publish':'media_publish'}`,presetId:'publish',body:{creation_id:rootId}};
}
