import type {MetaReviewConfig} from '../config/metaReviewConfig.js';
import type {MetaApiRequest} from './metaApiPolicy.js';
import {MetaApiError,parseMetaRequest} from './metaApiPolicy.js';
export const META_REVIEW_TEXT='OmniLodge App Review — temporary technical check';
export const isReviewMessagingAction=(id:string)=>id.startsWith('messenger-')||['instagram-conversations','instagram-messages','instagram-message-reply'].includes(id);
export type ReviewResource={id:string;kind:string;created:boolean};
export type ReviewAction={id:string;name:string;feature:string;method:'GET'|'POST'|'DELETE';resourceKind?:string;createdOnly?:boolean;text?:boolean};
const action=(id:string,name:string,feature:string,method:ReviewAction['method']='GET',resourceKind?:string,createdOnly=false,text=false):ReviewAction=>({id,name,feature,method,resourceKind,createdOnly,text});
export const META_REVIEW_ACTIONS:ReviewAction[]=[
  action('page-profile','Page Profile','pages'),action('page-posts','Public Page Posts','pages'),action('page-albums','Page Albums','pages'),
  action('page-create','Publish Technical Test Post','pages','POST',undefined,false,true),
  action('page-comments','Test Post Comments','pages','GET','page-post',true),
  action('page-reply','Reply To Test Comment','pages','POST','page-comment',false,true),
  action('page-hide','Hide Test Comment','pages','POST','page-comment'),action('page-restore','Restore Test Comment','pages','POST','page-comment'),
  action('page-delete','Delete Own Test Post','pages','DELETE','page-post',true),action('page-insights','Page Engagement Insights','pages'),action('page-subscriptions','Page Webhook Subscription','pages'),
  action('instagram-profile','Instagram Profile','instagram'),action('instagram-media','Public Instagram Media','instagram'),
  action('instagram-prepare','Prepare Technical Test Image','instagram','POST',undefined,false,true),
  action('instagram-publish','Publish Own Prepared Image','instagram','POST','instagram-container',true),
  action('instagram-delete','Delete Own Test Image','instagram','DELETE','instagram-media',true),
  action('instagram-comments','Test Image Comments','instagram','GET','instagram-media',true),
  action('instagram-reply','Reply To Test Image Comment','instagram','POST','instagram-comment',false,true),
  action('instagram-hide','Hide Test Image Comment','instagram','POST','instagram-comment'),
  action('instagram-account-insights','Instagram Account Insights','instagram'),
  action('instagram-insights','Test Image Insights','instagram','GET','instagram-media',true),
  action('threads-profile','Threads Profile','threads'),action('threads-posts','Public Threads Posts','threads'),
  action('threads-prepare','Prepare Technical Test Thread','threads','POST',undefined,false,true),
  action('threads-prepare-reply','Prepare Reply To Own Test Thread','threads','POST','thread',true,true),
  action('threads-publish','Publish Own Prepared Thread','threads','POST','threads-container',true),
  action('threads-delete','Delete Own Test Thread','threads','DELETE','thread',true),
  action('threads-replies','Test Thread Replies','threads','GET','thread',true),
  action('threads-hide','Hide Test Thread Reply','threads','POST','thread-reply'),action('threads-restore','Restore Test Thread Reply','threads','POST','thread-reply'),
  action('threads-insights','Test Thread Insights','threads','GET','thread',true),action('threads-mentions','Business Mentions','threads'),
  action('threads-search','Public Threads Keyword Search','threads'),action('threads-lookup','Public Business Profile Lookup','threads'),
  action('messenger-conversations','Designated Messenger Test Conversation','messenger'),
  action('messenger-messages','Designated Messenger Test Messages','messenger','GET','messenger-conversation'),
  action('messenger-reply','Reply To Designated Messenger Tester','messenger','POST',undefined,false,true),
  action('messenger-image','Send Technical Image To Messenger Tester','messenger','POST'),
  action('instagram-conversations','Designated Instagram Test Conversation','instagram'),
  action('instagram-messages','Designated Instagram Test Messages','instagram','GET','instagram-conversation'),
  action('instagram-message-reply','Reply To Designated Instagram Tester','instagram','POST',undefined,false,true),
  action('ad-report','Aggregate Advertising Report','reporting'),action('ad-create','Create Paused Technical Campaign','ads','POST'),
  action('ad-delete','Delete Own Paused Test Campaign','ads','DELETE','ad-campaign',true),
  action('catalog-products','Public Catalog Products','catalog'),action('catalog-create','Create Private Technical Product Set','catalog','POST'),
  action('catalog-delete','Delete Own Technical Product Set','catalog','DELETE','catalog-set',true),
];
export function assertReviewOpen(c:MetaReviewConfig,now=Date.now()):void{
  if(!c.enabled||!c.publicOrigin||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(c.expiresAt)||!Number.isFinite(Date.parse(c.expiresAt))||new Date(c.expiresAt).toISOString().replace('.000Z','Z')!==c.expiresAt||Date.parse(c.expiresAt)<=now)
    throw new MetaApiError(403,'The restricted reviewer workspace is disabled or expired.');
}
export function reviewActionAvailable(a:ReviewAction,c:MetaReviewConfig):boolean{
  if(a.id.startsWith('messenger-'))return Boolean(c.meta.pageId&&c.facebookTester&&c.facebookBoundAt&&c.meta.tokens.page);
  if(a.id.startsWith('instagram-'))return Boolean(c.meta.instagramId&&c.meta.tokens.page&&(!isReviewMessagingAction(a.id)||c.instagramTester&&c.instagramBoundAt));
  if(a.id.startsWith('page-'))return Boolean(c.meta.pageId&&c.meta.tokens.page);
  if(a.id.startsWith('threads-'))return Boolean(c.meta.tokens.threads);
  if(a.id.startsWith('ad-'))return Boolean(c.adAccount&&c.meta.allowedAssets.includes(c.adAccount)&&c.meta.tokens.user);
  if(a.id.startsWith('catalog-'))return Boolean(c.catalog&&c.meta.allowedAssets.includes(c.catalog)&&c.meta.tokens.user);
  return false;
}
export function parseReviewInput(input:unknown):{actionId:string;resourceId:string;text:string}{
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!['actionId','resourceId','text'].includes(k)))throw new MetaApiError(400,'Choose a reviewer workflow.');
  const b=input as Record<string,unknown>;
  if(typeof b.actionId!=='string'||!META_REVIEW_ACTIONS.some(a=>a.id===b.actionId)||b.resourceId!==undefined&&(typeof b.resourceId!=='string'||! /^[A-Za-z0-9_-]{1,120}$/.test(b.resourceId)))throw new MetaApiError(400,'Choose an available workflow and returned resource.');
  const text=b.text===undefined?META_REVIEW_TEXT:b.text;
  if(typeof text!=='string'||text.length>500||!text.startsWith(META_REVIEW_TEXT))throw new MetaApiError(400,'Technical review content must retain its visible test prefix.');
  return {actionId:b.actionId,resourceId:typeof b.resourceId==='string'?b.resourceId:'',text};
}
export function buildReviewRequest(input:unknown,c:MetaReviewConfig,resources:ReviewResource[]):MetaApiRequest{
  assertReviewOpen(c);const v=parseReviewInput(input),a=META_REVIEW_ACTIONS.find(a=>a.id===v.actionId)!;
  if(!reviewActionAvailable(a,c))throw new MetaApiError(409,'This reviewer workflow is not configured.');
  if(a.resourceKind&&!resources.some(r=>r.id===v.resourceId&&r.kind===a.resourceKind&&(!a.createdOnly||r.created)))throw new MetaApiError(403,'Choose a resource returned by this reviewer workspace. Existing production resources cannot be changed.');
  const p=c.meta.pageId,ig=c.meta.instagramId,id=v.resourceId,image=`${c.publicOrigin}/api/public/meta-review/test.jpg`;
  const r={feature:a.feature,credential:a.id.startsWith('threads-')?'threads':a.id.startsWith('ad-')||a.id.startsWith('catalog-')?'user':'page',method:a.method,
    assetId:a.id.startsWith('threads-')?'me':a.id.startsWith('instagram-')?ig:a.id.startsWith('ad-')?c.adAccount:a.id.startsWith('catalog-')?c.catalog:p,
    path:'',query:{} as Record<string,string>,body:{} as Record<string,unknown>,reason:`Meta App Review: ${a.id}`,presetId:null};
  const get=(path:string,fields:string,query:Record<string,string>={})=>{r.path=path;r.query={fields,...(path.includes('/')||path==='keyword_search'?{limit:'25'}:{}),...query};};
  const write=(path:string,body:Record<string,unknown>)=>{r.path=path;r.body=body;};
  switch(a.id){
    case 'page-profile':get(p,'id,name,link');break;
    case 'page-posts':get(`${p}/published_posts`,'id,message,created_time,permalink_url');break;
    case 'page-albums':get(`${p}/albums`,'id,name,count,link');break;
    case 'page-create':write(`${p}/feed`,{message:v.text,published:true});break;
    case 'page-comments':get(`${id}/comments`,'id,message,created_time,from,is_hidden');break;
    case 'page-reply':write(`${id}/comments`,{message:v.text});break;
    case 'page-hide':case 'page-restore':write(id,{is_hidden:a.id==='page-hide'});break;
    case 'page-delete':r.path=id;break;
    case 'page-insights':get(`${p}/insights`,'name,period,values',{metric:'page_post_engagements',period:'day'});break;
    case 'page-subscriptions':get(`${p}/subscribed_apps`,'id,name,subscribed_fields');break;
    case 'instagram-profile':get(ig,'id,username,media_count,followers_count,follows_count');break;
    case 'instagram-media':get(`${ig}/media`,'id,caption,media_type,permalink,timestamp');break;
    case 'instagram-prepare':write(`${ig}/media`,{image_url:image,caption:v.text});break;
    case 'instagram-publish':write(`${ig}/media_publish`,{creation_id:id});break;
    case 'instagram-delete':r.path=id;break;
    case 'instagram-comments':get(`${id}/comments`,'id,text,timestamp,username');break;
    case 'instagram-reply':write(`${id}/replies`,{message:v.text});break;
    case 'instagram-hide':write(id,{hide:true});break;
    case 'instagram-account-insights':get(`${ig}/insights`,'name,period,values',{metric:'reach',period:'day'});break;
    case 'instagram-insights':get(`${id}/insights`,'name,period,values',{metric:'views,reach,total_interactions'});break;
    case 'threads-profile':get('me','id,username,threads_profile_picture_url,threads_biography');break;
    case 'threads-posts':get('me/threads','id,text,media_type,permalink,timestamp');break;
    case 'threads-prepare':write('me/threads',{media_type:'TEXT',text:v.text});break;
    case 'threads-prepare-reply':write('me/threads',{media_type:'TEXT',text:v.text,reply_to_id:id});break;
    case 'threads-publish':write('me/threads_publish',{creation_id:id});break;
    case 'threads-delete':r.path=id;break;
    case 'threads-replies':get(`${id}/replies`,'id,text,timestamp,username');break;
    case 'threads-hide':case 'threads-restore':write(`${id}/manage_reply`,{hide:a.id==='threads-hide'});break;
    case 'threads-insights':get(`${id}/insights`,'name,period,values',{metric:'views,likes,replies,reposts,quotes'});break;
    case 'threads-mentions':get('me/mentions','id,text,timestamp,permalink,username');break;
    case 'threads-search':get('keyword_search','id,text,media_type,permalink,timestamp,username',{q:'Krawl Through Krakow',search_type:'RECENT',search_mode:'KEYWORD'});break;
    case 'threads-lookup':get('profile_lookup','username,name,profile_picture_url,biography,follower_count',{username:'krawlthroughkrakow'});break;
    case 'messenger-conversations':get(`${p}/conversations`,'id,updated_time,participants',{user_id:c.facebookTester});break;
    case 'instagram-conversations':get(`${ig}/conversations`,'id,updated_time,participants',{platform:'instagram',user_id:c.instagramTester});break;
    case 'messenger-messages':case 'instagram-messages':get(`${id}/messages`,'id,created_time,from,to,message,attachments');break;
    case 'messenger-reply':write(`${p}/messages`,{messaging_type:'RESPONSE',recipient:{id:c.facebookTester},message:{text:v.text}});break;
    case 'messenger-image':write(`${p}/messages`,{messaging_type:'RESPONSE',recipient:{id:c.facebookTester},message:{attachment:{type:'image',payload:{url:image,is_reusable:false}}}});break;
    case 'instagram-message-reply':write(`${ig}/messages`,{recipient:{id:c.instagramTester},message:{text:v.text}});break;
    case 'ad-report':get(`${c.adAccount}/insights`,'campaign_id,campaign_name,impressions,clicks,spend,actions,action_values',{level:'campaign',date_preset:'last_7d'});break;
    case 'ad-create':write(`${c.adAccount}/campaigns`,{name:META_REVIEW_TEXT,objective:'OUTCOME_TRAFFIC',status:'PAUSED',special_ad_categories:[],is_adset_budget_sharing_enabled:false});break;
    case 'ad-delete':r.path=id;break;
    case 'catalog-products':get(`${c.catalog}/products`,'id,retailer_id,name,price,currency,availability,url');break;
    case 'catalog-create':write(`${c.catalog}/product_sets`,{name:META_REVIEW_TEXT,filter:{retailer_id:{eq:'omnilodge-meta-review-nonexistent-item'}}});break;
    case 'catalog-delete':r.path=id;break;
    default:throw new MetaApiError(400,'Unsupported reviewer action.');
  }
  return parseMetaRequest(r);
}
export function restrictReviewResult(actionId:string,value:unknown,c:MetaReviewConfig):unknown{
  if(!value||typeof value!=='object'||Array.isArray(value))return value;
  const result=value as Record<string,any>;
  if(result.error)return result;
  if(['messenger-conversations','instagram-conversations'].includes(actionId)){
    const tester=actionId==='messenger-conversations'?c.facebookTester:c.instagramTester;
    const business=actionId==='messenger-conversations'?c.meta.pageId:c.meta.instagramId;
    const data=Array.isArray(result.data)?result.data.filter((row:any)=>Array.isArray(row?.participants?.data)&&row.participants.data.some((p:any)=>p?.id===tester)&&row.participants.data.every((p:any)=>p?.id===tester||p?.id===business)):[];
    return {data}; // No unbounded next URL, summary count, other participants or cursor.
  }
  if(['messenger-messages','instagram-messages'].includes(actionId)){
    const tester=actionId==='messenger-messages'?c.facebookTester:c.instagramTester;
    const business=actionId==='messenger-messages'?c.meta.pageId:c.meta.instagramId;
    const allowed=new Set([tester,business]);
    const since=Date.parse((actionId==='messenger-messages'?c.facebookBoundAt:c.instagramBoundAt)??'');
    return {data:Array.isArray(result.data)&&Number.isFinite(since)?result.data.filter((row:any)=>Date.parse(row?.created_time)>=since-1000&&allowed.has(row?.from?.id)&&Array.isArray(row?.to?.data)&&row.to.data.length>0&&row.to.data.every((p:any)=>allowed.has(p?.id))):[]};
  }
  return result;
}
