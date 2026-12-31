import {createHash,randomUUID} from 'node:crypto';
import {Op,type Transaction} from 'sequelize';
import sequelize from '../config/database.js';
import {readMetaApiConfig,type MetaApiConfig,type MetaTokenKind} from '../config/metaApiConfig.js';
import {META_API_FEATURES,type MetaCredential} from '../config/metaApiFeatures.js';
import {metaPermissionsForCredential,metaResourceHost} from '../config/metaApiPermissions.js';
import {MetaApiOperation,MetaApiResource,MetaApiState} from '../models/MetaApi.js';
import AuditLog from '../models/AuditLog.js';
import {encryptSecret,decryptSecret} from './configEncryptionService.js';
import {MetaApiError,metaRequestDigest,metaRequestEffectHost,parseMetaRequest,sanitizeMetaValue,type MetaApiRequest} from './metaApiPolicy.js';
import {metaCredential,metaSecrets,performMetaGraphRequest,type MetaTransportResult} from './metaApiTransport.js';
import {assertMetaEligibility,metaFeatureAvailability} from './metaApiEligibility.js';
import {buildMetaWorkflow,getMetaWorkflows} from './metaApiWorkflows.js';
import {metaEmbedPresentation} from './metaApiEmbedPresentation.js';
import {validateReelUploadBody,assertReelFileBinding,type MetaReelFile} from './metaReelUpload.js';
import {facebookReelPostId} from './facebookReelLifecycle.js';
import {resultDigest} from './mcp/canonicalJson.js';
import type {VerifiedMcpWriteContext} from './mcp/delegation.js';
import {lockMcpApprovedAttempt,beginMcpBusinessMutation,recordMcpBusinessReceipt} from './mcp/businessReceipts.js';
import {bindMcpProviderAttempt,lockMcpProviderCompletion,recordMcpProviderOutcome,metaProviderOutcomeState} from './mcp/providerJournal.js';
import {lockInteractiveAccountAuthority,type InteractiveAccountAuthority} from './accountMutationAuthority.js';

