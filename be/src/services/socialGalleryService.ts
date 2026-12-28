import {createHash} from 'node:crypto';
import {Op,QueryTypes,Transaction} from 'sequelize';
import sanitizeHtml from 'sanitize-html';
import sequelize from '../config/database.js';
import {readSocialGalleryConfig,type SocialGalleryConfig} from '../config/socialGalleryConfig.js';
import {SocialGalleryFeed,SocialGalleryFeedItem,SocialGalleryMedia,SocialGallerySource} from '../models/SocialGallery.js';
import Product from '../models/Product.js';
import {DEFAULT_GALLERY_SETTINGS,SocialGalleryError,galleryBoolean,galleryId,galleryIds,gallerySlug,galleryTags,galleryText,galleryMediaUrl,instagramPermalink,parseGallerySettings,type GalleryChild,type GalleryFeedSettings} from './socialGalleryPolicy.js';
import {galleryAudit} from './socialGallerySyncService.js';
import {GalleryProviderError,SocialGalleryMetaClient} from './socialGalleryMetaClient.js';

type MediaRow={id:string;account_id:string;kind:string;caption:string;permalink:string;published_at:Date;media_url:string|null;thumbnail_url:string|null;meta_alt_text:string|null;
  children:GalleryChild[];available:boolean;hidden:boolean;product_ids:number[];tags:string[];curation_version:number;last_checked_at:Date;
  item_state:'include'|'exclude'|null;pinned:boolean|null;position:number|null;caption_override:string|null;alt_text:string|null};
