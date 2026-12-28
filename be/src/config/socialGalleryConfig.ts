import type { ConfigDefinition } from './appConfigRegistry.js';
import {readMetaApiConfig} from './metaApiConfig.js';

const category = 'Social Gallery';
const operational: Array<Omit<ConfigDefinition,'category'>> = [
  { key:'SOCIAL_GALLERY_ENABLED', label:'Enable Instagram gallery synchronization', valueType:'boolean', defaultValue:false,
    description:'Enables this independent, read-only Instagram connection and published gallery feeds. Does not change WhatsApp or publish anything on Instagram.' },
  { key:'SOCIAL_GALLERY_SYNC_INTERVAL_MINUTES',label:'Gallery synchronization interval (minutes)',valueType:'number',defaultValue:60,
    validation:{integer:true,min:5,max:1440},description:'Interval between complete media scans. Long scans resume across bounded worker ticks; manual synchronization can start sooner.' },
  { key:'SOCIAL_GALLERY_SYNC_PAGE_SIZE',label:'Instagram posts per API page',valueType:'number',defaultValue:50,
    validation:{integer:true,min:5,max:100},description:'Maximum parent posts requested per provider page; carousel children are synchronized separately when pagination is needed.' },
  { key:'SOCIAL_GALLERY_SYNC_PAGES_PER_TICK',label:'Gallery API pages per worker tick',valueType:'number',defaultValue:4,
    validation:{integer:true,min:1,max:10},description:'Bounds provider work per minute. A durable cursor resumes unfinished scans without removing unseen media until a complete scan succeeds.' },
  { key:'SOCIAL_GALLERY_REQUEST_TIMEOUT_MS',label:'Gallery provider timeout (milliseconds)',valueType:'number',defaultValue:15000,
    validation:{integer:true,min:1000,max:30000},description:'Per-request timeout for Instagram and official embed reads. No provider request runs on the public feed path.' },
  { key:'SOCIAL_GALLERY_MAX_STALE_HOURS',label:'Maximum stale gallery age (hours)',valueType:'number',defaultValue:24,
    validation:{integer:true,min:1,max:168},description:'After a temporary provider failure, last successful data remains available up to this age. Revoked or invalid credentials stop public delivery immediately.' },
  { key:'SOCIAL_GALLERY_PUBLIC_CACHE_SECONDS',label:'Public gallery cache lifetime (seconds)',valueType:'number',defaultValue:60,
    validation:{integer:true,min:0,max:300},description:'Maximum HTTP cache lifetime for public feed responses. Integrators must honor this limit so moderation and removals take effect promptly.' },
  { key:'SOCIAL_GALLERY_EMBEDS_ENABLED',label:'Enable official Instagram embed responses',valueType:'boolean',defaultValue:false,
    description:'Enables the separate, click-triggered official public embed endpoint. Standard tokenless oEmbed needs no App Review. Feed thumbnails and Instagram links work without this option.' },
  { key:'SOCIAL_GALLERY_EMBED_CACHE_MINUTES',label:'Official embed cache lifetime (minutes)',valueType:'number',defaultValue:60,
    validation:{integer:true,min:5,max:1440},description:'Cache lifetime of sanitized official embed HTML, used only to render the post. oEmbed metadata is not used for analytics.' },
  { key:'SOCIAL_GALLERY_PUBLIC_ORIGINS',label:'Gallery browser origins',valueType:'json',defaultValue:'[]',
    validation:{maxLength:4000},description:'Optional exact HTTPS website origins allowed to call only the public gallery endpoints from browsers, such as ["https://krawlthroughkrakow.com"]. No credentialed cross-origin requests are allowed. Server-to-server reads do not need CORS.' },
];
export const socialGalleryConfigDefinitions: ConfigDefinition[] = operational.map(d=>({...d,category,impact:d.isSecret?'high':'medium'}));
export const SOCIAL_GALLERY_CONFIG_KEYS = operational.map(d=>d.key);
export type SocialGalleryConfig = {
  enabled:boolean;accountId:string;token:string;appId:string;appSecret:string;version:string;
  intervalMinutes:number;pageSize:number;pagesPerTick:number;timeoutMs:number;maxStaleHours:number;
  publicCacheSeconds:number;embedsEnabled:boolean;embedCacheMinutes:number;publicOrigins:string[];
};
export async function readSocialGalleryConfig():Promise<SocialGalleryConfig>{
  const {getConfigValue,refreshConfigCacheKeys}=await import('../services/configService.js');
  await refreshConfigCacheKeys(SOCIAL_GALLERY_CONFIG_KEYS);
  const meta=await readMetaApiConfig();
  const value=(key:string)=>getConfigValue(`SOCIAL_GALLERY_${key}`);
  const number=(key:string,fallback:number,min:number,max:number)=>{const v=Number(value(key));return Number.isInteger(v)&&v>=min&&v<=max?v:fallback;};
  let origins:unknown=[];try{const raw=value('PUBLIC_ORIGINS');origins=typeof raw==='string'?JSON.parse(raw):raw;}catch{/* Fail closed. */}
  const publicOrigins=Array.isArray(origins)?origins.filter((v):v is string=>typeof v==='string').filter(v=>{
    try{const u=new URL(v);return u.protocol==='https:'&&!u.username&&!u.password&&u.origin===v;}catch{return false;}
  }):[];
  return {enabled:value('ENABLED')===true,accountId:meta.instagramId,token:meta.tokens.page||meta.tokens.user,appId:meta.appId,appSecret:meta.appSecret,version:meta.version,
    intervalMinutes:number('SYNC_INTERVAL_MINUTES',60,5,1440),pageSize:number('SYNC_PAGE_SIZE',50,5,100),pagesPerTick:number('SYNC_PAGES_PER_TICK',4,1,10),
    timeoutMs:number('REQUEST_TIMEOUT_MS',15000,1000,30000),maxStaleHours:number('MAX_STALE_HOURS',24,1,168),publicCacheSeconds:number('PUBLIC_CACHE_SECONDS',60,0,300),
    embedsEnabled:value('EMBEDS_ENABLED')===true,embedCacheMinutes:number('EMBED_CACHE_MINUTES',60,5,1440),publicOrigins};
}