export async function metaAudit(actorId:number|null,action:string,entityId:string,metaJson:Record<string,unknown>,transaction?:Transaction){
  await AuditLog.create({actorId,action:`meta-api.${action}`,entity:'meta-api',entityId,metaJson},{transaction});
}
export function metaAllowedAssets(c:MetaApiConfig):Set<string>{return new Set([...c.allowedAssets,c.pageId,c.instagramId,c.appId,c.threadsAppId,c.instagramAppId,c.eligibility?.promotedAppId,...(c.eligibility?.audiencePropertyIds??[])].filter((v):v is string=>Boolean(v)));}
const credentialFingerprint=(c:MetaApiConfig,credential:MetaCredential)=>createHash('sha256').update(metaCredential(c,credential)).digest('hex');
const executionFingerprint=(c:MetaApiConfig,r:MetaApiRequest)=>{
  const host=metaRequestEffectHost(r);
  return createHash('sha256').update(JSON.stringify({credential:credentialFingerprint(c,r.credential),host,version:host==='threads'||r.path==='threads_oembed'?c.threadsVersion:c.version,
    endpoint:host==='mcp'?c.mcpEndpoint:null,app:host==='facebook'&&!['instagram','public'].includes(r.credential)?[c.appId,c.appSecret]:null})).digest('hex');
};
export async function assertMetaScope(c:MetaApiConfig,r:MetaApiRequest,transaction?:Transaction):Promise<void>{
  assertMetaEligibility(c,r);
  metaCredential(c,r.credential);const feature=META_API_FEATURES.find(f=>f.id===r.feature)!;
  const resourceHost=metaResourceHost(r);
  if(r.method!=='GET'&&!c.writesEnabled)throw new MetaApiError(409,'Enable confirmed Meta API writes in Control Panel before preparing this action.','writes_disabled');
  const root=r.path.split('/')[0],allowed=metaAllowedAssets(c);
  if(r.feature==='embeds')return;
  if(r.assetId==='me'){
    if(!['threads','instagram','fundraisers','app-ads'].includes(r.feature))throw new MetaApiError(403,'Choose an authorized asset for this request.');
  }else if(!allowed.has(r.assetId))throw new MetaApiError(403,'This parent asset is not enabled for OmniLodge API controls.');
  if(feature.host==='mcp'){
    if(r.method!=='GET'){
      const args=JSON.stringify(r.body.arguments);const numeric=r.assetId.replace(/^act_/,'');
      const catalog=await MetaApiState.findByPk(`mcp-tools:${credentialFingerprint(c,r.credential)}`,{transaction});
      const tools=Array.isArray(catalog?.data.tools)?catalog.data.tools:[];
      const selected=tools.find((tool:any)=>tool.name===r.body.name);
      if(!selected||Date.now()-Date.parse(String(catalog?.data.checkedAt))>86400000)throw new MetaApiError(409,'Discover the official MCP tool definitions with this connection before invoking a tool.');
      const properties=selected.inputSchema?.properties??{},required=selected.inputSchema?.required??[];
      const argumentsObject=r.body.arguments as Record<string,unknown>;
      if(required.some((key:string)=>argumentsObject[key]===undefined))throw new MetaApiError(400,'Fill every required official tool argument.');
      if(selected.inputSchema?.additionalProperties===false&&Object.keys(argumentsObject).some(key=>!(key in properties)))throw new MetaApiError(400,'Unknown official tool argument.');
      // Only a provider-declared, no-argument read can omit the selected parent.
      const noArgumentRead=selected.annotations?.readOnlyHint===true&&Object.keys(argumentsObject).length===0&&required.length===0;
      if(!noArgumentRead&&!args.includes(`"${r.assetId}"`)&&!args.includes(`"${numeric}"`))throw new MetaApiError(400,'Include the selected parent asset ID in the MCP tool arguments.');
      const targetKeys=/^(?:(?:ad_)?account|business|page|instagram_account|ig_user|catalog|dataset|pixel|campaign|adset|ad_set|ad|product|form|app)_ids?$/;
      const ids=new Set<string>();const visit=(v:unknown)=>{if(!v||typeof v!=='object')return;for(const [key,value] of Object.entries(v)){
        const normalized=key.replace(/([a-z])([A-Z])/g,'$1_$2').toLowerCase();if(targetKeys.test(normalized))for(const id of Array.isArray(value)?value:[value]){
          if(typeof id!=='string'&&!Number.isSafeInteger(id))throw new MetaApiError(400,'Use explicit target IDs in MCP arguments.');const text=String(id);if(!/^(?:act_)?\d{1,40}$/.test(text))throw new MetaApiError(400,'Invalid MCP target ID.');ids.add(text);
        }else visit(value);
      }};visit(r.body.arguments);if(ids.size>200)throw new MetaApiError(400,'Too many MCP targets.');
      const enabled=new Set([...allowed].map(id=>id.replace(/^act_/,'')));const children=await MetaApiResource.findAll({where:{host:{[Op.in]:['facebook','mcp']},assetId:r.assetId,resourceId:{[Op.in]:[...ids]},seenAt:{[Op.gt]:new Date(Date.now()-30*86400000)}},transaction});
      const discovered=new Set(children.map(row=>row.resourceId));if([...ids].some(id=>!enabled.has(id.replace(/^act_/,''))&&!discovered.has(id)))throw new MetaApiError(403,'Enable or discover every target asset/resource before invoking this MCP tool.');
    }
    return;
  }
  const accountLookup=r.feature==='threads'&&r.credential==='threads'&&r.assetId==='me'&&r.method==='GET'&&['keyword_search','profile_lookup'].includes(r.path);
  const linkedInstagramInbox=r.feature==='instagram'&&r.credential==='page'&&r.assetId===c.instagramId&&r.method==='GET'&&r.path===`${c.pageId}/conversations`&&r.query.platform==='instagram';
  const linkedInstagramSend=r.feature==='instagram'&&r.credential==='page'&&r.assetId===c.instagramId&&r.method==='POST'&&r.path===`${c.pageId}/messages`&&r.body.platform==='instagram';
  if(!accountLookup&&!linkedInstagramInbox&&!linkedInstagramSend&&root!==r.assetId&&root!=='me'&&!(c.pageId&&root.startsWith(`${c.pageId}_`))){
    const linked=await MetaApiResource.findOne({where:{host:resourceHost,assetId:r.assetId,resourceId:root,seenAt:{[Op.gt]:new Date(Date.now()-30*86400000)}},transaction});
    if(!linked)throw new MetaApiError(403,'Discover this resource from an authorized parent first. Arbitrary resource IDs cannot be targeted.');
  }
  if(root==='me'&&r.assetId!=='me'&&r.credential!=='page')throw new MetaApiError(403,'Use an explicit authorized asset or the matching account scope.');
  if(r.method!=='GET'){
    const references=new Set<string>();
    const targetKeys=new Set(['campaign_id','adset_id','ad_id','creative_id','application_id','page_id','catalog_id','product_catalog_id','pixel_id','creation_id','form_id','reply_to_id','video_id','media_fbid']);
    const visit=(value:unknown,parent='')=>{if(!value||typeof value!=='object')return;for(const [key,child] of Object.entries(value)){
      if(targetKeys.has(key)||parent==='recipient'&&key==='id'||key==='children'){
        for(const id of Array.isArray(child)?child:[child]){if(typeof id!=='string'||!/^(?:act_)?\d{1,40}$/.test(id))throw new MetaApiError(400,'Use explicit Meta target IDs.');references.add(id);}
      }else visit(child,key);
    }};visit(r.body);
    const enabled=new Set([...allowed].map(id=>id.replace(/^act_/,''))),unknown=[...references].filter(id=>!enabled.has(id.replace(/^act_/,'')));
    if(unknown.length){const rows=await MetaApiResource.findAll({where:{host:resourceHost,assetId:r.assetId,resourceId:{[Op.in]:unknown},seenAt:{[Op.gt]:new Date(Date.now()-30*86400000)}},transaction});
      const discovered=new Set(rows.map(row=>row.resourceId));if(unknown.some(id=>!discovered.has(id)))throw new MetaApiError(403,'Discover every referenced resource from this authorized parent first.');}
  }
  if(r.presetId==='upload-reel-file'){
    if(r.feature!=='pages'||r.credential!=='page'||r.method!=='POST'||!/^\d{1,40}\/upload$/.test(r.path)||r.assetId!==c.pageId||Object.keys(r.query).length)throw new MetaApiError(400,'Use the owned Page Reel upload workflow.');
    validateReelUploadBody(r.body);
  }
  const payload=JSON.stringify(r);
  if(metaSecrets(c).some(s=>payload.includes(s)))throw new MetaApiError(400,'Remove credentials from the request content.');
  if(r.presetId){
    const preset=feature.presets.find(p=>p.id===r.presetId)!;
    if(r.method!==preset.method)throw new MetaApiError(400,'The selected preset does not match this method.');
    const health=await MetaApiState.findByPk(`credential:${r.credential}`,{transaction});const granted=health?.data.scopes;
    const required=[...feature.scopes,...(preset.scopes??[])];
    const needed=metaPermissionsForCredential(required,r.credential);
    if(!needed)throw new MetaApiError(409,'This action requires the Facebook-linked Instagram connection and its permissions. Select Page or User instead of direct Instagram Login.','connection_required');
    if(health?.data.fingerprint===credentialFingerprint(c,r.credential)&&Array.isArray(granted)&&needed?.some(s=>!granted.includes(s)))throw new MetaApiError(409,'This action needs additional Meta permissions or App Review. Reauthorize only after Meta enables the required permissions.','permission_required');
  }
}
function operationSummary(row:MetaApiOperation){return {id:row.id,actorId:row.actorId,feature:row.feature,credential:row.credential,method:row.method,path:row.path,assetId:row.assetId,digest:row.digest,status:row.status,httpStatus:row.httpStatus,errorCode:row.errorCode,
  createdAt:row.createdAt.toISOString(),expiresAt:row.expiresAt.toISOString(),executedAt:row.executedAt?.toISOString()??null,completedAt:row.completedAt?.toISOString()??null,reviewedAt:row.reviewedAt?.toISOString()??null,reviewReason:row.reviewReason};}
