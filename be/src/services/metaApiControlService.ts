import {createHash,randomUUID} from 'node:crypto';
import {Op,type Transaction} from 'sequelize';
import sequelize from '../config/database.js';
import {readMetaApiConfig,type MetaApiConfig,type MetaTokenKind} from '../config/metaApiConfig.js';
import {META_API_FEATURES,type MetaCredential} from '../config/metaApiFeatures.js';
import {MetaApiOperation,MetaApiResource,MetaApiState} from '../models/MetaApi.js';
import AuditLog from '../models/AuditLog.js';
import {encryptSecret,decryptSecret} from './configEncryptionService.js';
import {MetaApiError,metaRequestDigest,parseMetaRequest,sanitizeMetaValue,type MetaApiRequest} from './metaApiPolicy.js';
import {metaCredential,metaSecrets,performMetaGraphRequest,type MetaTransportResult} from './metaApiTransport.js';

export async function metaAudit(actorId:number|null,action:string,entityId:string,metaJson:Record<string,unknown>,transaction?:Transaction){
  await AuditLog.create({actorId,action:`meta-api.${action}`,entity:'meta-api',entityId,metaJson},{transaction});
}
export function metaAllowedAssets(c:MetaApiConfig):Set<string>{return new Set([...c.allowedAssets,c.pageId,c.instagramId,c.appId,c.threadsAppId,c.instagramAppId].filter(Boolean));}
const credentialFingerprint=(c:MetaApiConfig,credential:MetaCredential)=>createHash('sha256').update(metaCredential(c,credential)).digest('hex');
const executionFingerprint=(c:MetaApiConfig,r:MetaApiRequest)=>{
  const host=META_API_FEATURES.find(f=>f.id===r.feature)!.host;
  return createHash('sha256').update(JSON.stringify({credential:credentialFingerprint(c,r.credential),host,version:host==='threads'?c.threadsVersion:c.version,
    endpoint:host==='mcp'?c.mcpEndpoint:null,app:host==='facebook'&&r.credential!=='instagram'?[c.appId,c.appSecret]:null})).digest('hex');
};
export async function assertMetaScope(c:MetaApiConfig,r:MetaApiRequest):Promise<void>{
  metaCredential(c,r.credential);const feature=META_API_FEATURES.find(f=>f.id===r.feature)!;
  if(r.method!=='GET'&&!c.writesEnabled)throw new MetaApiError(409,'Enable confirmed Meta API writes in Control Panel before preparing this action.','writes_disabled');
  const root=r.path.split('/')[0],allowed=metaAllowedAssets(c);
  if(r.feature==='embeds')return;
  if(r.assetId==='me'){
    if(!['threads','instagram','fundraisers','app-ads'].includes(r.feature))throw new MetaApiError(403,'Choose an authorized asset for this request.');
  }else if(!allowed.has(r.assetId))throw new MetaApiError(403,'This parent asset is not enabled for OmniLodge API controls.');
  if(feature.host==='mcp'){
    if(r.method!=='GET'){
      const args=JSON.stringify(r.body.arguments);const numeric=r.assetId.replace(/^act_/,'');
      if(!args.includes(`"${r.assetId}"`)&&!args.includes(`"${numeric}"`))throw new MetaApiError(400,'Include the selected parent asset ID in the MCP tool arguments.');
      const targetKeys=/^(?:(?:ad_)?account|business|page|instagram_account|ig_user|catalog|dataset|pixel|campaign|adset|ad_set|ad|product|form|app)_ids?$/;
      const ids=new Set<string>();const visit=(v:unknown)=>{if(!v||typeof v!=='object')return;for(const [key,value] of Object.entries(v)){
        const normalized=key.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();if(targetKeys.test(normalized))for(const id of Array.isArray(value)?value:[value]){
          if(typeof id!=='string'&&!Number.isSafeInteger(id))throw new MetaApiError(400,'Use explicit target IDs in MCP arguments.');const text=String(id);if(!/^(?:act_)?\d{1,40}$/.test(text))throw new MetaApiError(400,'Invalid MCP target ID.');ids.add(text);
        }else visit(value);
      }};visit(r.body.arguments);if(ids.size>200)throw new MetaApiError(400,'Too many MCP targets.');
      const enabled=new Set([...allowed].map(id=>id.replace(/^act_/,'')));const children=await MetaApiResource.findAll({where:{host:{[Op.in]:['facebook','mcp']},assetId:r.assetId,resourceId:{[Op.in]:[...ids]},seenAt:{[Op.gt]:new Date(Date.now()-30*86400000)}}});
      const discovered=new Set(children.map(row=>row.resourceId));if([...ids].some(id=>!enabled.has(id.replace(/^act_/,''))&&!discovered.has(id)))throw new MetaApiError(403,'Enable or discover every target asset/resource before invoking this MCP tool.');
    }
    return;
  }
  if(root!==r.assetId&&root!=='me'&&!(c.pageId&&root.startsWith(`${c.pageId}_`))){
    const linked=await MetaApiResource.findOne({where:{host:feature.host,assetId:r.assetId,resourceId:root,seenAt:{[Op.gt]:new Date(Date.now()-30*86400000)}}});
    if(!linked)throw new MetaApiError(403,'Discover this resource from an authorized parent first. Arbitrary resource IDs cannot be targeted.');
  }
  if(root==='me'&&r.assetId!=='me'&&r.credential!=='page')throw new MetaApiError(403,'Use an explicit authorized asset or the matching account scope.');
  const payload=JSON.stringify(r);
  if(metaSecrets(c).some(s=>payload.includes(s)))throw new MetaApiError(400,'Remove credentials from the request content.');
  if(r.presetId){
    const preset=feature.presets.find(p=>p.id===r.presetId)!;
    if(r.method!==preset.method)throw new MetaApiError(400,'The selected preset does not match this method.');
    const health=await MetaApiState.findByPk(`credential:${r.credential}`);const granted=health?.data.scopes;
    const needed=r.credential==='instagram'?preset.scopes?.map(s=>s==='instagram_manage_insights'?'instagram_business_manage_insights':s.replace(/^instagram_/,'instagram_business_')):preset.scopes;
    if(health?.data.fingerprint===credentialFingerprint(c,r.credential)&&Array.isArray(granted)&&needed?.some(s=>!granted.includes(s)))throw new MetaApiError(409,'This action needs additional Meta permissions or App Review. Reauthorize only after Meta enables the required permissions.','permission_required');
  }
}
function operationSummary(row:MetaApiOperation){return {id:row.id,actorId:row.actorId,feature:row.feature,credential:row.credential,method:row.method,path:row.path,assetId:row.assetId,digest:row.digest,status:row.status,httpStatus:row.httpStatus,errorCode:row.errorCode,
  createdAt:row.createdAt.toISOString(),expiresAt:row.expiresAt.toISOString(),executedAt:row.executedAt?.toISOString()??null,completedAt:row.completedAt?.toISOString()??null,reviewedAt:row.reviewedAt?.toISOString()??null,reviewReason:row.reviewReason};}
