import {createHmac} from 'node:crypto';
import type {SocialGalleryConfig} from '../config/socialGalleryConfig.js';
import {galleryId,galleryMediaUrl,instagramPermalink,type GalleryChild,type GalleryMediaKind} from './socialGalleryPolicy.js';

type Json=Record<string,unknown>;
export type InstagramMediaRecord={
  id:string;accountId:string;kind:GalleryMediaKind;caption:string;permalink:string;publishedAt:Date;
  mediaUrl:string|null;thumbnailUrl:string|null;metaAltText:string|null;children:GalleryChild[];
};
export class GalleryProviderError extends Error{
  constructor(public code:'authentication'|'permission'|'rate_limit'|'temporary'|'invalid_response',public retryAfterMs=60000){super(`Instagram ${code.replace(/_/g,' ')} error.`);}
}
const object=(v:unknown):Json=>v&&typeof v==='object'&&!Array.isArray(v)?v as Json:{};
const number=(v:unknown)=>typeof v==='number'&&Number.isFinite(v)?v:0;
const text=(v:unknown,max=12000)=>typeof v==='string'?v.slice(0,max):'';
const providerMediaId=(value:unknown):string=>{try{return galleryId(value);}catch{throw new GalleryProviderError('invalid_response');}};
const MEDIA_FIELDS='id,media_type,media_product_type,caption,permalink,timestamp,media_url,thumbnail_url,alt_text,children.limit(100){id,media_type,media_url,thumbnail_url,alt_text}';
export class SocialGalleryMetaClient{
  constructor(private config:SocialGalleryConfig,private fetchImpl:typeof fetch=fetch,private deadline=Date.now()+45000){}
  private async request(path:string,query:Record<string,string>,token=this.config.token):Promise<Json>{
    const url=new URL(`https://graph.facebook.com/${this.config.version}/${path}`);
    for(const [key,value] of Object.entries(query))url.searchParams.set(key,value);
    url.searchParams.set('appsecret_proof',createHmac('sha256',this.config.appSecret).update(token).digest('hex'));
    let response:Response;let payload:Json;
    try{
      const timeout=Math.min(this.config.timeoutMs,this.deadline-Date.now());if(timeout<=0)throw new Error('Work budget exceeded');
      response=await this.fetchImpl(url,{method:'GET',headers:{Authorization:`Bearer ${token}`},redirect:'error',signal:AbortSignal.timeout(timeout)});
      const reader=response.body?.getReader();let size=0;const chunks:Uint8Array[]=[];
      if(!reader)throw new Error('Empty response');
      for(;;){const part=await reader.read();if(part.done)break;size+=part.value.byteLength;if(size>8*1024*1024){await reader.cancel();throw new Error('Response too large');}chunks.push(part.value);}
      payload=object(JSON.parse(Buffer.concat(chunks).toString('utf8')));
    }catch{throw new GalleryProviderError('temporary');}
    if(!response.ok||payload.error){
      const error=object(payload.error),code=number(error.code);
      if([102,190].includes(code)||response.status===401)throw new GalleryProviderError('authentication');
      if([10,200].includes(code)||response.status===403)throw new GalleryProviderError('permission');
      if([4,17,32,613,80001,80002,80004].includes(code)||response.status===429){
        const delay=Number(response.headers.get('retry-after'));
        throw new GalleryProviderError('rate_limit',Number.isFinite(delay)&&delay>0?Math.min(delay*1000,3600000):300000);
      }
      throw new GalleryProviderError(response.status>=500?'temporary':'invalid_response');
    }
    return payload;
  }
  async profile(){
    const p=await this.request(galleryId(this.config.accountId),{fields:'id,username,media_count,followers_count,follows_count'});
    if(p.id!==this.config.accountId||!text(p.username)||!/^[A-Za-z0-9._]{1,60}$/.test(text(p.username)))throw new GalleryProviderError('invalid_response');
    if(typeof p.media_count!=='number'||!Number.isSafeInteger(p.media_count)||p.media_count<0)throw new GalleryProviderError('invalid_response');
    return {id:this.config.accountId,username:text(p.username,60),mediaCount:number(p.media_count),followersCount:number(p.followers_count),followsCount:number(p.follows_count)};
  }
  async tokenHealth(){
    const payload=await this.request('debug_token',{input_token:this.config.token},`${this.config.appId}|${this.config.appSecret}`);
    const p=object(payload.data);const scopes=Array.isArray(p.scopes)?p.scopes.filter((v):v is string=>typeof v==='string'):[];
    if(p.is_valid!==true||String(p.app_id)!==this.config.appId||!scopes.includes('instagram_basic')||!scopes.includes('pages_read_engagement'))throw new GalleryProviderError('permission');
    return {isValid:true,expiresAt:number(p.expires_at),dataAccessExpiresAt:number(p.data_access_expires_at),scopes};
  }
  async mediaPage(after?:string|null){
    if(after&&after.length>4000)throw new GalleryProviderError('invalid_response');
    const data=await this.request(galleryId(this.config.accountId)+'/media',{fields:MEDIA_FIELDS,limit:String(this.config.pageSize),...(after?{after}:{})});
    if(!Array.isArray(data.data))throw new GalleryProviderError('invalid_response');
    const media:InstagramMediaRecord[]=[];
    for(const raw of data.data){
      const p=object(raw);let children=object(p.children).data;
      if(children!==undefined&&!Array.isArray(children))throw new GalleryProviderError('invalid_response');
      const list=Array.isArray(children)?[...children]:[];
      let childPaging=object(object(p.children).paging);let pages=0;
      while(childPaging.next){
        const cursor=text(object(childPaging.cursors).after,4001);
        if(!cursor||cursor.length>4000||++pages>3)throw new GalleryProviderError('invalid_response');
        const next=await this.request(providerMediaId(p.id)+'/children',{fields:'id,media_type,media_url,thumbnail_url,alt_text',limit:'100',after:cursor});
        if(!Array.isArray(next.data)||list.length+next.data.length>100)throw new GalleryProviderError('invalid_response');
        list.push(...next.data);childPaging=object(next.paging);
      }
      children=list.map(value=>{const c=object(value);return {id:providerMediaId(c.id),kind:c.media_type==='IMAGE'?'photo':'video',url:galleryMediaUrl(c.media_url),thumbnailUrl:galleryMediaUrl(c.thumbnail_url),altText:text(c.alt_text,2000)||null} satisfies GalleryChild;});
      const permalink=instagramPermalink(p.permalink),publishedAt=new Date(text(p.timestamp));
      if(!permalink||!Number.isFinite(publishedAt.getTime())||!['IMAGE','VIDEO','CAROUSEL_ALBUM'].includes(text(p.media_type)))throw new GalleryProviderError('invalid_response');
      const kind:GalleryMediaKind=p.media_type==='CAROUSEL_ALBUM'?'carousel':p.media_type==='IMAGE'?'photo':p.media_product_type==='REELS'?'reel':'video';
      media.push({id:providerMediaId(p.id),accountId:this.config.accountId,kind,caption:text(p.caption,10000),permalink,publishedAt,
        mediaUrl:galleryMediaUrl(p.media_url),thumbnailUrl:galleryMediaUrl(p.thumbnail_url),metaAltText:text(p.alt_text,2000)||null,children:children as GalleryChild[]});
    }
    const paging=object(data.paging),afterValue=text(object(paging.cursors).after,4001);
    if(paging.next&&(!afterValue||afterValue.length>4000))throw new GalleryProviderError('invalid_response');
    return {media,after:paging.next?afterValue:null};
  }
  async embed(permalink:string):Promise<string>{
    const safe=instagramPermalink(permalink);if(!safe)throw new GalleryProviderError('invalid_response');
    const p=await this.request('instagram_oembed',{url:safe,omitscript:'true',maxwidth:'658',fields:'html'},`${this.config.appId}|${this.config.appSecret}`);
    if(typeof p.html!=='string'||p.html.length>100000||!p.html.includes('instagram-media'))throw new GalleryProviderError('invalid_response');
    return p.html;
  }
}