async function validatePreparation(request:MetaApiRequest,c:MetaApiConfig,transaction?:Transaction){
  await assertMetaScope(c,request,transaction);
  const digest=metaRequestDigest(request);
  if(request.method!=='GET'&&await MetaApiOperation.findOne({where:{digest,status:{[Op.in]:['running','uncertain']},reviewedAt:null},transaction}))throw new MetaApiError(409,'A matching action is running or has an uncertain outcome. Resolve it in operation history before preparing another.','unresolved_operation');
}
async function storePreparation(request:MetaApiRequest,c:MetaApiConfig,actorId:number,transaction:Transaction,id:string=randomUUID()){
    const digest=metaRequestDigest(request);
    const operation=await MetaApiOperation.create({id,actorId,feature:request.feature,credential:request.credential,method:request.method,path:request.path,assetId:request.assetId,digest,status:'prepared',
      requestCipher:encryptSecret(JSON.stringify({request,credentialFingerprint:credentialFingerprint(c,request.credential),executionFingerprint:executionFingerprint(c,request)})),expiresAt:new Date(Date.now()+10*60000)},{transaction});
    await metaAudit(actorId,'prepared',operation.id,{feature:request.feature,method:request.method,path:request.path,assetId:request.assetId,digest,reason:request.reason},transaction);
    return {...operationSummary(operation),request:sanitizeMetaValue(request,metaSecrets(c)),requiresConfirmation:request.method!=='GET'};
}
const preparationSource=(c:MetaApiConfig,r:MetaApiRequest)=>resultDigest({request:metaRequestDigest(r),connection:executionFingerprint(c,r),allowedAssets:[...metaAllowedAssets(c)].sort(),writesEnabled:c.writesEnabled});
type ReviewedPreparation={context?:VerifiedMcpWriteContext;authority?:InteractiveAccountAuthority['authority'];draftId?:string;expectedSourceDigest?:string};
async function prepareReviewed(actorId:number,options:ReviewedPreparation,build:(c:MetaApiConfig,t:Transaction)=>Promise<MetaApiRequest>){
  if(!options.context||!options.draftId||!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(options.draftId))throw new MetaApiError(400,'Use a stable UUID draft ID with the approved application operation.');
  return sequelize.transaction(async transaction=>{
    await beginMcpBusinessMutation(options.context!,transaction);
    if(!options.authority||!['admin','owner'].includes(options.authority.roleSlug??'')||options.authority.productTypeIds!==null)throw new MetaApiError(403,'Current company-wide Meta administrator access is required.');
    await lockInteractiveAccountAuthority({actorId,scopes:null,authority:options.authority},transaction,options.context);
    const c=await readMetaApiConfig(),request=await build(c,transaction);
    if(preparationSource(c,request)!==options.expectedSourceDigest)throw new MetaApiError(409,'The request, connection or allowed asset policy changed. Review it again.');
    const result=await storePreparation(request,c,actorId,transaction,options.draftId!.toLowerCase());
    await recordMcpBusinessReceipt(options.context!,{status:201,data:result},transaction);return result;
  });
}
export async function previewMetaPreparation(input:unknown,draftId:string,workflow=false){
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(draftId))throw new MetaApiError(400,'Choose a stable UUID draft ID.');
  if(await MetaApiOperation.findByPk(draftId.toLowerCase()))throw new MetaApiError(409,'This draft already exists. Recover the previous application operation instead of recreating it.');
  const c=await readMetaApiConfig(),request=workflow?await validateWorkflow(input,c):parseMetaRequest(input);
  await validatePreparation(request,c);
  if(resultDigest(request)!==resultDigest(sanitizeMetaValue(request,metaSecrets(c))))throw new MetaApiError(400,'Remove protected credentials or masked values from the request before reviewing it.');
  return {draftId:draftId.toLowerCase(),digest:metaRequestDigest(request),request:sanitizeMetaValue(request,metaSecrets(c)),sourceDigest:preparationSource(c,request),requiresConfirmation:request.method!=='GET'};
}
export async function prepareMetaOperation(input:unknown,actorId:number,options:ReviewedPreparation={}){
  if(options.context)return prepareReviewed(actorId,options,async(c,t)=>{const request=parseMetaRequest(input);await validatePreparation(request,c,t);return request;});
  const request=parseMetaRequest(input),c=await readMetaApiConfig();await validatePreparation(request,c);
  return sequelize.transaction(transaction=>storePreparation(request,c,actorId,transaction));
}
export async function listMetaResources(featureId:string,assetId:string,credential?:string){
  const c=await readMetaApiConfig(),feature=META_API_FEATURES.find(f=>f.id===featureId);
  if(!feature||!metaAllowedAssets(c).has(assetId)&&!(assetId==='me'&&['threads','instagram','fundraisers','app-ads'].includes(feature.id)))throw new MetaApiError(403,'Choose an authorized parent asset.');
  const kind=credential??feature.credential;if(!['user','page','system','instagram','threads','app','public'].includes(kind))throw new MetaApiError(400,'Choose an available connection.');
  const rows=await MetaApiResource.findAll({where:{host:metaResourceHost({feature:feature.id,credential:kind as MetaCredential}),assetId,seenAt:{[Op.gt]:new Date(Date.now()-30*86400000)}},order:[['seenAt','DESC'],['resourceId','ASC']],limit:500});
  return {items:rows.map(row=>({id:row.resourceId,seenAt:row.seenAt.toISOString()}))};
}
async function validateWorkflow(input:unknown,c:MetaApiConfig,transaction?:Transaction){
  const built=buildMetaWorkflow(input);await assertMetaScope(c,built.request,transaction);
  const allowed=new Set([...metaAllowedAssets(c)].map(id=>id.replace(/^act_/,'')));
  const needed=built.references.filter(id=>!allowed.has(id.replace(/^act_/,'')));
  if(needed.length){
    const host=metaResourceHost(built.request);
    const rows=await MetaApiResource.findAll({where:{host,assetId:built.request.assetId,resourceId:{[Op.in]:needed},seenAt:{[Op.gt]:new Date(Date.now()-30*86400000)}},transaction,...(transaction?{lock:transaction.LOCK.SHARE}:{})});
    const discovered=new Set(rows.map(row=>row.resourceId));
    if(needed.some(id=>!discovered.has(id)))throw new MetaApiError(403,'Browse this parent first and select its returned resource IDs. References to undiscovered or other accounts are not allowed.');
  }
  return built.request;
}
export async function prepareMetaWorkflow(input:unknown,actorId:number,options:ReviewedPreparation={}){
  if(options.context)return prepareReviewed(actorId,options,async(c,t)=>{const request=await validateWorkflow(input,c,t);await validatePreparation(request,c,t);return request;});
  const c=await readMetaApiConfig(),request=await validateWorkflow(input,c);return prepareMetaOperation(request,actorId);
}
async function registerResources(r:MetaApiRequest,data:unknown,transaction:Transaction){
  const found=new Set<string>();let visited=0;
  const visit=(value:unknown,depth=0)=>{if(!value||typeof value!=='object'||depth>8||++visited>10000||found.size>=1000)return;
    if(Array.isArray(value)){for(const entry of value)visit(entry,depth+1);return;}
    const object=value as Record<string,unknown>;
    if(typeof object.id==='string'&&/^[A-Za-z0-9_-]{1,120}$/.test(object.id))found.add(object.id);
    for(const child of Object.values(object))visit(child,depth+1);
  };visit(data);
  if(r.feature==='ads-mcp'&&data&&typeof data==='object'){
    const result=data as Record<string,any>;
    for(const block of result.content??[])if(typeof block.text==='string'&&block.text.length<=60000){try{visit(JSON.parse(block.text));}catch{/* Tool text is not necessarily JSON. */}}
    if(r.method==='GET'&&Array.isArray(result.tools)){
      const key=`mcp-tools:${credentialFingerprint(await readMetaApiConfig(),r.credential)}`;
      const previous=r.query.cursor?(await MetaApiState.findByPk(key,{transaction}))?.data.tools:[];
      const tools=[...new Map([...(Array.isArray(previous)?previous:[]),...result.tools].filter(t=>t&&typeof t.name==='string').map(t=>[t.name,t])).values()].slice(0,1000);
      await MetaApiState.upsert({id:key,data:{tools,checkedAt:new Date().toISOString()}},{transaction});
    }
  }
  if(r.feature==='pages'&&r.credential==='page'&&r.presetId==='start-reel'&&r.path===`${r.assetId}/video_reels`&&r.body.upload_phase==='start'&&data&&typeof data==='object'){
    const id=(data as Record<string,unknown>).video_id;if(typeof id==='string'&&/^\d{1,40}$/.test(id))found.add(id);
  }
  if(r.feature==='pages'&&r.credential==='page'&&r.presetId==='finish-reel'&&r.path===`${r.assetId}/video_reels`&&r.body.upload_phase==='finish'&&data&&typeof data==='object'){
    const id=facebookReelPostId(r.assetId,(data as Record<string,unknown>).post_id);if(id)found.add(id);
  }
  const ids=[...found];
  if(ids.length)await MetaApiResource.bulkCreate(ids.map(resourceId=>({host:metaResourceHost(r),assetId:r.assetId,resourceId,seenAt:new Date()})),{transaction,updateOnDuplicate:['seenAt','updatedAt']});
}
function executionSource(row:MetaApiOperation,c:MetaApiConfig,r:MetaApiRequest){
  return resultDigest({operation:operationSummary(row),request:metaRequestDigest(r),connection:executionFingerprint(c,r),allowedAssets:[...metaAllowedAssets(c)].sort(),writesEnabled:c.writesEnabled});
}
export async function previewMetaExecution(id:string,digest:string,actorId:number){
  const row=await MetaApiOperation.findByPk(id),c=await readMetaApiConfig();
  if(!row||row.actorId!==actorId)throw new MetaApiError(404,'Operation not found.');
  if(row.status!=='prepared'||row.expiresAt.getTime()<=Date.now()||row.digest!==digest)throw new MetaApiError(409,'Choose the exact unexpired prepared native operation.');
  const payload=JSON.parse(decryptSecret(row.requestCipher)),request=parseMetaRequest(payload.request);
  if(payload.credentialFingerprint!==credentialFingerprint(c,request.credential)||payload.executionFingerprint!==executionFingerprint(c,request)||metaRequestDigest(request)!==row.digest)throw new MetaApiError(409,'The connection, API configuration or request changed. Prepare it again.');
  await assertMetaScope(c,request);
  if(request.method!=='GET'&&await MetaApiOperation.findOne({where:{id:{[Op.ne]:row.id},digest:row.digest,[Op.or]:[
    {status:{[Op.in]:['running','uncertain']},reviewedAt:null},{status:'completed',executedAt:{[Op.gte]:row.createdAt}},
  ]}}))throw new MetaApiError(409,'This effect has already been submitted or remains uncertain. Inspect native history without retrying.');
  return {operation:await getMetaOperation(id,{config:c}),sourceDigest:executionSource(row,c,request)};
}
export async function executeMetaOperation(id:string,digest:string,actorId:number,options:{fetchImpl?:typeof fetch;reelFile?:MetaReelFile;
  context?:VerifiedMcpWriteContext;authority?:InteractiveAccountAuthority['authority'];expectedSourceDigest?:string}={}){
  const c=await readMetaApiConfig();let request:MetaApiRequest;
  const claimed=await sequelize.transaction(async transaction=>{
    if(options.context){
      await lockMcpApprovedAttempt(options.context,transaction);
      if(!options.authority||!['admin','owner'].includes(options.authority.roleSlug??'')||options.authority.productTypeIds!==null)throw new MetaApiError(403,'Current company-wide Meta administrator access is required.');
      await lockInteractiveAccountAuthority({actorId,scopes:null,authority:options.authority},transaction,options.context);
    }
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
    await assertMetaScope(c,request,transaction);
    assertReelFileBinding(request,options.reelFile);
    if(options.context){
      if(executionSource(row,c,request)!==options.expectedSourceDigest)throw new MetaApiError(409,'The native operation, connection or asset policy changed. Review it again.');
      await bindMcpProviderAttempt(options.context,row.id,row.digest,transaction);
    }
    await row.update({status:'running',executedAt:new Date()},{transaction});await metaAudit(actorId,'submitted',id,{digest,method:request.method,path:request.path},transaction);return row;
  });
  // There are deliberately no transport retries for external write operations.
  let result:MetaTransportResult;
  try{result=await performMetaGraphRequest(c,request!,options.fetchImpl,options.reelFile);}catch{result={httpStatus:null,data:null,errorCode:'execution',message:'Execution failed. Inspect the saved outcome.',uncertain:request!.method!=='GET'};}
  await sequelize.transaction(async transaction=>{
    if(options.context)await lockMcpProviderCompletion(options.context,transaction);
    const row=await MetaApiOperation.findByPk(claimed.id,{transaction,lock:transaction.LOCK.UPDATE});if(!row||row.status!=='running')throw new MetaApiError(409,'Operation state changed.');
    const status=result.uncertain?'uncertain':result.errorCode?'failed':'completed';
    const presentation=sanitizeMetaValue({data:result.data,message:result.message},metaSecrets(c));
    await row.update({status,httpStatus:result.httpStatus,errorCode:result.errorCode,responseCipher:encryptSecret(JSON.stringify({data:result.data,message:result.message,presentation})),completedAt:new Date()},{transaction});
    if(status==='completed')await registerResources(request!,result.data,transaction);
    await metaAudit(actorId,status,id,{httpStatus:result.httpStatus,errorCode:result.errorCode},transaction);
    if(options.context){
      const outcome=await getMetaOperation(id,{transaction,config:c});
      await recordMcpProviderOutcome(options.context,id,digest,metaProviderOutcomeState(outcome),{status:200,data:outcome},transaction);
    }
  });
  // Redact with the credentials used for this request, even if an administrator
  // rotated the connection while the external provider was responding.
  return getMetaOperation(claimed.id,{config:c});
}
export async function getMetaOperation(id:string,options:{transaction?:Transaction;config?:MetaApiConfig}={}){
  const row=await MetaApiOperation.findByPk(id,{transaction:options.transaction});if(!row)throw new MetaApiError(404,'Operation not found.');const c=options.config??await readMetaApiConfig();
  const request=JSON.parse(decryptSecret(row.requestCipher)).request;
  const saved=row.responseCipher?JSON.parse(decryptSecret(row.responseCipher)):null;
  // Keep the separately password-gated raw stream credentials encrypted, while
  // retained normal reads use the request-time sanitized projection after rotation.
  const result=saved&&Object.hasOwn(saved,'presentation')?saved.presentation:saved;
  return {...operationSummary(row),request:sanitizeMetaValue(request,metaSecrets(c)),result:sanitizeMetaValue(result,metaSecrets(c)),
    ...(row.feature==='embeds'?{presentationHtml:metaEmbedPresentation(result?.data?.html)}:{})};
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
  const {getConfigValue}=await import('./configService.js');
  const operational=await MetaApiState.findAll({where:{id:{[Op.in]:['maintenance:health','webhook:verification','webhook:receipt',...['user','page','system','instagram','threads'].map(k=>`renewal:${k}`)]}}});
  const data=Object.fromEntries(operational.map(s=>[s.id,s.data]));
  return {appId:c.appId||null,pageId:c.pageId||null,instagramId:c.instagramId||null,threadsAppId:c.threadsAppId||null,writesEnabled:c.writesEnabled,version:c.version,threadsVersion:c.threadsVersion,
    maintenance:{enabled:getConfigValue('META_API_HEALTH_CHECKS_ENABLED')===true,autoRenew:getConfigValue('META_API_AUTO_RENEW_ENABLED')===true,intervalMinutes:Number(getConfigValue('META_API_HEALTH_INTERVAL_MINUTES'))||60,warningDays:Number(getConfigValue('META_API_EXPIRY_WARNING_DAYS'))||14,...data['maintenance:health']},
    webhook:{configured:Boolean(c.webhookVerifyToken),verifiedAt:data['webhook:verification']?.fingerprint===createHash('sha256').update(c.webhookVerifyToken).digest('hex')?data['webhook:verification']?.verifiedAt??null:null,receivedAt:data['webhook:receipt']?.receivedAt??null},
    renewals:Object.fromEntries(['user','page','system','instagram','threads'].map(k=>[k,data[`renewal:${k}`]??null])),
    credentials:Object.fromEntries(Object.entries(c.tokens).map(([k,v])=>[k,{configured:Boolean(v),health:health[k]??null}])),appConfigured:Boolean(c.appId&&c.appSecret),
    allowedAssets:[...metaAllowedAssets(c)],oauthConfigured:Boolean(c.redirectUri&&c.appId&&c.appSecret),features:META_API_FEATURES,
    scopes:c.facebookScopes,threadsScopes:c.threadsScopes,workflows:getMetaWorkflows(),availability:metaFeatureAvailability(c),approvalStatus:'Check in Meta App Dashboard; token grants and successful API calls do not prove Advanced Access approval.'};
}
export async function retainMetaOperationHistory():Promise<void>{
  const c=await readMetaApiConfig();const cutoff=new Date(Date.now()-c.retentionDays*86400000);
  await MetaApiOperation.destroy({where:{createdAt:{[Op.lt]:cutoff},[Op.or]:[{status:{[Op.in]:['prepared','expired','completed','failed']}},{status:'uncertain',reviewedAt:{[Op.ne]:null}}]}});
  await MetaApiResource.destroy({where:{seenAt:{[Op.lt]:cutoff}}});
}
