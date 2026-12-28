import type {ConfigDefinition} from './appConfigRegistry.js';
const category='Meta API';
const secret=(key:string,label:string,description:string):ConfigDefinition=>({key,label,description,category,valueType:'string',defaultValue:null,isSecret:true,isRevealable:false,isSystemManaged:true,isEditable:true,impact:'high',validation:{minLength:16,maxLength:4096}});
const id=(key:string,label:string):ConfigDefinition=>({key,label,category,valueType:'string',defaultValue:null,isSystemManaged:true,isEditable:true,validation:{pattern:'^\\d{1,40}$',maxLength:40},impact:'high',description:'Authorized Meta asset or app identifier. Applies to the next request without changing WhatsApp configuration.'});
export const META_TOKEN_KINDS=['user','page','system','instagram','threads'] as const;
export type MetaTokenKind=typeof META_TOKEN_KINDS[number];
export const META_TOKEN_KEYS:Record<MetaTokenKind,string>={user:'META_API_USER_ACCESS_TOKEN',page:'META_API_PAGE_ACCESS_TOKEN',system:'META_API_SYSTEM_ACCESS_TOKEN',instagram:'META_API_INSTAGRAM_ACCESS_TOKEN',threads:'META_API_THREADS_ACCESS_TOKEN'};
export const metaApiConfigDefinitions:ConfigDefinition[]=[
  id('META_API_APP_ID','Meta API app ID'),
  {...secret('META_API_APP_SECRET','Meta API app secret','Private shared app secret for Meta API authentication. Separate from the existing WhatsApp integration.'),validation:{pattern:'^[a-fA-F0-9]{32}$',maxLength:32}},
  ...META_TOKEN_KINDS.map(kind=>secret(META_TOKEN_KEYS[kind],`Meta ${kind} access token`,`Encrypted ${kind} credential used only server-side. OAuth updates retain actor and reason history. Never returned by API controls or gallery endpoints.`)),
  id('META_API_PAGE_ID','Managed Facebook Page ID'),id('META_API_INSTAGRAM_ACCOUNT_ID','Linked Instagram professional account ID'),
  id('META_API_THREADS_APP_ID','Threads app ID'),
  id('META_API_INSTAGRAM_APP_ID','Instagram Login app ID'),
  {...secret('META_API_INSTAGRAM_APP_SECRET','Instagram Login app secret','Private app secret for optional direct Instagram Login. The existing Facebook-linked Instagram path does not require this separate login.'),validation:{pattern:'^[a-fA-F0-9]{32}$',maxLength:32}},
  {...secret('META_API_THREADS_APP_SECRET','Threads app secret','Private Threads app secret for its separate authorization flow.'),validation:{pattern:'^[a-fA-F0-9]{32}$',maxLength:32}},
  id('META_API_LOGIN_CONFIG_ID','Optional Facebook Login for Business configuration ID'),
  {key:'META_API_GRAPH_VERSION',label:'Meta Graph API version',category,valueType:'string',defaultValue:'v25.0',impact:'high',validation:{pattern:'^v\\d{1,3}\\.\\d{1,2}$',maxLength:16},description:'Version for this Meta control center and Instagram gallery. Does not change the separately configured WhatsApp API version.'},
  {key:'META_API_THREADS_VERSION',label:'Threads API version',category,valueType:'string',defaultValue:'v1.0',validation:{pattern:'^v\\d{1,3}\\.\\d{1,2}$',maxLength:16},description:'Pinned version for Threads requests only.'},
  {key:'META_API_WRITES_ENABLED',label:'Enable confirmed Meta API write actions',category,valueType:'boolean',defaultValue:false,impact:'high',description:'Allows authorized administrators to execute previewed API writes. Does not start campaigns, publish posts or send messages automatically. Uncertain writes are never retried automatically.'},
  {key:'META_API_REQUEST_TIMEOUT_MS',label:'Meta API request timeout (milliseconds)',category,valueType:'number',defaultValue:30000,validation:{integer:true,min:1000,max:30000},description:'Per-request timeout for Graph operations and each official MCP handshake/tool step. The upper bound preserves the uncertain-operation review safety window.'},
  {key:'META_API_ALLOWED_ASSETS',label:'Meta API asset scope',category,valueType:'json',defaultValue:'[]',isSystemManaged:true,isEditable:true,validation:{maxLength:20000,format:'meta-api-assets'},impact:'high',description:'Additional authorized asset IDs that API controls may target. The configured Page, Instagram account and app are included automatically. Child resources must be discovered from an allowed parent before they can be managed.'},
  {key:'META_API_OAUTH_REDIRECT_URI',label:'Meta OAuth callback URL',category,valueType:'string',defaultValue:null,validation:{maxLength:2000},impact:'high',description:'Exact HTTPS callback registered in Meta, ending /api/meta-api/oauth/callback. Configure this deployment URL in Meta before using Connect. Website code is not involved.'},
  {key:'META_API_FACEBOOK_SCOPES',label:'Facebook authorization scopes',category,valueType:'json',defaultValue:JSON.stringify(['pages_show_list','pages_read_engagement','pages_manage_metadata','pages_manage_ads','pages_messaging','instagram_basic','ads_management','ads_read','business_management','catalog_management','leads_retrieval','ads_mcp_management','manage_fundraisers','publish_video','instagram_branded_content_ads_brand','facebook_branded_content_ads_brand']),validation:{maxLength:6000,format:'meta-api-scopes'},description:'Requested scopes for account authorization. Additional publishing, moderation or insights scopes need their provider prerequisites and may require Meta review. No scope is silently treated as approved.'},
  {key:'META_API_THREADS_SCOPES',label:'Threads authorization scopes',category,valueType:'json',defaultValue:JSON.stringify(['threads_basic','threads_content_publish','threads_read_replies','threads_manage_replies','threads_manage_insights']),validation:{maxLength:6000,format:'meta-api-scopes'},description:'Requested scopes for the separate Threads login. Meta eligibility and App Review apply.'},
  {key:'META_API_INSTAGRAM_SCOPES',label:'Direct Instagram Login scopes',category,valueType:'json',defaultValue:JSON.stringify(['instagram_business_basic','instagram_business_content_publish','instagram_business_manage_comments','instagram_business_manage_messages','instagram_business_manage_insights']),validation:{maxLength:6000,format:'meta-api-scopes'},description:'Optional direct Instagram Login scopes. Facebook-linked Instagram media reads continue using the shared Facebook connection.'},
  {...secret('META_API_WEBHOOK_VERIFY_TOKEN','Meta webhook verification token','Private challenge token for the dedicated Meta Page/Instagram webhook. Does not change the WhatsApp webhook or its verification token.'),isSystemManaged:false},
  {key:'META_API_OPERATION_RETENTION_DAYS',label:'Meta operation history retention (days)',category,valueType:'number',defaultValue:30,validation:{integer:true,min:1,max:90},description:'Retention for encrypted API request/results. Non-content actor/action audit records remain. Pending or uncertain operations are retained until reviewed.'},
  {key:'META_API_MCP_ENDPOINT',label:'Official Meta Ads MCP endpoint',category,valueType:'string',defaultValue:'https://mcp.facebook.com/ads',validation:{pattern:'^https://mcp\\.facebook\\.com/ads/?$',maxLength:100},description:'Official remote Ads MCP server only. Arbitrary external MCP destinations are not accepted.'},
];
export type MetaApiConfig={appId:string;appSecret:string;pageId:string;instagramId:string;threadsAppId:string;threadsAppSecret:string;instagramAppId:string;instagramAppSecret:string;loginConfigId:string;version:string;threadsVersion:string;timeoutMs:number;
  tokens:Record<MetaTokenKind,string>;writesEnabled:boolean;allowedAssets:string[];redirectUri:string;facebookScopes:string[];threadsScopes:string[];instagramScopes:string[];webhookVerifyToken:string;retentionDays:number;mcpEndpoint:string};
