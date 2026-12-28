export type GalleryMediaKind='photo'|'reel'|'carousel'|'video';
export type GalleryChild={id:string;kind:'photo'|'video';url:string|null;thumbnailUrl:string|null;altText:string|null};
export type GalleryFeedSettings={
  mode:'curated'|'automatic';mediaFilter:'all'|'photos'|'reels'|'carousels';sort:'newest'|'oldest'|'manual';
  pageSize:number;itemLimit:number;showCaptions:boolean;showDates:boolean;aspectRatio:'square'|'portrait'|'original';
  imageAction:'lightbox'|'instagram';reelAction:'embed'|'instagram'|'video';columns:{mobile:number;tablet:number;desktop:number};
  productIds:number[];tags:string[];
};
export const DEFAULT_GALLERY_SETTINGS:GalleryFeedSettings={mode:'curated',mediaFilter:'all',sort:'newest',pageSize:12,itemLimit:1000,showCaptions:true,showDates:false,
  aspectRatio:'square',imageAction:'lightbox',reelAction:'embed',columns:{mobile:2,tablet:3,desktop:4},productIds:[],tags:[]};
export class SocialGalleryError extends Error{constructor(public status:number,message:string){super(message);}}
export function galleryText(value:unknown,label:string,max:number,required=false):string{
  if(typeof value!=='string'||value.includes('\0')||value.length>max||required&&!value.trim())throw new SocialGalleryError(400,`${label} must be ${required?'non-empty ':''}text of at most ${max} characters.`);
  return value.trim();
}
export function galleryId(value:unknown):string{if(typeof value!=='string'||!/^\d{1,40}$/.test(value))throw new SocialGalleryError(400,'Invalid media or account ID.');return value;}
export function gallerySlug(value:unknown):string{if(typeof value!=='string'||!/^[a-z0-9][a-z0-9-]{0,62}[a-z0-9]$/.test(value))throw new SocialGalleryError(400,'Use a unique lowercase gallery slug with 2–64 letters, numbers or hyphens.');return value;}
export function galleryIds(value:unknown):number[]{
  if(!Array.isArray(value)||value.length>100||value.some(v=>!Number.isSafeInteger(v)||v<=0))throw new SocialGalleryError(400,'Choose up to 100 valid activity IDs.');
  return [...new Set(value)];
}
export function galleryTags(value:unknown):string[]{if(!Array.isArray(value)||value.length>20)throw new SocialGalleryError(400,'Choose up to 20 tags.');return [...new Set(value.map(v=>galleryText(v,'Tag',60,true)))];}
function choice<T extends string>(value:unknown,choices:readonly T[],label:string):T{if(!choices.includes(value as T))throw new SocialGalleryError(400,`Invalid ${label}.`);return value as T;}
function count(value:unknown,min:number,max:number,label:string):number{if(!Number.isInteger(value)||Number(value)<min||Number(value)>max)throw new SocialGalleryError(400,`${label} must be between ${min} and ${max}.`);return Number(value);}
export function parseGallerySettings(value:unknown):GalleryFeedSettings{
  if(!value||typeof value!=='object'||Array.isArray(value))throw new SocialGalleryError(400,'Invalid gallery settings.');
  const s={...DEFAULT_GALLERY_SETTINGS,...value} as GalleryFeedSettings;
  const allowed=new Set(Object.keys(DEFAULT_GALLERY_SETTINGS));if(Object.keys(value).some(k=>!allowed.has(k)))throw new SocialGalleryError(400,'Unknown gallery setting.');
  for(const key of ['showCaptions','showDates'] as const)if(typeof s[key]!=='boolean')throw new SocialGalleryError(400,'Invalid display switch.');
  if(!s.columns||typeof s.columns!=='object'||Object.keys(s.columns).some(k=>!['mobile','tablet','desktop'].includes(k)))throw new SocialGalleryError(400,'Invalid gallery columns.');
  return {...s,mode:choice(s.mode,['curated','automatic'],'selection mode'),mediaFilter:choice(s.mediaFilter,['all','photos','reels','carousels'],'media filter'),
    sort:choice(s.sort,['newest','oldest','manual'],'ordering'),pageSize:count(s.pageSize,1,50,'Page size'),itemLimit:count(s.itemLimit,1,10000,'Item limit'),
    aspectRatio:choice(s.aspectRatio,['square','portrait','original'],'image shape'),imageAction:choice(s.imageAction,['lightbox','instagram'],'photo action'),
    reelAction:choice(s.reelAction,['embed','instagram','video'],'Reel action'),columns:{mobile:count(s.columns.mobile,1,3,'Mobile columns'),tablet:count(s.columns.tablet,1,6,'Tablet columns'),desktop:count(s.columns.desktop,1,8,'Desktop columns')},
    productIds:galleryIds(s.productIds),tags:galleryTags(s.tags)};
}
export function instagramPermalink(value:unknown):string|null{
  try{const u=new URL(String(value));if(u.protocol!=='https:'||!['instagram.com','www.instagram.com'].includes(u.hostname)||u.username||u.password||u.port||!/^\/(p|reel|tv)\/[A-Za-z0-9_-]+\/?$/.test(u.pathname))return null;u.search='';u.hash='';return u.toString();}catch{return null;}
}
export function galleryMediaUrl(value:unknown):string|null{
  if(typeof value!=='string'||value.length>12000)return null;
  try{const u=new URL(value);const host=u.hostname.toLowerCase();if(u.protocol!=='https:'||u.username||u.password||u.port||!['cdninstagram.com','fbcdn.net'].some(h=>host===h||host.endsWith('.'+h)))return null;
    if([...u.searchParams.keys()].some(k=>/^(access_token|appsecret_proof|client_secret|authorization)$/i.test(k)))return null;u.hash='';return u.toString();}catch{return null;}
}
export function isGalleryMediaEligible(media:{kind:string;children:GalleryChild[]},filter:GalleryFeedSettings['mediaFilter']):boolean{
  return filter==='all'||filter==='reels'&&media.kind==='reel'||filter==='carousels'&&media.kind==='carousel'||filter==='photos'&&(media.kind==='photo'||media.kind==='carousel'&&media.children.some(c=>c.kind==='photo'));
}
export function galleryBoolean(value:unknown,label:string):boolean{if(typeof value!=='boolean')throw new SocialGalleryError(400,`${label} must be enabled or disabled.`);return value;}
