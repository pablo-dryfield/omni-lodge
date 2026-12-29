import {createHash} from 'node:crypto';
import HttpError from '../errors/HttpError.js';
import {missingSocialMediaProductionAssets} from './socialMediaProductionMedia.js';
import type {SocialMediaContentAssetKind} from '../models/SocialMediaContentAsset.js';
export type PublisherPlatform='instagram'|'facebook'|'threads';
export type PublisherAsset={id:number;kind:string;originalName:string;mimeType:string;sizeBytes:number;driveFileId:string;updatedAt:Date|string};
export type PublisherBrief={id:number;title:string;status:string;platformCaption:string;hashtags:string[];readyAt:Date|string|null;updatedAt:Date|string;assets:PublisherAsset[]};
export type PublisherSelection={platform:PublisherPlatform;assetIds:number[];caption:string;altTexts:Record<string,string>;shareToFeed:boolean;publishAt:string;immediate:boolean};
export const publisherHash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value,(_key,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v)).digest('hex');
export function publisherContentHash(content:PublisherBrief){
  return publisherHash({id:content.id,title:content.title,status:content.status,caption:content.platformCaption,hashtags:content.hashtags,readyAt:content.readyAt,
    assets:content.assets.map(a=>({id:a.id,kind:a.kind,name:a.originalName,mime:a.mimeType,bytes:Number(a.sizeBytes),file:a.driveFileId,updatedAt:a.updatedAt})).sort((a,b)=>a.id-b.id)});
}
export function parsePublisherSelection(raw:Record<string,unknown>,content:PublisherBrief,maxDays:number,now=Date.now(),captionLimit=2200):PublisherSelection{
  if(!raw||typeof raw!=='object'||Array.isArray(raw))throw new HttpError(400,'Choose the publication files, caption and time.');
  if(content.status!=='ready')throw new HttpError(409,'Only ready content can be approved for API publishing.');
  const missing=missingSocialMediaProductionAssets(content.assets.map(a=>a.kind as SocialMediaContentAssetKind));
  if(missing.length)throw new HttpError(409,`Upload ${missing.join(', ')} before approving publication.`);
  if(Object.keys(raw).some(k=>!['platform','assetIds','caption','altTexts','shareToFeed','publishAt'].includes(k)))throw new HttpError(400,'Unknown publication field.');
  const platform=raw.platform;
  if(!['instagram','facebook','threads'].includes(String(platform)))throw new HttpError(400,'Choose Instagram, Facebook or Threads.');
  if(!Array.isArray(raw.assetIds)||raw.assetIds.length<1||raw.assetIds.length>20||raw.assetIds.some(id=>!Number.isSafeInteger(id)||Number(id)<1)||new Set(raw.assetIds).size!==raw.assetIds.length)
    throw new HttpError(400,'Choose between one and twenty different final files in publication order.');
  const assetIds=raw.assetIds as number[];
  for(const id of assetIds){const a=content.assets.find(a=>a.id===id);if(!a||!['final_image','final_video'].includes(a.kind))throw new HttpError(400,'Only final images and final videos belonging to this idea can be published.');}
  if(platform==='facebook'&&assetIds.some(id=>content.assets.find(a=>a.id===id)?.kind==='final_video')&&assetIds.length!==1)throw new HttpError(400,'Facebook supports a single Reel or a set of photos. Choose a separate publication for videos.');
  const maxCaption=Math.min(captionLimit,platform==='threads'?500:platform==='facebook'?63206:2200);
  if(typeof raw.caption!=='string'||(platform==='threads'?Buffer.byteLength(raw.caption,'utf8'):Array.from(raw.caption).length)>maxCaption||raw.caption.includes('\0'))throw new HttpError(400,`Use a caption no longer than ${maxCaption.toLocaleString('en')} characters.`);
  if(platform==='instagram'&&(raw.caption.match(/#[\p{L}\p{N}_]+/gu)??[]).length>30)throw new HttpError(400,'Use no more than thirty hashtags.');
  const altTexts:Record<string,string>={};
  if(raw.altTexts!==undefined){
    if(!raw.altTexts||typeof raw.altTexts!=='object'||Array.isArray(raw.altTexts))throw new HttpError(400,'Invalid image descriptions.');
    for(const [id,value] of Object.entries(raw.altTexts)){
      if(!assetIds.some(a=>String(a)===id)||content.assets.find(a=>String(a.id)===id)?.kind!=='final_image'||typeof value!=='string'||value.length>1000||value.includes('\0'))throw new HttpError(400,'Add a description only to selected images, with no more than 1,000 characters.');
      altTexts[id]=value.trim();
    }
  }
  if(raw.shareToFeed!==undefined&&typeof raw.shareToFeed!=='boolean')throw new HttpError(400,'Choose whether a Reel appears in the feed.');
  const immediate=raw.publishAt==='now',at=immediate?new Date(now):typeof raw.publishAt==='string'?new Date(raw.publishAt):new Date(NaN);
  if(!Number.isFinite(at.getTime())||!immediate&&at.toISOString()!==raw.publishAt||at.getTime()<now-60000||at.getTime()>now+maxDays*86400000)throw new HttpError(400,`Choose a publication time within the next ${maxDays} days.`);
  return {platform:platform as PublisherPlatform,assetIds,caption:raw.caption.trim(),altTexts,shareToFeed:raw.shareToFeed!==false,publishAt:at.toISOString(),immediate};
}
export function publisherFormat(assets:Pick<PublisherAsset,'kind'>[]){return assets.length>1?'carousel':assets[0]?.kind==='final_video'?'reel':'image';}
export function publisherOrigin(origin:string){
  try{const u=new URL(origin);if(u.protocol!=='https:'||u.username||u.password||u.pathname!=='/'||u.search||u.hash)throw new Error();return u.origin;}
  catch{throw new HttpError(409,'Configure this OmniLodge deployment HTTPS origin in Control Panel before approving publications.');}
}