export type GalleryMediaFilters={search?:string;kind?:string;visibility?:string;availability?:string;productId?:number;tag?:string;feedSlug?:string;selection?:string;sort?:string;direction?:string;page?:number;limit?:number};
const iso=(date:Date|string)=>new Date(date).toISOString();
export const serializeGalleryFeed=(f:SocialGalleryFeed)=>({id:f.id,slug:f.slug,name:f.name,accountId:f.accountId,enabled:f.enabled,archived:f.archived,settings:parseGallerySettings(f.settings),updatedAt:iso(f.updatedAt)});
async function validateProducts(ids:number[],transaction?:Transaction){if(ids.length&&await Product.count({where:{id:{[Op.in]:ids}},transaction})!==ids.length)throw new SocialGalleryError(400,'One or more selected activities no longer exist.');}
function exactKeys(body:Record<string,unknown>,keys:string[]){if(!body||typeof body!=='object'||Array.isArray(body)||Object.keys(body).some(k=>!keys.includes(k)))throw new SocialGalleryError(400,'Unexpected gallery fields.');}
function requireVersion(feed:SocialGalleryFeed,expected:unknown){if(typeof expected!=='string'||expected!==iso(feed.updatedAt))throw new SocialGalleryError(409,'This gallery changed. Refresh it before saving.');}
async function touchGalleryFeed(feed:SocialGalleryFeed,transaction:Transaction){
  await sequelize.query(`UPDATE social_gallery_feeds SET updated_at=GREATEST(date_trunc('milliseconds',clock_timestamp()),updated_at+interval '1 millisecond') WHERE id=:id`,{transaction,replacements:{id:feed.id}});
  await feed.reload({transaction});
}
async function lockGalleryCuration(accountId:string,transaction:Transaction){
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:key,0))',{transaction,replacements:{key:`social-gallery:${accountId}`}});
}
async function lockedFeed(slug:string,t:Transaction){const feed=await SocialGalleryFeed.findOne({where:{slug:gallerySlug(slug),archived:false},transaction:t,lock:t.LOCK.UPDATE});if(!feed)throw new SocialGalleryError(404,'Gallery not found.');return feed;}
export async function listGalleryFeeds(){const c=await readSocialGalleryConfig();return (await SocialGalleryFeed.findAll({where:{archived:false,accountId:c.accountId},order:[['name','ASC']]})).map(serializeGalleryFeed);}
export async function saveGalleryFeed(slug:string|null,body:Record<string,unknown>,actorId:number|null){
  exactKeys(body,['slug','name','enabled','settings','expectedUpdatedAt']);const c=await readSocialGalleryConfig();if(!/^\d{1,40}$/.test(c.accountId))throw new SocialGalleryError(409,'Configure an Instagram account in Control Panel first.');
  const settings=parseGallerySettings(body.settings??DEFAULT_GALLERY_SETTINGS);const name=galleryText(body.name,'Gallery name',180,true),nextSlug=gallerySlug(body.slug),enabled=galleryBoolean(body.enabled??false,'Publication');
  return sequelize.transaction(async transaction=>{
    await lockGalleryCuration(c.accountId,transaction);
    await validateProducts(settings.productIds,transaction);
    const source=await SocialGallerySource.findByPk(c.accountId,{transaction});
    if(enabled&&(!c.enabled||!source?.state.lastSuccessAt||['authentication','permission'].includes(source.state.error?.code??'')))throw new SocialGalleryError(409,'Complete a successful synchronization before publishing this gallery.');
    const existing=slug?await lockedFeed(slug,transaction):null;
    if(existing){if(existing.accountId!==c.accountId)throw new SocialGalleryError(409,'This gallery belongs to another Instagram account.');requireVersion(existing,body.expectedUpdatedAt);}
    if(await SocialGalleryFeed.count({where:{slug:nextSlug,...(existing?{id:{[Op.ne]:existing.id}}:{})},transaction}))throw new SocialGalleryError(409,'This gallery URL is already in use.');
    const feed=existing?await existing.update({slug:nextSlug,name,enabled,settings},{transaction}):await SocialGalleryFeed.create({slug:nextSlug,name,accountId:c.accountId,enabled,settings},{transaction});
    if(existing)await touchGalleryFeed(feed,transaction);
    await galleryAudit(actorId,existing?'feed-updated':'feed-created',String(feed.id),{slug:feed.slug,enabled,settings},transaction);return serializeGalleryFeed(feed);
  });
}
export async function archiveGalleryFeed(slug:string,expected:unknown,actorId:number|null){const c=await readSocialGalleryConfig();return sequelize.transaction(async transaction=>{
  await lockGalleryCuration(c.accountId,transaction);const feed=await lockedFeed(slug,transaction);if(feed.accountId!==c.accountId)throw new SocialGalleryError(409,'Gallery account changed.');requireVersion(feed,expected);await feed.update({archived:true,enabled:false},{transaction});
  await galleryAudit(actorId,'feed-archived',String(feed.id),{slug},transaction);
});}
function mediaQuery(accountId:string,feedId:number|null,filters:GalleryMediaFilters={},settings?:GalleryFeedSettings){
  const values:Record<string,unknown>={accountId,feedId};const clauses=['m.account_id=:accountId'];
  const join=feedId===null?'LEFT JOIN social_gallery_feed_items i ON FALSE':'LEFT JOIN social_gallery_feed_items i ON i.media_id=m.id AND i.feed_id=:feedId';
  if(settings){
    clauses.push('m.available=TRUE','m.hidden=FALSE',settings.mode==='curated'?"i.state='include'":"COALESCE(i.state,'include')<>'exclude'");
    if(settings.mediaFilter==='reels')clauses.push("m.kind='reel'");
    else if(settings.mediaFilter==='carousels')clauses.push("m.kind='carousel'");
    else if(settings.mediaFilter==='photos')clauses.push("(m.kind='photo' OR (m.kind='carousel' AND EXISTS(SELECT 1 FROM jsonb_array_elements(m.children) child WHERE child->>'kind'='photo')))");
    if(settings.productIds.length){values.products=settings.productIds.map(String);clauses.push('EXISTS(SELECT 1 FROM jsonb_array_elements_text(m.product_ids) p WHERE p.value IN (:products))');}
    if(settings.tags.length){values.tags=settings.tags;clauses.push('EXISTS(SELECT 1 FROM jsonb_array_elements_text(m.tags) t WHERE t.value IN (:tags))');}
  }else{
    if(filters.search){values.search=`%${galleryText(filters.search,'Search',200).replace(/[\\%_]/g,'\\$&')}%`;clauses.push("(m.caption ILIKE :search ESCAPE '\\' OR m.id ILIKE :search ESCAPE '\\')");}
    if(filters.kind&&filters.kind!=='all'){if(!['photo','reel','carousel','video'].includes(filters.kind))throw new SocialGalleryError(400,'Invalid media type.');values.kind=filters.kind;clauses.push('m.kind=:kind');}
    if(filters.visibility&&filters.visibility!=='all'){if(!['visible','hidden'].includes(filters.visibility))throw new SocialGalleryError(400,'Invalid visibility.');values.hidden=filters.visibility==='hidden';clauses.push('m.hidden=:hidden');}
    if(filters.availability&&filters.availability!=='all'){if(!['available','unavailable'].includes(filters.availability))throw new SocialGalleryError(400,'Invalid availability.');values.available=filters.availability==='available';clauses.push('m.available=:available');}
    if(filters.productId){values.product=JSON.stringify(galleryIds([filters.productId]));clauses.push('m.product_ids @> CAST(:product AS JSONB)');}
    if(filters.tag){values.tag=JSON.stringify([galleryText(filters.tag,'Tag',60,true)]);clauses.push('m.tags @> CAST(:tag AS JSONB)');}
    if(filters.selection&&filters.selection!=='all'){
      if(feedId===null||!['include','exclude','unselected','pinned'].includes(filters.selection))throw new SocialGalleryError(400,'Choose a gallery and valid selection filter.');
      clauses.push(filters.selection==='pinned'?'i.pinned=TRUE':filters.selection==='unselected'?'i.state IS NULL':`i.state=:selection`);values.selection=filters.selection;
    }
  }
  return {from:`FROM social_gallery_media m ${join} WHERE ${clauses.join(' AND ')}`,values};
}
const SELECT='SELECT m.*,i.state AS item_state,i.pinned,i.position,i.caption_override,i.alt_text';
function adminMedia(row:MediaRow){return {id:row.id,kind:row.kind,caption:row.caption,permalink:row.permalink,publishedAt:iso(row.published_at),mediaUrl:galleryMediaUrl(row.media_url),thumbnailUrl:galleryMediaUrl(row.thumbnail_url),children:row.children,
  available:row.available,hidden:row.hidden,productIds:row.product_ids,tags:row.tags,curationVersion:row.curation_version,lastCheckedAt:iso(row.last_checked_at),selection:row.item_state,pinned:row.pinned??false,position:row.position??0,captionOverride:row.caption_override,altText:row.alt_text};}
