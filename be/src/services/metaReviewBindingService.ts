import {createHash,randomBytes} from 'node:crypto';
import {Op} from 'sequelize';
import sequelize from '../config/database.js';
import {MetaApiState,MetaApiWebhookEvent} from '../models/MetaApi.js';
import {SocialGallerySource} from '../models/SocialGallery.js';
import User from '../models/User.js';
import UserType from '../models/UserType.js';
import AuditLog from '../models/AuditLog.js';
import {readMetaReviewConfig,type MetaReviewConfig} from '../config/metaReviewConfig.js';
import {encryptSecret,decryptSecret} from './configEncryptionService.js';
import {MetaApiError} from './metaApiPolicy.js';
import {assertReviewOpen} from './metaReviewPolicy.js';
type Platform='messenger'|'instagram';
type Binding={participantId:string;assetId:string;appId:string;boundAt:string;proofId:string};
type Bindings={messenger?:Binding;instagram?:Binding};
const bindingKey=(id:number,scope:string)=>`review-bindings:${id}:${scope}`;
const activeKey=(id:number,scope:string,platform:string)=>`review-active-challenge:${id}:${scope}:${platform}`;
const hash=(v:string)=>createHash('sha256').update(v).digest('hex');
export function reviewChallengeMessage(value:unknown):string|null{
  return typeof value==='string'&&/^OMNI-REVIEW [A-F0-9]{32}$/.test(value)?value:null;
}
function readBindings(row:MetaApiState|null):Bindings{
  try{return row?.data.bindingCipher?JSON.parse(decryptSecret(row.data.bindingCipher as any)):{};}catch{return {};}
}
export async function readActorReviewConfig(actorId:number,scope:string):Promise<MetaReviewConfig>{
  if(!/^[a-f0-9]{64}$/.test(scope))throw new MetaApiError(403,'Sign in again to initialize a reviewer session.');
  const c=await readMetaReviewConfig(),bindings=readBindings(await MetaApiState.findByPk(bindingKey(actorId,scope)));
  const fb=bindings.messenger?.assetId===c.meta.pageId&&bindings.messenger.appId===c.meta.appId?bindings.messenger:undefined;
  const ig=bindings.instagram?.assetId===c.meta.instagramId&&bindings.instagram.appId===c.meta.appId?bindings.instagram:undefined;
  const valid=(b:Binding|undefined)=>Boolean(b&&/^\d{1,40}$/.test(b.participantId)&&Number.isFinite(Date.parse(b.boundAt)));
  return {...c,facebookTester:valid(fb)?fb!.participantId:'',instagramTester:valid(ig)?ig!.participantId:'',facebookBoundAt:valid(fb)?fb!.boundAt:undefined,instagramBoundAt:valid(ig)?ig!.boundAt:undefined,facebookProofId:valid(fb)?fb!.proofId:undefined,instagramProofId:valid(ig)?ig!.proofId:undefined,baseFingerprint:c.fingerprint,fingerprint:hash(JSON.stringify({config:c.fingerprint,scope,fb:valid(fb)?fb:null,ig:valid(ig)?ig:null}))};
}
export async function createReviewChallenge(platform:unknown,actorId:number,scope:string){
  if(!/^[a-f0-9]{64}$/.test(scope))throw new MetaApiError(403,'Sign in again to initialize a reviewer session.');
  if(platform!=='messenger'&&platform!=='instagram')throw new MetaApiError(400,'Choose Messenger or Instagram.');
  const c=await readMetaReviewConfig();assertReviewOpen(c);const assetId=platform==='messenger'?c.meta.pageId:c.meta.instagramId;
  if(!assetId)throw new MetaApiError(409,'This business account is not configured.');
  let recipient=`https://m.me/${c.meta.pageId}`;
  if(platform==='instagram'){
    const source=await SocialGallerySource.findByPk(c.meta.instagramId),username=source?.state.profile?.username;
    if(typeof username!=='string'||!/^[A-Za-z0-9._]{1,30}$/.test(username))throw new MetaApiError(409,'Run the Instagram Gallery connection check to discover the configured account username first.');
    recipient=`https://www.instagram.com/${encodeURIComponent(username)}/`;
  }
  const text=`OMNI-REVIEW ${randomBytes(16).toString('hex').toUpperCase()}`,now=new Date(),expiresAt=new Date(now.getTime()+c.challengeMinutes*60000).toISOString();
  const id=`review-challenge:${hash(text)}`;
  await sequelize.transaction(async transaction=>{
    await MetaApiState.create({id,data:{actorId,scope,platform,assetId,appId:c.meta.appId,issuedAt:now.toISOString(),expiresAt,consumedAt:null}},{transaction});
    await MetaApiState.upsert({id:activeKey(actorId,scope,platform),data:{challengeId:id}},{transaction});
    await AuditLog.create({actorId,action:'meta-review.challenge-created',entity:'meta-review',entityId:String(actorId),metaJson:{platform,assetId,expiresAt}},{transaction});
  });
  return {id,platform,message:text,expiresAt,recipient};
}
/** Consumes entries from the archive after the receiver verified signature and asset.
 * One-time proof links the reviewer's own real account, without asking for a Meta
 * password, trusting a typed username, or exposing the business's other contacts. */