export async function prepareMetaOperation(input:unknown,actorId:number){
  const request=parseMetaRequest(input),c=await readMetaApiConfig();await assertMetaScope(c,request);
  const digest=metaRequestDigest(request);
  if(request.method!=='GET'&&await MetaApiOperation.findOne({where:{digest,status:{[Op.in]:['running','uncertain']},reviewedAt:null}}))throw new MetaApiError(409,'A matching action is running or has an uncertain outcome. Resolve it in operation history before preparing another.','unresolved_operation');
  const row=await sequelize.transaction(async transaction=>{
    const operation=await MetaApiOperation.create({id:randomUUID(),actorId,feature:request.feature,credential:request.credential,method:request.method,path:request.path,assetId:request.assetId,digest,status:'prepared',
      requestCipher:encryptSecret(JSON.stringify({request,credentialFingerprint:credentialFingerprint(c,request.credential),executionFingerprint:executionFingerprint(c,request)})),expiresAt:new Date(Date.now()+10*60000)},{transaction});
    await metaAudit(actorId,'prepared',operation.id,{feature:request.feature,method:request.method,path:request.path,assetId:request.assetId,digest,reason:request.reason},transaction);return operation;
  });
  return {...operationSummary(row),request:sanitizeMetaValue(request,metaSecrets(c)),requiresConfirmation:request.method!=='GET'};
}
async function registerResources(r:MetaApiRequest,data:unknown,transaction:Transaction){
  if(!data||typeof data!=='object')return;const object=data as Record<string,unknown>;
  const list=Array.isArray(object.data)?object.data.slice(0,1000):typeof object.id==='string'?[object]:[];
  const ids=[...new Set(list.map(v=>v&&typeof v==='object'?(v as Record<string,unknown>).id:null).filter((v):v is string=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(v)))];
  if(ids.length)await MetaApiResource.bulkCreate(ids.map(resourceId=>({host:META_API_FEATURES.find(f=>f.id===r.feature)!.host,assetId:r.assetId,resourceId,seenAt:new Date()})),{transaction,updateOnDuplicate:['seenAt','updatedAt']});
}
export async function executeMetaOperation(id:string,digest:string,actorId:number,options:{fetchImpl?:typeof fetch}={}){
  const c=await readMetaApiConfig();let request:MetaApiRequest;
  const claimed=await sequelize.transaction(async transaction=>{
    const row=await MetaApiOperation.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});
    if(!row||row.actorId!==actorId)throw new MetaApiError(404,'Operation not found.');
    if(row.status!=='prepared')throw new MetaApiError(409,'This operation has already been submitted. Inspect its saved outcome instead of resubmitting.');
    if(row.expiresAt.getTime()<=Date.now())throw new MetaApiError(409,'This preview expired. Prepare a new request.');
    if(row.digest!==digest)throw new MetaApiError(409,'Request confirmation does not match the preview.');
    if(row.method!=='GET'){
      await sequelize.query('SELECT pg_advisory_xact_lock(hashtextextended(:digest,0))',{transaction,replacements:{digest:row.digest}});
      const newer=await MetaApiOperation.findOne({where:{id:{[Op.ne]:row.id},digest:row.digest,[Op.or]:[
        {status:{[Op.in]:['running','uncertain']},reviewedAt:null},
        {status:'completed',executedAt:{[Op.gte]:row.createdAt}},
      ]},transaction});
      if(newer)throw new MetaApiError(409,'This effect was already submitted after this preview was created. Inspect history before preparing a new request.','duplicate_submission');
    }
    const payload=JSON.parse(decryptSecret(row.requestCipher));request=parseMetaRequest(payload.request);
    if(payload.credentialFingerprint!==credentialFingerprint(c,request.credential)||payload.executionFingerprint!==executionFingerprint(c,request)||metaRequestDigest(request)!==row.digest)throw new MetaApiError(409,'The connection, API configuration or request changed. Prepare it again.');
    await assertMetaScope(c,request);
    await row.update({status:'running',executedAt:new Date()},{transaction});await metaAudit(actorId,'submitted',id,{digest,method:request.method,path:request.path},transaction);return row;
  });
  // There are deliberately no transport retries for external write operations.
  let result:MetaTransportResult;
  try{result=await performMetaGraphRequest(c,request!,options.fetchImpl);}catch{result={httpStatus:null,data:null,errorCode:'execution',message:'Execution failed. Inspect the saved outcome.',uncertain:request!.method!=='GET'};}
  await sequelize.transaction(async transaction=>{
    const row=await MetaApiOperation.findByPk(claimed.id,{transaction,lock:transaction.LOCK.UPDATE});if(!row||row.status!=='running')throw new MetaApiError(409,'Operation state changed.');
    const status=result.uncertain?'uncertain':result.errorCode?'failed':'completed';
    await row.update({status,httpStatus:result.httpStatus,errorCode:result.errorCode,responseCipher:encryptSecret(JSON.stringify({data:result.data,message:result.message})),completedAt:new Date()},{transaction});
    if(status==='completed')await registerResources(request!,result.data,transaction);
    await metaAudit(actorId,status,id,{httpStatus:result.httpStatus,errorCode:result.errorCode},transaction);
  });
  return getMetaOperation(claimed.id);
}
export async function getMetaOperation(id:string){
  const row=await MetaApiOperation.findByPk(id);if(!row)throw new MetaApiError(404,'Operation not found.');const c=await readMetaApiConfig();
  const request=JSON.parse(decryptSecret(row.requestCipher)).request;
  const result=row.responseCipher?JSON.parse(decryptSecret(row.responseCipher)):null;
  return {...operationSummary(row),request:sanitizeMetaValue(request,metaSecrets(c)),result:sanitizeMetaValue(result,metaSecrets(c))};
}
export async function listMetaOperations(params:{page:number;limit:number;feature?:string;status?:string;search?:string;direction?:string}){
  if(!Number.isInteger(params.page)||params.page<1||params.page>10000||!Number.isInteger(params.limit)||params.limit<1||params.limit>100)throw new MetaApiError(400,'Invalid history pagination.');
  const where:Record<string,unknown>={};if(params.feature)where.feature=params.feature;if(params.status)where.status=params.status;
  if(params.search)where.path={[Op.iLike]:`%${params.search.slice(0,200).replace(/[\\%_]/g,'\\$&')}%`};
  const result=await MetaApiOperation.findAndCountAll({where,attributes:{exclude:['requestCipher','responseCipher']},order:[['createdAt',params.direction==='asc'?'ASC':'DESC'],['id','DESC']],limit:params.limit,offset:(params.page-1)*params.limit});
  return {items:result.rows.map(operationSummary),total:result.count};
}
export async function reviewUncertainMetaOperation(id:string,reason:string,actorId:number){
  if(typeof reason!=='string'||!reason.trim()||reason.length>500)throw new MetaApiError(400,'Record how the external outcome was verified.');
  await sequelize.transaction(async transaction=>{
    const row=await MetaApiOperation.findByPk(id,{transaction,lock:transaction.LOCK.UPDATE});if(!row)throw new MetaApiError(404,'Operation not found.');
    if(!['uncertain','running'].includes(row.status)||row.status==='running'&&Date.now()-(row.executedAt?.getTime()??Date.now())<120000)throw new MetaApiError(409,'Only uncertain or abandoned operations can be reviewed.');
    await row.update({status:'uncertain',reviewedAt:new Date(),reviewedBy:actorId,reviewReason:reason.trim()},{transaction});
    await metaAudit(actorId,'outcome-reviewed',id,{reason:reason.trim()},transaction);
  });return getMetaOperation(id);
}
export async function getMetaControlStatus(){
  const c=await readMetaApiConfig();const states=await MetaApiState.findAll({where:{id:{[Op.like]:'credential:%'}}});const health=Object.fromEntries(states.map(s=>{
    const kind=s.id.slice(11) as MetaTokenKind;const {fingerprint,...visible}=s.data;
    if(!c.tokens[kind]||fingerprint!==credentialFingerprint(c,kind))return [kind,null];
    const expired=[visible.expiresAt,visible.dataAccessExpiresAt].some(v=>typeof v==='string'&&Date.parse(v)<=Date.now());
    return [kind,{...visible,...(expired?{valid:false,errorCode:'expired'}:{})}];
  }));
  return {appId:c.appId||null,pageId:c.pageId||null,instagramId:c.instagramId||null,threadsAppId:c.threadsAppId||null,writesEnabled:c.writesEnabled,version:c.version,threadsVersion:c.threadsVersion,
    credentials:Object.fromEntries(Object.entries(c.tokens).map(([k,v])=>[k,{configured:Boolean(v),health:health[k]??null}])),appConfigured:Boolean(c.appId&&c.appSecret),
    allowedAssets:[...metaAllowedAssets(c)],oauthConfigured:Boolean(c.redirectUri&&c.appId&&c.appSecret),features:META_API_FEATURES,
    scopes:c.facebookScopes,threadsScopes:c.threadsScopes};
}
export async function retainMetaOperationHistory():Promise<void>{
  const c=await readMetaApiConfig();const cutoff=new Date(Date.now()-c.retentionDays*86400000);
  await MetaApiOperation.destroy({where:{createdAt:{[Op.lt]:cutoff},[Op.or]:[{status:{[Op.in]:['prepared','expired','completed','failed']}},{status:'uncertain',reviewedAt:{[Op.ne]:null}}]}});
  await MetaApiResource.destroy({where:{seenAt:{[Op.lt]:cutoff}}});
}
