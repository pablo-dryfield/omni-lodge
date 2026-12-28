import {createHash,createHmac,timingSafeEqual} from 'node:crypto';
import {Op} from 'sequelize';
import sequelize from '../config/database.js';
import {readMetaApiConfig} from '../config/metaApiConfig.js';
import {MetaApiWebhookEvent,MetaApiState} from '../models/MetaApi.js';
import {SocialGallerySource} from '../models/SocialGallery.js';
import {encryptSecret,decryptSecret} from './configEncryptionService.js';
import {metaAllowedAssets} from './metaApiControlService.js';
import {MetaApiError,sanitizeMetaValue} from './metaApiPolicy.js';
import {metaSecrets} from './metaApiTransport.js';
export function validMetaWebhookSignature(body:Buffer,signature:string,secret:string):boolean{
  if(!secret||!/^sha256=[a-f0-9]{64}$/.test(signature))return false;
  const expected=createHmac('sha256',secret).update(body).digest();const actual=Buffer.from(signature.slice(7),'hex');return actual.length===expected.length&&timingSafeEqual(actual,expected);
}
export async function verifyMetaWebhookChallenge(mode:unknown,token:unknown,challenge:unknown){
  const c=await readMetaApiConfig();if(mode!=='subscribe'||typeof token!=='string'||typeof challenge!=='string'||challenge.length>2000||!c.webhookVerifyToken)throw new MetaApiError(403,'Verification failed.');
  const supplied=createHash('sha256').update(token).digest(),expected=createHash('sha256').update(c.webhookVerifyToken).digest();if(!timingSafeEqual(supplied,expected))throw new MetaApiError(403,'Verification failed.');
  await MetaApiState.upsert({id:'webhook:verification',data:{verifiedAt:new Date().toISOString(),fingerprint:createHash('sha256').update(c.webhookVerifyToken).digest('hex')}});return challenge;
}
export async function receiveMetaWebhook(body:Buffer,signature:string){
  const c=await readMetaApiConfig();if(!Buffer.isBuffer(body)||body.length>3*1024*1024)throw new MetaApiError(403,'Invalid signature.');
  let payload:Record<string,unknown>;try{payload=JSON.parse(body.toString('utf8'));}catch{throw new MetaApiError(400,'Invalid JSON.');}
  if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new MetaApiError(400,'Invalid webhook envelope.');
  const nativeThreads=payload.object===undefined;
  if(nativeThreads){
    // Threads sends app_id/topic/values, not Graph's object/entry envelope.
    // target_id can be a media ID, so never treat it as an account identity.
    if(!c.threadsAppId||payload.app_id!==c.threadsAppId)throw new MetaApiError(403,'Unknown Threads app.');
    const values=payload.values as Record<string,unknown>|null;
    const topics:Record<string,string>={replies:'moderate',delete:'moderate',mentions:'interaction',publish:'interaction'};
    if(!values||Array.isArray(values)||typeof values!=='object'||typeof values.field!=='string'||!Object.hasOwn(topics,values.field)||topics[values.field]!==payload.topic||
      !values.value||typeof values.value!=='object'||Array.isArray(values.value)||
      typeof payload.target_id!=='string'||!/^\d{1,40}$/.test(payload.target_id)||
      typeof payload.subscription_id!=='string'||!/^\d{1,40}$/.test(payload.subscription_id)||
      typeof payload.time!=='number'||!Number.isSafeInteger(payload.time)||payload.time<0)throw new MetaApiError(400,'Invalid Threads webhook envelope.');
  }else if(typeof payload.object!=='string'||!Array.isArray(payload.entry)||payload.entry.length>100)throw new MetaApiError(400,'Invalid webhook envelope.');
  const objectType=nativeThreads?'threads':payload.object as string;
  const secrets=objectType==='threads'?[c.threadsAppSecret]:objectType==='instagram'?[c.appSecret,c.instagramAppSecret]:[c.appSecret];
  if(!secrets.some(s=>validMetaWebhookSignature(body,signature,s)))throw new MetaApiError(403,'Invalid signature.');
  const allowed=metaAllowedAssets(c);
  if(objectType==='threads'&&c.tokens.threads){
    const state=await MetaApiState.findByPk('credential:threads');
    if(state?.data.valid===true&&state.data.fingerprint===createHash('sha256').update(c.tokens.threads).digest('hex')&&/^\d{1,40}$/.test(String(state.data.subjectId)))allowed.add(String(state.data.subjectId));
  }
  // Signed native events are scoped to this configured app. They do not prove
  // ownership of target_id or authorize that media for subsequent API actions.
  const entries=nativeThreads?[{...payload,id:c.threadsAppId,providerFormat:'threads-native'}]:(payload.entry as Array<Record<string,unknown>>).filter(e=>e&&typeof e==='object'&&allowed.has(String(e.id)));
  await sequelize.transaction(async transaction=>{
    for(const entry of entries){
      const id=createHash('sha256').update(JSON.stringify({object:objectType,entry})).digest('hex');
      await MetaApiWebhookEvent.bulkCreate([{id,assetId:String(entry.id),objectType:objectType.slice(0,32),payloadCipher:encryptSecret(JSON.stringify(entry)),status:'received'}],{ignoreDuplicates:true,transaction});
    }
    if(entries.length)await MetaApiState.upsert({id:'webhook:receipt',data:{receivedAt:new Date().toISOString(),objectType}},{transaction});
    if(entries.some(e=>String(e.id)===c.instagramId)){
      const source=await SocialGallerySource.findByPk(c.instagramId,{transaction,lock:transaction.LOCK.UPDATE});
      if(source)await source.update({state:{...source.state,requestedAt:new Date().toISOString()}},{transaction});
    }
  });return {received:true};
}
export async function listMetaWebhooks(page:number,limit:number){
  if(!Number.isInteger(page)||page<1||page>10000||!Number.isInteger(limit)||limit<1||limit>100)throw new MetaApiError(400,'Invalid pagination.');
  const result=await MetaApiWebhookEvent.findAndCountAll({attributes:{exclude:['payloadCipher']},limit,offset:(page-1)*limit,order:[['createdAt','DESC'],['id','DESC']]});return {items:result.rows,total:result.count};
}
export async function readMetaWebhook(id:string){
  const row=await MetaApiWebhookEvent.findByPk(id);if(!row)throw new MetaApiError(404,'Event not found.');const c=await readMetaApiConfig();return {id:row.id,assetId:row.assetId,objectType:row.objectType,createdAt:row.createdAt,payload:sanitizeMetaValue(JSON.parse(decryptSecret(row.payloadCipher)),metaSecrets(c))};
}
export async function retainMetaWebhooks(){const c=await readMetaApiConfig();await MetaApiWebhookEvent.destroy({where:{createdAt:{[Op.lt]:new Date(Date.now()-c.retentionDays*86400000)}}});}
