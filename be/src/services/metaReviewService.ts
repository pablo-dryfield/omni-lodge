import {Op} from 'sequelize';
import sequelize from '../config/database.js';
import {MetaApiOperation,MetaApiState} from '../models/MetaApi.js';
import type {MetaReviewConfig} from '../config/metaReviewConfig.js';
import {executeMetaOperation,getMetaOperation,prepareMetaOperation} from './metaApiControlService.js';
import {MetaApiError} from './metaApiPolicy.js';
import {decryptSecret} from './configEncryptionService.js';
import {readActorReviewConfig,reconcileReviewChallengesForActor} from './metaReviewBindingService.js';
import {META_REVIEW_ACTIONS,META_REVIEW_TEXT,assertReviewOpen,buildReviewRequest,isReviewMessagingAction,parseReviewInput,restrictReviewResult,reviewActionAvailable,type ReviewResource} from './metaReviewPolicy.js';
const stateKey=(actorId:number)=>`review-operations:${actorId}`;
type Context={id:string;actionId:string;fingerprint:string;baseFingerprint?:string;scope:string};
function contexts(state:MetaApiState|null):Context[]{
  return Array.isArray(state?.data.operations)?state.data.operations.filter((v:any)=>v&&typeof v.id==='string'&&typeof v.actionId==='string'&&typeof v.fingerprint==='string').slice(-200):[];
}
async function operationContext(id:string,actorId:number):Promise<Context>{
  const context=contexts(await MetaApiState.findByPk(stateKey(actorId))).find(v=>v.id===id);
  if(!context||!(await MetaApiOperation.findOne({where:{id,actorId},attributes:['id']})))throw new MetaApiError(404,'Reviewer operation not found.');return context;
}
export async function getReviewOperation(id:string,actorId:number,scope:string,c?:MetaReviewConfig){
  const config=c??await readActorReviewConfig(actorId,scope);assertReviewOpen(config);const context=await operationContext(id,actorId);
  if(context.baseFingerprint!==(config.baseFingerprint??config.fingerprint)||isReviewMessagingAction(context.actionId)&&(context.scope!==scope||context.fingerprint!==config.fingerprint)){const row=await MetaApiOperation.findByPk(id,{attributes:['id','feature','method','status','httpStatus','createdAt']});return {...row?.get({plain:true}),reviewActionId:context.actionId,result:{message:'Content from an earlier review configuration is unavailable.'}};}
  const row=await getMetaOperation(id),result=row.result as {data?:unknown;message?:unknown}|null;
  return {...row,reviewActionId:context.actionId,result:result?{...result,data:restrictReviewResult(context.actionId,result.data,config)}:null};
}
export async function reviewResources(actorId:number,scope:string,c:MetaReviewConfig):Promise<ReviewResource[]>{
  const saved=contexts(await MetaApiState.findByPk(stateKey(actorId))),result=new Map<string,ReviewResource>(),deleted=new Set<string>();
  const rows=saved.length?await MetaApiOperation.findAll({where:{actorId,id:{[Op.in]:saved.map(v=>v.id)},status:'completed'},attributes:['id','method','path','responseCipher']}):[];
  const byId=new Map(rows.map(r=>[r.id,r]));
  const created:Record<string,string>={'page-create':'page-post','page-reply':'page-comment','instagram-prepare':'instagram-container','instagram-publish':'instagram-media','instagram-reply':'instagram-comment','threads-prepare':'threads-container','threads-prepare-reply':'threads-container','threads-publish':'thread','ad-create':'ad-campaign','catalog-create':'catalog-set'};
  const listed:Record<string,string>={'page-posts':'page-post','page-comments':'page-comment','instagram-media':'instagram-media','instagram-comments':'instagram-comment','threads-posts':'thread','threads-replies':'thread-reply','messenger-conversations':'messenger-conversation','instagram-conversations':'instagram-conversation','catalog-products':'catalog-product'};
  for(const item of saved){
    const row=byId.get(item.id);if(!row||item.baseFingerprint!==(c.baseFingerprint??c.fingerprint)||isReviewMessagingAction(item.actionId)&&(item.scope!==scope||item.fingerprint!==c.fingerprint))continue;
    if(row.method==='DELETE'){deleted.add(row.path);continue;}
    if(!created[item.actionId]&&!listed[item.actionId])continue;
    const data=row.responseCipher?restrictReviewResult(item.actionId,JSON.parse(decryptSecret(row.responseCipher)).data,c) as any:null;
    const add=(id:unknown,kind:string,isCreated:boolean)=>{if(typeof id!=='string'||!/^[A-Za-z0-9_-]{1,120}$/.test(id))return;const key=`${kind}:${id}`;result.set(key,{id,kind,created:isCreated||result.get(key)?.created===true});};
    if(created[item.actionId])add(data?.id,created[item.actionId],true);
    if(listed[item.actionId]&&Array.isArray(data?.data))for(const value of data.data)add(item.actionId==='catalog-products'?value?.retailer_id:value?.id,listed[item.actionId],false);
  }
  return [...result.values()].filter(r=>!deleted.has(r.id));
}
export async function getReviewStatus(actorId:number,scope:string){
  await reconcileReviewChallengesForActor(actorId,scope);
  const c=await readActorReviewConfig(actorId,scope);assertReviewOpen(c);
  return {expiresAt:c.expiresAt,testPrefix:META_REVIEW_TEXT,actions:META_REVIEW_ACTIONS.filter(a=>reviewActionAvailable(a,c)),resources:await reviewResources(actorId,scope,c),imageUrl:`${c.publicOrigin}/api/public/meta-review/test.jpg`,testers:{messenger:Boolean(c.facebookTester),instagram:Boolean(c.instagramTester)},testerProofs:{messenger:c.facebookProofId??null,instagram:c.instagramProofId??null}};
}
export async function prepareReviewAction(input:unknown,actorId:number,scope:string){
  const c=await readActorReviewConfig(actorId,scope);assertReviewOpen(c);const v=parseReviewInput(input);
  const request=buildReviewRequest(input,c,await reviewResources(actorId,scope,c));
  const prepared=await prepareMetaOperation(request,actorId);
  await sequelize.transaction(async transaction=>{
    const id=stateKey(actorId);await MetaApiState.bulkCreate([{id,data:{operations:[]}}],{ignoreDuplicates:true,transaction});
    const row=await MetaApiState.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
    if(!row)throw new MetaApiError(409,'Reviewer workspace changed.');
    await row.update({data:{operations:[...contexts(row),{id:prepared.id,actionId:v.actionId,fingerprint:c.fingerprint,baseFingerprint:c.baseFingerprint??c.fingerprint,scope}].slice(-200)}},{transaction});
  });return {...prepared,reviewActionId:v.actionId};
}
export async function executeReviewAction(id:string,digest:string,actorId:number,scope:string,options:Parameters<typeof executeMetaOperation>[3]={}){
  const c=await readActorReviewConfig(actorId,scope);assertReviewOpen(c);const context=await operationContext(id,actorId);
  if(context.fingerprint!==c.fingerprint)throw new MetaApiError(409,'Reviewer configuration changed. Prepare a new request.');
  const pending=await MetaApiOperation.findOne({where:{id,actorId}});
  if(!pending||pending.status!=='prepared'||pending.digest!==digest||pending.expiresAt.getTime()<=Date.now())throw new MetaApiError(409,'The saved reviewer request is expired, changed or already submitted.');
  const action=META_REVIEW_ACTIONS.find(a=>a.id===context.actionId);
  if(!action)throw new MetaApiError(409,'The reviewer workflow changed. Prepare a new request.');
  if(action.method==='POST'&&!['page-restore','threads-restore'].includes(action.id)){
    await sequelize.transaction(async transaction=>{
      const key=`review-write-budget:${actorId}:${new Date().toISOString().slice(0,10)}`;
      await MetaApiState.bulkCreate([{id:key,data:{attempts:[]}}],{ignoreDuplicates:true,transaction});
      const row=await MetaApiState.findByPk(key,{transaction,lock:transaction.LOCK.UPDATE});if(!row)throw new MetaApiError(409,'Review budget changed.');
      const attempts=Array.isArray(row.data.attempts)?row.data.attempts:[];
      if(attempts.includes(id))throw new MetaApiError(409,'This action was already attempted. Inspect its saved history instead of resubmitting.');
      if(attempts.length>=c.dailyWriteLimit)throw new MetaApiError(429,'The daily technical review write limit has been reached. Cleanup is still available.');
      await row.update({data:{attempts:[...attempts,id]}},{transaction});
    });
  }
  // The actual immutable request was constructed server-side. No caller path,
  // recipient, credential, media URL, status or arbitrary JSON reaches execution.
  await executeMetaOperation(id,digest,actorId,options);return getReviewOperation(id,actorId,scope,c);
}
export async function listReviewOperations(actorId:number,scope:string){
  const c=await readActorReviewConfig(actorId,scope);assertReviewOpen(c);const saved=contexts(await MetaApiState.findByPk(stateKey(actorId)));
  const rows=saved.length?await MetaApiOperation.findAll({where:{actorId,id:{[Op.in]:saved.map(v=>v.id)}},attributes:['id','feature','method','status','httpStatus','createdAt','path'],order:[['createdAt','DESC'],['id','DESC']],limit:100}):[];
  return {items:rows.map(r=>{const context=saved.find(v=>v.id===r.id)!;return {id:r.id,feature:r.feature,method:r.method,status:r.status,httpStatus:r.httpStatus,createdAt:r.createdAt,path:isReviewMessagingAction(context.actionId)&&(context.scope!==scope||context.fingerprint!==c.fingerprint)?undefined:r.path,reviewActionId:context.actionId};})};
}