export async function listGalleryMedia(filters:GalleryMediaFilters={},selectionOnly=false){
  const c=await readSocialGalleryConfig();if(!c.accountId)return {items:[],total:0,page:1,limit:25};
  let feedId:number|null=null;if(filters.feedSlug){const f=await SocialGalleryFeed.findOne({where:{slug:gallerySlug(filters.feedSlug),archived:false,accountId:c.accountId}});if(!f)throw new SocialGalleryError(404,'Gallery not found.');feedId=f.id;}
  const q=mediaQuery(c.accountId,feedId,filters),page=Number(filters.page??1),limit=selectionOnly?1000:Number(filters.limit??25);
  if(!Number.isSafeInteger(page)||page<1||page>10000||!Number.isSafeInteger(limit)||limit<1||limit>(selectionOnly?1000:100))throw new SocialGalleryError(400,'Invalid gallery pagination.');
  const order=({publishedAt:'m.published_at',caption:'m.caption',kind:'m.kind',hidden:'m.hidden',available:'m.available',pinned:'i.pinned',position:'i.position'} as Record<string,string>)[filters.sort??'publishedAt'];
  if(!order||filters.direction&&!['asc','desc'].includes(filters.direction))throw new SocialGalleryError(400,'Invalid gallery ordering.');
  const count=await sequelize.query<{count:string}>(`SELECT COUNT(*) AS count ${q.from}`,{type:QueryTypes.SELECT,replacements:q.values});const total=Number(count[0]?.count??0);
  if(selectionOnly&&total>1000)throw new SocialGalleryError(400,'Narrow the filters to at most 1,000 posts per bulk action.');
  const rows=await sequelize.query<MediaRow>(`${SELECT} ${q.from} ORDER BY ${order} ${filters.direction==='asc'?'ASC':'DESC'} NULLS LAST,m.id DESC LIMIT :limit OFFSET :offset`,{type:QueryTypes.SELECT,replacements:{...q.values,limit,offset:selectionOnly?0:(page-1)*limit}});
  return {items:selectionOnly?rows.map(r=>({id:r.id,curationVersion:r.curation_version})):rows.map(adminMedia),total,page,limit};
}
function mediaIds(value:unknown):string[]{if(!Array.isArray(value)||!value.length||value.length>1000)throw new SocialGalleryError(400,'Choose 1–1,000 posts.');const ids=value.map(galleryId);if(new Set(ids).size!==ids.length)throw new SocialGalleryError(400,'Choose each post once.');return ids;}
export async function changeGallerySelection(slug:string,body:Record<string,unknown>,actorId:number|null){
  exactKeys(body,['ids','action','expectedUpdatedAt']);const ids=mediaIds(body.ids);if(!['include','exclude','reset','pin','unpin'].includes(String(body.action)))throw new SocialGalleryError(400,'Invalid gallery action.');
  const c=await readSocialGalleryConfig();return sequelize.transaction(async transaction=>{
    await lockGalleryCuration(c.accountId,transaction);
    const feed=await lockedFeed(slug,transaction);requireVersion(feed,body.expectedUpdatedAt);
    if(feed.accountId!==c.accountId)throw new SocialGalleryError(409,'Gallery account changed.');
    if(await SocialGalleryMedia.count({where:{id:{[Op.in]:ids},accountId:feed.accountId},transaction})!==ids.length)throw new SocialGalleryError(400,'Selection contains posts outside this account.');
    const existing=await SocialGalleryFeedItem.findAll({where:{feedId:feed.id,mediaId:{[Op.in]:ids}},transaction});const byId=new Map(existing.map(v=>[v.mediaId,v]));
    if(body.action==='reset')await SocialGalleryFeedItem.destroy({where:{feedId:feed.id,mediaId:{[Op.in]:ids}},transaction});
    else for(const [index,id] of ids.entries()){
      const old=byId.get(id);if(body.action==='unpin'&&!old)continue;
      const patch={state:body.action==='include'||body.action==='pin'?'include':body.action==='exclude'?'exclude':old?.state??'include',
        pinned:body.action==='pin'?true:body.action==='unpin'||body.action==='exclude'?false:old?.pinned??false,position:old?.position??index};
      if(old)await old.update(patch,{transaction});else await SocialGalleryFeedItem.create({feedId:feed.id,mediaId:id,...patch},{transaction});
    }
    await touchGalleryFeed(feed,transaction);await galleryAudit(actorId,'selection-changed',String(feed.id),{action:body.action,ids},transaction);return serializeGalleryFeed(feed);
  });
}
export async function editGalleryItem(slug:string,id:string,body:Record<string,unknown>,actorId:number|null){
  exactKeys(body,['expectedUpdatedAt','state','pinned','position','captionOverride','altText','globalChanges','curationVersion']);galleryId(id);
  if(!['include','exclude'].includes(String(body.state))||!Number.isInteger(body.position)||Number(body.position)<0||Number(body.position)>10000)throw new SocialGalleryError(400,'Invalid gallery selection or position.');
  const patch={state:String(body.state),pinned:galleryBoolean(body.pinned,'Pinned'),position:Number(body.position),captionOverride:body.captionOverride===null?null:galleryText(body.captionOverride,'Caption',10000),altText:body.altText===null?null:galleryText(body.altText,'Alternative text',2000)};
  const c=await readSocialGalleryConfig();return sequelize.transaction(async transaction=>{
    await lockGalleryCuration(c.accountId,transaction);
    const feed=await lockedFeed(slug,transaction);requireVersion(feed,body.expectedUpdatedAt);
    if(feed.accountId!==c.accountId)throw new SocialGalleryError(409,'Gallery account changed.');
    const media=await SocialGalleryMedia.findOne({where:{id,accountId:feed.accountId},transaction,lock:transaction.LOCK.UPDATE});if(!media)throw new SocialGalleryError(404,'Post not found.');
    if(body.globalChanges!==undefined){
      if(body.curationVersion!==media.curationVersion)throw new SocialGalleryError(409,'This post changed. Refresh before saving.');
      const global=globalMediaChanges(body.globalChanges);if(global.productIds)await validateProducts(global.productIds,transaction);
      await media.update({...global,curationVersion:media.curationVersion+1},{transaction});
      await sequelize.query(`UPDATE social_gallery_feeds SET updated_at=GREATEST(date_trunc('milliseconds',clock_timestamp()),updated_at+interval '1 millisecond') WHERE account_id=:accountId AND archived=FALSE`,{transaction,replacements:{accountId:feed.accountId}});
      await galleryAudit(actorId,'media-curated',feed.accountId,{ids:[id],changes:global},transaction);
    }
    await SocialGalleryFeedItem.upsert({feedId:feed.id,mediaId:id,...patch},{transaction});await touchGalleryFeed(feed,transaction);
    await galleryAudit(actorId,'item-edited',String(feed.id),{mediaId:id,state:patch.state,pinned:patch.pinned,position:patch.position},transaction);return serializeGalleryFeed(feed);
  });
}
function globalMediaChanges(value:unknown){
  const changes=value as Record<string,unknown>;exactKeys(changes,['hidden','productIds','tags']);if(!Object.keys(changes).length)throw new SocialGalleryError(400,'Choose a change.');
  return {...(changes.hidden!==undefined?{hidden:galleryBoolean(changes.hidden,'Hidden')}:{}),...(changes.productIds!==undefined?{productIds:galleryIds(changes.productIds)}:{}),...(changes.tags!==undefined?{tags:galleryTags(changes.tags)}:{})};
}
export async function changeGalleryMedia(body:Record<string,unknown>,actorId:number|null){
  exactKeys(body,['items','changes']);if(!Array.isArray(body.items))throw new SocialGalleryError(400,'Choose posts with their current revision.');
  const items=body.items as Array<{id:string;curationVersion:number}>;const ids=mediaIds(items.map(i=>i?.id));
  if(items.some(i=>!Number.isSafeInteger(i.curationVersion)||i.curationVersion<0))throw new SocialGalleryError(400,'Refresh the selected posts.');
  const patch=globalMediaChanges(body.changes);
  const c=await readSocialGalleryConfig();return sequelize.transaction(async transaction=>{
    await lockGalleryCuration(c.accountId,transaction);
    if(patch.productIds)await validateProducts(patch.productIds,transaction);
    const rows=await SocialGalleryMedia.findAll({where:{accountId:c.accountId,id:{[Op.in]:ids}},order:[['id','ASC']],transaction,lock:transaction.LOCK.UPDATE});
    const versions=new Map(items.map(i=>[i.id,i.curationVersion]));if(rows.length!==ids.length||rows.some(r=>versions.get(r.id)!==r.curationVersion))throw new SocialGalleryError(409,'The selection changed. Refresh before applying this action.');
    await SocialGalleryMedia.update({...patch,curationVersion:sequelize.literal('curation_version + 1')},{where:{id:{[Op.in]:ids},accountId:c.accountId},transaction});
    await sequelize.query(`UPDATE social_gallery_feeds SET updated_at=GREATEST(date_trunc('milliseconds',clock_timestamp()),updated_at+interval '1 millisecond') WHERE account_id=:accountId AND archived=FALSE`,{transaction,replacements:{accountId:c.accountId}});
    await galleryAudit(actorId,'media-curated',c.accountId,{ids,changes:patch},transaction);return {updated:ids.length};
  });
}
async function publicContext(slug:string,preview:boolean,transaction:Transaction,c:SocialGalleryConfig){
  const feed=await SocialGalleryFeed.findOne({where:{slug:gallerySlug(slug),archived:false,...(!preview?{enabled:true}:{})},transaction});if(!feed)throw new SocialGalleryError(404,'Gallery not found.');
  if(feed.accountId!==c.accountId)throw new SocialGalleryError(preview?409:503,'Gallery account is unavailable.');
  const source=await SocialGallerySource.findByPk(feed.accountId,{transaction});
  if(!preview&&(!c.enabled||!source?.state.lastSuccessAt||['authentication','permission'].includes(source.state.error?.code??'')||Date.now()-Date.parse(source.state.lastSuccessAt)>c.maxStaleHours*3600000))throw new SocialGalleryError(503,'Gallery is temporarily unavailable.');
  const settings=parseGallerySettings(feed.settings);
  const revision=createHash('sha256').update(JSON.stringify([iso(feed.updatedAt),source?iso(source.updatedAt):null])).digest('hex');
  return {feed,source,settings,revision};
}
function publicMedia(row:MediaRow,settings:GalleryFeedSettings,slug:string,c:SocialGalleryConfig){
  const caption=row.caption_override??row.caption;
  const children=(row.children??[]).filter(ch=>settings.mediaFilter!=='photos'||ch.kind==='photo').map(ch=>({id:ch.id,kind:ch.kind,mediaUrl:galleryMediaUrl(ch.url),thumbnailUrl:galleryMediaUrl(ch.thumbnailUrl),altText:ch.altText??row.alt_text??row.meta_alt_text??caption.slice(0,200)}));
  const mediaUrl=galleryMediaUrl(row.media_url),thumbnailUrl=galleryMediaUrl(row.thumbnail_url),permalink=instagramPermalink(row.permalink);
  const video=row.kind==='reel'||row.kind==='video';
  const action=video?settings.reelAction==='embed'&&c.embedsEnabled?'embed':settings.reelAction==='video'&&mediaUrl?'video':'instagram':settings.imageAction;
  return {id:row.id,kind:row.kind,caption:settings.showCaptions?caption:null,altText:row.alt_text??row.meta_alt_text??caption.slice(0,200),permalink,
    publishedAt:iso(row.published_at),mediaUrl,thumbnailUrl,children,action,embedPath:action==='embed'?`/api/public/social-feeds/${encodeURIComponent(slug)}/items/${row.id}/embed`:null};
}
export async function readGalleryFeed(slug:string,params:{preview?:boolean;limit?:number;cursor?:string}={}){
  const c=await readSocialGalleryConfig();return sequelize.transaction({isolationLevel:Transaction.ISOLATION_LEVELS.REPEATABLE_READ,readOnly:true},async transaction=>{
    const {feed,source,settings,revision}=await publicContext(slug,params.preview===true,transaction,c);let offset=0;
    if(params.cursor){try{if(params.cursor.length>512||!/^[A-Za-z0-9_-]+$/.test(params.cursor))throw new Error();const decoded=JSON.parse(Buffer.from(params.cursor,'base64url').toString('utf8'));
      if(!Number.isSafeInteger(decoded.offset)||decoded.offset<0||decoded.offset>10000||typeof decoded.revision!=='string')throw new Error();
      if(decoded.revision!==revision)throw new SocialGalleryError(409,'Gallery changed. Restart pagination.');offset=decoded.offset;
    }catch(error){if(error instanceof SocialGalleryError)throw error;throw new SocialGalleryError(400,'Invalid gallery cursor.');}}
    const requested=params.limit??settings.pageSize;if(!Number.isInteger(requested)||requested<1||requested>50)throw new SocialGalleryError(400,'Choose a page size between 1 and 50.');
    const q=mediaQuery(feed.accountId,feed.id,{},settings);
    const count=await sequelize.query<{count:string}>(`SELECT COUNT(*) AS count ${q.from}`,{transaction,type:QueryTypes.SELECT,replacements:q.values});
    const total=Math.min(Number(count[0]?.count??0),settings.itemLimit),limit=Math.min(requested,settings.pageSize,Math.max(total-offset,0));
    const order=galleryOrder(settings);
    const rows=limit?await sequelize.query<MediaRow>(`${SELECT} ${q.from} ORDER BY ${order} LIMIT :limit OFFSET :offset`,{transaction,type:QueryTypes.SELECT,replacements:{...q.values,limit,offset}}):[];
    const nextOffset=offset+rows.length;const nextCursor=nextOffset<total?Buffer.from(JSON.stringify({revision,offset:nextOffset})).toString('base64url'):null;
    return {schemaVersion:1,slug:feed.slug,name:feed.name,username:source?.state.profile?.username??null,revision,updatedAt:source?.state.lastSuccessAt??null,
      display:{showCaptions:settings.showCaptions,showDates:settings.showDates,aspectRatio:settings.aspectRatio,imageAction:settings.imageAction,reelAction:settings.reelAction,columns:settings.columns},
      items:rows.map(r=>publicMedia(r,settings,feed.slug,c)),total,nextCursor,cacheSeconds:c.publicCacheSeconds};
  });
}
function galleryOrder(settings:GalleryFeedSettings){return `i.pinned DESC NULLS LAST,${settings.sort==='manual'?'i.position ASC NULLS LAST,':''}m.published_at ${settings.sort==='oldest'?'ASC':'DESC'},m.id DESC`;}
export async function readGalleryEmbed(slug:string,id:string,preview=false){
  galleryId(id);const c=await readSocialGalleryConfig();if(!c.embedsEnabled)throw new SocialGalleryError(409,'Instagram embeds are disabled. Use the Instagram post link.');
  const findEligible=()=>sequelize.transaction({isolationLevel:Transaction.ISOLATION_LEVELS.REPEATABLE_READ,readOnly:true},async transaction=>{
    const {feed,settings}=await publicContext(slug,preview,transaction,c);const q=mediaQuery(feed.accountId,feed.id,{},settings);
    const rows=await sequelize.query<MediaRow>(`SELECT * FROM (${SELECT} ${q.from} ORDER BY ${galleryOrder(settings)} LIMIT :itemLimit) visible WHERE visible.id=:id`,{type:QueryTypes.SELECT,transaction,replacements:{...q.values,itemLimit:settings.itemLimit,id}});
    if(!rows[0])throw new SocialGalleryError(404,'Post not found in this gallery.');return {feed,media:rows[0]};
  });
  const eligible=await findEligible();
  const cached=await SocialGalleryMedia.findOne({where:{accountId:eligible.feed.accountId,id}});
  if(cached?.embedHtml&&cached.embedExpiresAt&&cached.embedExpiresAt.getTime()>Date.now())return {html:cached.embedHtml,scriptUrl:'https://www.instagram.com/embed.js',permalink:eligible.media.permalink};
  let raw:string;try{raw=await new SocialGalleryMetaClient(c).embed(eligible.media.permalink);}catch(error){if(error instanceof GalleryProviderError)throw new SocialGalleryError(502,'Instagram embed is unavailable. Open the post on Instagram instead.');throw error;}
  const html=sanitizeHtml(raw,{allowedTags:['blockquote','div','a','p','span','br'],allowedAttributes:{blockquote:['class','data-instgrm-permalink','data-instgrm-version','data-instgrm-captioned'],a:['href']},
    transformTags:{a:(_tag,attrs)=>({tagName:'a',attribs:{href:instagramPermalink(attrs.href)??eligible.media.permalink}}),
      blockquote:(_tag,attrs)=>({tagName:'blockquote',attribs:{class:'instagram-media','data-instgrm-permalink':eligible.media.permalink,'data-instgrm-version':/^\d{1,3}$/.test(attrs['data-instgrm-version']??'')?attrs['data-instgrm-version']:'14'}})},allowedSchemes:['https']});
  if(!html.includes('instagram-media'))throw new SocialGalleryError(502,'Instagram embed is unavailable.');
  // Cache only presentation HTML; never use oEmbed metadata for analytics.
  // Recheck moderation after the network round trip. Presentation caching must
  // never create or change a gallery inclusion/exclusion record.
  await findEligible();
  await SocialGalleryMedia.update({embedHtml:html,embedExpiresAt:new Date(Date.now()+c.embedCacheMinutes*60000)},{where:{accountId:eligible.feed.accountId,id},silent:true});
  return {html,scriptUrl:'https://www.instagram.com/embed.js',permalink:eligible.media.permalink};
}
