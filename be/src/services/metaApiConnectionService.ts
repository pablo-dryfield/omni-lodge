import {createHash,createHmac,randomBytes} from 'node:crypto';
import {Op,QueryTypes} from 'sequelize';
import sequelize from '../config/database.js';
import {META_TOKEN_KEYS,META_TOKEN_KINDS,readMetaApiConfig,type MetaApiConfig,type MetaTokenKind} from '../config/metaApiConfig.js';
import {MetaApiOAuthState,MetaApiState} from '../models/MetaApi.js';
import {getConfigValueRaw,updateSystemConfigValues} from './configService.js';
import {metaAudit,metaAllowedAssets} from './metaApiControlService.js';
import {MetaApiError,sanitizeMetaValue} from './metaApiPolicy.js';
import {boundedMetaJson,metaCredential,metaSecrets} from './metaApiTransport.js';

type Json=Record<string,any>;
/** Fixed provider endpoints only; URLs, codes, tokens and provider errors never enter diagnostics. */
async function providerJson(url:URL,options:{method?:string;body?:URLSearchParams;token?:string;fetchImpl?:typeof fetch}={}):Promise<Json>{
  if(!['graph.facebook.com','graph.instagram.com','graph.threads.com','api.instagram.com'].includes(url.hostname)||url.protocol!=='https:')throw new MetaApiError(400,'Unsupported authentication provider.');
  try{
    const response=await (options.fetchImpl??fetch)(url,{method:options.method??'GET',body:options.body,headers:{...(options.token?{Authorization:`Bearer ${options.token}`}:{})},redirect:'error',signal:AbortSignal.timeout(20000)});
    const data=await boundedMetaJson(response) as Json;
    if(!response.ok||data.error)throw new MetaApiError(409,'Meta could not verify this connection. Check its permissions, app configuration and expiry.','provider_rejected');
    return data;
  }catch(error){if(error instanceof MetaApiError)throw error;throw new MetaApiError(502,'The Meta connection check did not finish. Try the read-only check again.','provider_unavailable');}
}
function facebookUrl(c:MetaApiConfig,path:string,query:Record<string,string>,token:string){
  const u=new URL(`https://graph.facebook.com/${c.version}/${path}`);Object.entries(query).forEach(([k,v])=>u.searchParams.set(k,v));
  if(c.appSecret)u.searchParams.set('appsecret_proof',createHmac('sha256',c.appSecret).update(token).digest('hex'));return u;
}
const fingerprint=(value:string)=>createHash('sha256').update(value).digest('hex');
export async function checkMetaCredential(kind:MetaTokenKind,actorId:number|null,options:{fetchImpl?:typeof fetch}={}){
  const c=await readMetaApiConfig();const token=metaCredential(c,kind);let state:Json;
  const previous=(await MetaApiState.findByPk(`credential:${kind}`))?.data??{};
  try{
    if(['user','page','system'].includes(kind)){
      if(!c.appId||!c.appSecret)throw new MetaApiError(409,'Configure the Meta app ID and secret first.');
      const url=new URL(`https://graph.facebook.com/${c.version}/debug_token`);url.searchParams.set('input_token',token);
      const raw=(await providerJson(url,{token:`${c.appId}|${c.appSecret}`,...options})).data;
      const valid=raw?.is_valid===true&&String(raw?.app_id)===c.appId;
      state={valid,appMatches:String(raw?.app_id)===c.appId,scopes:Array.isArray(raw?.scopes)?raw.scopes.filter((s:unknown)=>typeof s==='string'):[],
        expiresAt:Number(raw?.expires_at)>0?new Date(Number(raw.expires_at)*1000).toISOString():null,
        dataAccessExpiresAt:Number(raw?.data_access_expires_at)>0?new Date(Number(raw.data_access_expires_at)*1000).toISOString():null,
        tokenType:typeof raw?.type==='string'?raw.type:null,subjectId:String(raw?.profile_id??raw?.user_id??''),permissionsVerified:true};
    }else{
      const host=kind==='threads'?'graph.threads.com':'graph.instagram.com';
      const url=new URL(`https://${host}/${kind==='threads'?c.threadsVersion:c.version}/me`);url.searchParams.set('fields','id,username');
      const profile=await providerJson(url,{token,...options});
      state={valid:Boolean(profile.id),subjectId:String(profile.id??''),username:profile.username??null,permissionsVerified:false,scopes:null,
        expiresAt:previous.expiresAt??null};
      if(kind==='threads'&&c.threadsAppId&&c.threadsAppSecret){
        try{
          const debug=new URL(`https://graph.threads.com/${c.threadsVersion}/debug_token`);debug.searchParams.set('input_token',token);
          const raw=(await providerJson(debug,{token:`TH|${c.threadsAppId}|${c.threadsAppSecret}`,...options})).data;
          // Threads omits app_id in its documented response. The app-token
          // debugger rejects input tokens from other apps; also bind its user
          // to the independently fetched profile. Check explicit IDs if sent.
          const hasAppId=raw?.app_id!==undefined&&raw?.app_id!==null;
          const subjectMatches=String(raw?.user_id??'')===String(profile.id);
          const appMatches=hasAppId?[c.threadsAppId,c.appId].includes(String(raw.app_id)):raw?.is_valid===true&&subjectMatches;
          state={...state,valid:raw?.is_valid===true&&appMatches&&(raw?.user_id===undefined||subjectMatches),appMatches,permissionsVerified:Array.isArray(raw?.scopes),
            appBindingVerifiedBy:appMatches?(hasAppId?'returned_app_id':'app_authenticated_debugger'):null,
            scopes:Array.isArray(raw?.scopes)?raw.scopes.filter((s:unknown)=>typeof s==='string'):null,
            expiresAt:Number(raw?.expires_at)>0?new Date(Number(raw.expires_at)*1000).toISOString():state.expiresAt,
            dataAccessExpiresAt:Number(raw?.data_access_expires_at)>0?new Date(Number(raw.data_access_expires_at)*1000).toISOString():null};
        }catch{state.permissionCheckError='permissions_unavailable';}
      }
    }
  }catch(error){
    state={valid:error instanceof MetaApiError&&error.code==='provider_unavailable'?null:false,errorCode:error instanceof MetaApiError?error.code:'check_failed',permissionsVerified:false};
  }
  if((await readMetaApiConfig()).tokens[kind]!==token)return {valid:null,errorCode:'configuration_changed',permissionsVerified:false};
  state={authorizedAt:previous.authorizedAt,renewedAt:previous.renewedAt,expiresAt:previous.expiresAt,dataAccessExpiresAt:previous.dataAccessExpiresAt,...state,checkedAt:new Date().toISOString(),fingerprint:fingerprint(token)};
  await MetaApiState.upsert({id:`credential:${kind}`,data:state});await metaAudit(actorId,'connection-checked',kind,{valid:state.valid,errorCode:state.errorCode??null});
  // A revoked shared credential immediately blocks the public gallery, without waiting for the next scan.
  if(kind===(c.tokens.page?'page':'user')&&state.valid===false&&c.instagramId){
    const {SocialGallerySource}=await import('../models/SocialGallery.js');
    await sequelize.transaction(async transaction=>{
      const source=await SocialGallerySource.findByPk(c.instagramId,{transaction,lock:transaction.LOCK.UPDATE});
      if(source)await source.update({state:{...source.state,error:{code:'authentication',at:new Date().toISOString()}}},{transaction});
    });
  }
  const {fingerprint:_,...visible}=state;return visible;
}
export async function discoverMetaAssets(actorId:number,options:{fetchImpl?:typeof fetch}={}){
  const c=await readMetaApiConfig();const token=c.tokens.user||c.tokens.system;if(!token)throw new MetaApiError(409,'Authorize a user or system credential to discover assets.');
  const specs=[['pages','me/accounts','id,name,tasks,instagram_business_account{id,username}'],['adAccounts','me/adaccounts','id,name,account_status,currency'],['businesses','me/businesses','id,name']] as const;
  const results=await Promise.all(specs.map(async([type,path,fields])=>{
    try{
      const result=await providerJson(facebookUrl(c,path,{fields,limit:'100'},token),{token,...options});
      return [type,{items:sanitizeMetaValue(result.data??[],metaSecrets(c)),after:result.paging?.cursors?.after??null,hasMore:Boolean(result.paging?.next),error:null}];
    }catch(error){return [type,{items:[],error:error instanceof MetaApiError?error.code:'unavailable'}];}
  }));
  const data=Object.fromEntries(results);await MetaApiState.upsert({id:'asset-discovery',data:{...data,checkedAt:new Date().toISOString()}});
  await metaAudit(actorId,'assets-discovered','account',{});return data;
}
export async function setMetaAssetScope(assetIds:string[],actorId:number){
  const {parseMetaAssets}=await import('../config/metaApiConfig.js');let parsed:string[];try{parsed=parseMetaAssets(assetIds);}catch{throw new MetaApiError(400,'Choose up to 200 numeric asset IDs or act_ ad account IDs.');}await readMetaApiConfig();
  const expected=getConfigValueRaw('META_API_ALLOWED_ASSETS');
  await updateSystemConfigValues({values:{META_API_ALLOWED_ASSETS:JSON.stringify(parsed)},expectedValues:{META_API_ALLOWED_ASSETS:expected},actorId,reason:'Administrator selected the authorized Meta asset scope.'});
  await metaAudit(actorId,'asset-scope-updated','account',{assetIds:parsed});return {allowedAssets:[...metaAllowedAssets(await readMetaApiConfig())]};
}
export async function selectMetaPage(pageId:string,actorId:number,options:{fetchImpl?:typeof fetch}={}){
  if(!/^\d{1,40}$/.test(pageId))throw new MetaApiError(400,'Select a valid Page.');
  const c=await readMetaApiConfig();const token=metaCredential(c,'user');
  const result=await providerJson(facebookUrl(c,pageId,{fields:'id,name,access_token,instagram_business_account{id,username}'},token),{token,...options});
  if(String(result.id)!==pageId||typeof result.access_token!=='string')throw new MetaApiError(409,'This user cannot obtain a Page credential for that Page.');
  const values:Record<string,unknown>={META_API_PAGE_ID:pageId,META_API_PAGE_ACCESS_TOKEN:result.access_token,META_API_INSTAGRAM_ACCOUNT_ID:result.instagram_business_account?.id??null};
  await updateSystemConfigValues({values,actorId,reason:'Administrator selected a managed Page and its linked Instagram account.'});
  await MetaApiState.destroy({where:{id:'credential:page'}});await metaAudit(actorId,'page-connected',pageId,{instagramId:result.instagram_business_account?.id??null});
  return {pageId,name:result.name??null,instagram:result.instagram_business_account??null};
}
function oauthDetails(c:MetaApiConfig,provider:string){
  if(!['facebook','threads','instagram'].includes(provider))throw new MetaApiError(400,'Choose Facebook, Instagram or Threads.');
  let redirect:URL;try{redirect=new URL(c.redirectUri);if(redirect.protocol!=='https:'||redirect.username||redirect.password||redirect.search||redirect.hash||redirect.pathname!=='/api/meta-api/oauth/callback')throw new Error();}catch{throw new MetaApiError(409,'Configure the exact HTTPS Meta callback URL in Control Panel and the provider dashboard.');}
  const appId=provider==='facebook'?c.appId:provider==='threads'?c.threadsAppId:c.instagramAppId;
  const secret=provider==='facebook'?c.appSecret:provider==='threads'?c.threadsAppSecret:c.instagramAppSecret;
  if(!appId||!secret)throw new MetaApiError(409,`Configure the ${provider} app ID and secret first.`);
  return {appId,secret,redirect:redirect.href,scopes:provider==='facebook'?c.facebookScopes:provider==='threads'?c.threadsScopes:c.instagramScopes};
}
export async function startMetaOAuth(provider:string,actorId:number){
  const c=await readMetaApiConfig();const d=oauthDetails(c,provider),state=randomBytes(32).toString('base64url');
  await MetaApiOAuthState.create({id:fingerprint(state),actorId,provider,context:{appId:d.appId,redirect:d.redirect,secretFingerprint:fingerprint(d.secret)},expiresAt:new Date(Date.now()+10*60000)});
  const url=new URL(provider==='facebook'?`https://www.facebook.com/${c.version}/dialog/oauth`:provider==='threads'?'https://threads.com/oauth/authorize':'https://www.instagram.com/oauth/authorize');
  Object.entries({client_id:d.appId,redirect_uri:d.redirect,response_type:'code',scope:d.scopes.join(','),state}).forEach(([k,v])=>url.searchParams.set(k,v));
  if(provider==='facebook'&&c.loginConfigId)url.searchParams.set('config_id',c.loginConfigId);
  await metaAudit(actorId,'authorization-started',provider,{});return {url:url.href};
}
async function storeAuthorizedToken(kind:MetaTokenKind,result:Json,actorId:number|null,scopes?:string[],expectedFingerprint?:string){
  if(typeof result.access_token!=='string'||result.access_token.length<16)throw new MetaApiError(502,'Meta did not return a usable credential.');
  await updateSystemConfigValues({values:{[META_TOKEN_KEYS[kind]]:result.access_token},...(expectedFingerprint?{expectedSecretFingerprints:{[META_TOKEN_KEYS[kind]]:expectedFingerprint}}:{}),actorId,reason:`${actorId===null?'Automatic maintenance':'Administrator'} completed ${kind} account authorization or renewal.`});
  await MetaApiState.upsert({id:`credential:${kind}`,data:{valid:null,permissionsVerified:Boolean(scopes),scopes:scopes??null,fingerprint:fingerprint(result.access_token),
    expiresAt:Number(result.expires_in)>0?new Date(Date.now()+Number(result.expires_in)*1000).toISOString():null,authorizedAt:new Date().toISOString()}});
}
export async function finishMetaOAuth(state:string,code:string,actorId:number,options:{fetchImpl?:typeof fetch}={}){
  if(!/^[A-Za-z0-9_-]{43}$/.test(state)||!code||code.length>6000)throw new MetaApiError(400,'Invalid authorization callback.');
  const c=await readMetaApiConfig();
  const row=await sequelize.transaction(async transaction=>{
    const row=await MetaApiOAuthState.findByPk(fingerprint(state),{transaction,lock:transaction.LOCK.UPDATE});
    if(!row||row.actorId!==actorId||row.consumedAt||row.expiresAt.getTime()<=Date.now())throw new MetaApiError(409,'Authorization expired or was already used. Start Connect again.');
    const d=oauthDetails(c,row.provider);if(d.appId!==row.context.appId||d.redirect!==row.context.redirect||fingerprint(d.secret)!==row.context.secretFingerprint)throw new MetaApiError(409,'The connection configuration changed. Start Connect again.');
    await row.update({consumedAt:new Date()},{transaction});return row;
  });
  const d=oauthDetails(c,row.provider);let result:Json;
  if(row.provider==='facebook'){
    const u=new URL(`https://graph.facebook.com/${c.version}/oauth/access_token`);Object.entries({client_id:d.appId,client_secret:d.secret,redirect_uri:d.redirect,code}).forEach(([k,v])=>u.searchParams.set(k,v));
    const short=await providerJson(u,options);const long=new URL(`https://graph.facebook.com/${c.version}/oauth/access_token`);
    Object.entries({grant_type:'fb_exchange_token',client_id:d.appId,client_secret:d.secret,fb_exchange_token:short.access_token}).forEach(([k,v])=>long.searchParams.set(k,String(v)));
    result=await providerJson(long,options);await storeAuthorizedToken('user',result,actorId);
  }else{
    const endpoint=row.provider==='threads'?'https://graph.threads.com/oauth/access_token':'https://api.instagram.com/oauth/access_token';
    const short=await providerJson(new URL(endpoint),{method:'POST',body:new URLSearchParams({client_id:d.appId,client_secret:d.secret,redirect_uri:d.redirect,grant_type:'authorization_code',code}),...options});
    const long=new URL(row.provider==='threads'?'https://graph.threads.com/access_token':'https://graph.instagram.com/access_token');
    Object.entries({grant_type:row.provider==='threads'?'th_exchange_token':'ig_exchange_token',client_secret:d.secret,access_token:short.access_token}).forEach(([k,v])=>long.searchParams.set(k,String(v)));
    result=await providerJson(long,options);await storeAuthorizedToken(row.provider as MetaTokenKind,result,actorId,typeof short.permissions==='string'?short.permissions.split(','):Array.isArray(short.permissions)?short.permissions:undefined);
  }
  await MetaApiState.destroy({where:{id:`renewal:${row.provider==='facebook'?'user':row.provider}`}});
  await metaAudit(actorId,'authorization-completed',row.provider,{});return {connected:true,provider:row.provider};
}
export async function renewMetaCredential(kind:MetaTokenKind,actorId:number|null,options:{fetchImpl?:typeof fetch}={}){
  return sequelize.transaction(async transaction=>{
    const [lock]=await sequelize.query<{locked:boolean}>('SELECT pg_try_advisory_xact_lock(hashtext(:key)) AS locked',{replacements:{key:`omnilodge.meta-renewal.${kind}`},type:QueryTypes.SELECT,transaction});
    if(!lock.locked)throw new MetaApiError(409,'This connection is already being renewed.');
    return renewLockedMetaCredential(kind,actorId,options);
  });
}
async function renewLockedMetaCredential(kind:MetaTokenKind,actorId:number|null,options:{fetchImpl?:typeof fetch}){
  const c=await readMetaApiConfig();const token=metaCredential(c,kind);let result:Json;
  const renewal=await MetaApiState.findByPk(`renewal:${kind}`);
  if(['running','uncertain'].includes(String(renewal?.data.status)))throw new MetaApiError(409,'A previous renewal needs review. Reconnect this account to establish a new credential.','renewal_uncertain');
  if(!['user','threads','instagram'].includes(kind))throw new MetaApiError(409,'Reconnect the user and select the Page again, or replace the system credential in Control Panel.');
  await MetaApiState.upsert({id:`renewal:${kind}`,data:{status:'running',attemptedAt:new Date().toISOString()}});
  try{
  if(kind==='user'){
    const u=new URL(`https://graph.facebook.com/${c.version}/oauth/access_token`);Object.entries({grant_type:'fb_exchange_token',client_id:c.appId,client_secret:c.appSecret,fb_exchange_token:token}).forEach(([k,v])=>u.searchParams.set(k,v));result=await providerJson(u,options);
  }else if(kind==='threads'||kind==='instagram'){
    const u=new URL(kind==='threads'?'https://graph.threads.com/refresh_access_token':'https://graph.instagram.com/refresh_access_token');u.searchParams.set('grant_type',kind==='threads'?'th_refresh_token':'ig_refresh_token');u.searchParams.set('access_token',token);result=await providerJson(u,options);
  }else throw new MetaApiError(409,'Reconnect the user and select the Page again, or replace the system credential in Control Panel.');
  await storeAuthorizedToken(kind,result,actorId,undefined,fingerprint(token));
  const state=await MetaApiState.findByPk(`credential:${kind}`);if(state)await state.update({data:{...state.data,renewedAt:new Date().toISOString()}});
  await MetaApiState.upsert({id:`renewal:${kind}`,data:{status:'completed',completedAt:new Date().toISOString()}});
  await metaAudit(actorId,'credential-renewed',kind,{});return {renewed:true};
  }catch(error){
    await MetaApiState.upsert({id:`renewal:${kind}`,data:{status:error instanceof MetaApiError&&error.code==='provider_rejected'?'failed':'uncertain',attemptedAt:new Date().toISOString()}});
    throw error;
  }
}
export async function disconnectMetaCredential(kind:MetaTokenKind,actorId:number){
  if(!META_TOKEN_KINDS.includes(kind))throw new MetaApiError(400,'Invalid credential.');
  await updateSystemConfigValues({values:{[META_TOKEN_KEYS[kind]]:null},actorId,reason:'Administrator disconnected this local Meta credential. Provider authorization is unchanged.'});
  await MetaApiState.destroy({where:{id:`credential:${kind}`}});await metaAudit(actorId,'credential-disconnected',kind,{});return {disconnected:true};
}
export async function cleanMetaOAuthStates(){await MetaApiOAuthState.destroy({where:{expiresAt:{[Op.lt]:new Date(Date.now()-86400000)}}});}