export async function consumeReviewChallenges(objectType:string,entries:Record<string,unknown>[],onlyChallenges?:Set<string>):Promise<number>{
  if(!['page','instagram'].includes(objectType))return 0;
  const c=await readMetaReviewConfig();try{assertReviewOpen(c);}catch{return 0;}
  let consumed=0;
  const platform:Platform=objectType==='page'?'messenger':'instagram',asset=platform==='messenger'?c.meta.pageId:c.meta.instagramId;
  for(const entry of entries){
    if(String(entry.id)!==asset||!Array.isArray(entry.messaging))continue;
    for(const event of entry.messaging.slice(0,100) as any[]){
      const text=reviewChallengeMessage(event?.message?.text),sender=event?.sender?.id,timestamp=Number(event?.timestamp);
      if(!text||event?.message?.is_echo===true||typeof sender!=='string'||!/^\d{1,40}$/.test(sender)||sender===asset||event?.recipient?.id!==asset||!Number.isFinite(timestamp)||timestamp>Date.now()+60000||timestamp<Date.now()-c.challengeMinutes*60000)continue;
      const id=`review-challenge:${hash(text)}`;
      if(onlyChallenges&&!onlyChallenges.has(id))continue;
      const changed=await sequelize.transaction(async transaction=>{
        const challenge=await MetaApiState.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE}),d=challenge?.data;
        if(!challenge||!d||d.platform!==platform||d.assetId!==asset||d.appId!==c.meta.appId||d.consumedAt||Date.parse(String(d.expiresAt))<=Date.now()||timestamp<Date.parse(String(d.issuedAt))-1000)return;
        const actorId=Number(d.actorId);if(!Number.isSafeInteger(actorId)||actorId<1)return;
        const scope=String(d.scope);if(!/^[a-f0-9]{64}$/.test(scope))return;
        const active=await MetaApiState.findByPk(activeKey(actorId,scope,platform),{transaction,lock:transaction.LOCK.UPDATE});
        if(active?.data.challengeId!==id)return;
        const user=await User.findOne({where:{id:actorId,status:true,approved:true},attributes:['id','userTypeId','status','approved'],include:[{model:UserType,as:'role',where:{status:true},attributes:['slug']}],transaction});
        const role=(user as any)?.role?.slug;if(!user||!['meta-reviewer','admin','administrator','owner'].includes(role))return;
        await MetaApiState.bulkCreate([{id:bindingKey(actorId,scope),data:{}}],{ignoreDuplicates:true,transaction});
        const row=await MetaApiState.findByPk(bindingKey(actorId,scope),{transaction,lock:transaction.LOCK.UPDATE});if(!row)return;
        const bindings=readBindings(row);bindings[platform]={participantId:sender,assetId:asset,appId:c.meta.appId,boundAt:new Date(timestamp).toISOString(),proofId:id};
        await row.update({data:{bindingCipher:encryptSecret(JSON.stringify(bindings))}},{transaction});
        await challenge.update({data:{...d,consumedAt:new Date().toISOString()}},{transaction});
        await AuditLog.create({actorId,action:'meta-review.tester-linked',entity:'meta-review',entityId:String(actorId),metaJson:{platform,assetId:asset,method:'verified-webhook-challenge'}},{transaction});
        return true;
      });
      if(changed)consumed++;
    }
  }
  return consumed;
}
export async function reconcileReviewChallengesForActor(actorId:number,scope:string){
  const c=await readMetaReviewConfig();assertReviewOpen(c);
  const markers=await MetaApiState.findAll({where:{id:{[Op.in]:[activeKey(actorId,scope,'messenger'),activeKey(actorId,scope,'instagram')]}}});
  const ids=markers.map(r=>r.data.challengeId).filter((v):v is string=>typeof v==='string');if(!ids.length)return;
  const challenges=await MetaApiState.findAll({where:{id:{[Op.in]:ids}}});
  const pending=challenges.filter(r=>r.data.actorId===actorId&&r.data.scope===scope&&!r.data.consumedAt&&Date.parse(String(r.data.expiresAt))>Date.now());if(!pending.length)return;
  const since=Math.min(...pending.map(r=>Date.parse(String(r.data.issuedAt))).filter(Number.isFinite));if(!Number.isFinite(since))return;
  const entries=await MetaApiWebhookEvent.findAll({where:{assetId:{[Op.in]:[c.meta.pageId,c.meta.instagramId].filter(Boolean)},objectType:{[Op.in]:['page','instagram']},createdAt:{[Op.gte]:new Date(since-1000)}},order:[['createdAt','DESC']],limit:100});
  let count=0;for(const entry of entries){count+=await consumeReviewChallenges(entry.objectType,[JSON.parse(decryptSecret(entry.payloadCipher))],new Set(pending.map(r=>r.id)));if(count>=pending.length)break;}
}
export async function retainReviewState(now=Date.now()){
  const c=await readMetaReviewConfig(),retentionMs=c.meta.retentionDays*86400000;
  await MetaApiState.destroy({where:{id:{[Op.like]:'review-challenge:%'},createdAt:{[Op.lt]:new Date(now-86400000)}}});
  await MetaApiState.destroy({where:{id:{[Op.like]:'review-bindings:%'},updatedAt:{[Op.lt]:new Date(now-retentionMs)}}});
  await MetaApiState.destroy({where:{id:{[Op.like]:'review-active-challenge:%'},updatedAt:{[Op.lt]:new Date(now-retentionMs)}}});
  await MetaApiState.destroy({where:{id:{[Op.like]:'review-write-budget:%'},createdAt:{[Op.lt]:new Date(now-retentionMs)}}});
}