export function parseMetaAssets(v:unknown):string[]{
  const raw=typeof v==='string'?JSON.parse(v):v;if(!Array.isArray(raw)||raw.length>200||raw.some(id=>typeof id!=='string'||!/^(?:act_)?\d{1,40}$/.test(id)))throw new Error('Choose up to 200 numeric Meta asset IDs or act_ ad account IDs.');return [...new Set(raw)];
}
export function parseMetaScopes(v:unknown):string[]{
  const raw=typeof v==='string'?JSON.parse(v):v;if(!Array.isArray(raw)||raw.length>100||raw.some(s=>typeof s!=='string'||!/^[a-z][a-z0-9_]{1,99}$/.test(s)))throw new Error('Enter a JSON list of up to 100 valid Meta permission names.');return [...new Set(raw)];
}
export async function readMetaApiConfig():Promise<MetaApiConfig>{
  const {getConfigValue,refreshConfigCacheKeys}=await import('../services/configService.js');await refreshConfigCacheKeys(metaApiConfigDefinitions.map(d=>d.key));
  const text=(key:string)=>String(getConfigValue(`META_API_${key}`)??'').trim();
  const json=(key:string,parser:(v:unknown)=>string[])=>{try{return parser(getConfigValue(`META_API_${key}`));}catch{return [];}};
  const days=Number(getConfigValue('META_API_OPERATION_RETENTION_DAYS')),timeout=Number(getConfigValue('META_API_REQUEST_TIMEOUT_MS'));
  return {appId:text('APP_ID'),appSecret:text('APP_SECRET'),pageId:text('PAGE_ID'),instagramId:text('INSTAGRAM_ACCOUNT_ID'),threadsAppId:text('THREADS_APP_ID'),threadsAppSecret:text('THREADS_APP_SECRET'),
    instagramAppId:text('INSTAGRAM_APP_ID'),instagramAppSecret:text('INSTAGRAM_APP_SECRET'),instagramScopes:json('INSTAGRAM_SCOPES',parseMetaScopes),webhookVerifyToken:text('WEBHOOK_VERIFY_TOKEN'),
    timeoutMs:Number.isInteger(timeout)&&timeout>=1000&&timeout<=30000?timeout:30000,
    loginConfigId:text('LOGIN_CONFIG_ID'),version:/^v\d{1,3}\.\d{1,2}$/.test(text('GRAPH_VERSION'))?text('GRAPH_VERSION'):'v25.0',threadsVersion:/^v\d{1,3}\.\d{1,2}$/.test(text('THREADS_VERSION'))?text('THREADS_VERSION'):'v1.0',
    tokens:Object.fromEntries(META_TOKEN_KINDS.map(kind=>[kind,String(getConfigValue(META_TOKEN_KEYS[kind])??'').trim()])) as Record<MetaTokenKind,string>,
    writesEnabled:getConfigValue('META_API_WRITES_ENABLED')===true,allowedAssets:json('ALLOWED_ASSETS',parseMetaAssets),redirectUri:text('OAUTH_REDIRECT_URI'),
    facebookScopes:json('FACEBOOK_SCOPES',parseMetaScopes),threadsScopes:json('THREADS_SCOPES',parseMetaScopes),retentionDays:Number.isInteger(days)&&days>=1&&days<=90?days:30,
    mcpEndpoint:/^https:\/\/mcp\.facebook\.com\/ads\/?$/.test(text('MCP_ENDPOINT'))?text('MCP_ENDPOINT'):'https://mcp.facebook.com/ads'};
}
