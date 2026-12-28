import type {ConfigDefinition} from './appConfigRegistry.js';
import {createHash} from 'node:crypto';
import {readMetaApiConfig,type MetaApiConfig} from './metaApiConfig.js';
const category='Meta App Review';
export const META_REVIEW_CONFIG:ConfigDefinition[]=[
  {key:'META_REVIEW_ENABLED',label:'Enable restricted Meta reviewer workspace',category,valueType:'boolean',defaultValue:false,impact:'high',description:'Enables only the separate reviewer workspace. Reviewers cannot use staff APIs, credentials settings or production customer conversations. Disabling takes effect on the next reviewer request.'},
  {key:'META_REVIEW_DAILY_WRITE_LIMIT',label:'Daily technical review write limit',category,valueType:'number',defaultValue:25,impact:'high',validation:{min:1,max:100},description:'Maximum technical creation, reply and moderation attempts per account per UTC day. Deleting test resources and restoring hidden test comments remain allowed for cleanup. Does not limit normal staff Meta Controls.'},
  {key:'META_REVIEW_CHALLENGE_MINUTES',label:'Reviewer conversation code validity (minutes)',category,valueType:'number',defaultValue:10,impact:'medium',validation:{min:5,max:30},description:'Lifetime of a single-use direct-message proof. A newer code replaces the previous code in the same login session. Does not extend Meta messaging windows.'},
  {key:'META_REVIEW_EXPIRES_AT',label:'Meta reviewer access expiry',category,valueType:'string',defaultValue:null,impact:'high',validation:{maxLength:40,pattern:'^\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}Z$'},description:'Required UTC expiry for restricted review access. Meta asks supplied review credentials to remain valid for one year; choose the appropriate expiry explicitly. No access is enabled by default.'},
  {key:'META_REVIEW_AD_ACCOUNT_ID',label:'Meta review ad account',category,valueType:'string',defaultValue:null,impact:'high',validation:{pattern:'^\\d{1,40}$',maxLength:40},description:'Existing authorized ad account, numeric ID without act_. Review can read aggregate reports and create a paused technical campaign; activation and spend are forbidden.'},
  {key:'META_REVIEW_CATALOG_ID',label:'Meta review catalog',category,valueType:'string',defaultValue:null,impact:'high',validation:{pattern:'^\\d{1,40}$',maxLength:40},description:'Existing authorized catalog. Review can read public product metadata and create/delete its own technical product sets, not edit existing products.'},
  {key:'META_REVIEW_THREADS_LOOKUP_USERNAME',label:'Threads public profile review sample',category,valueType:'string',defaultValue:'threads',impact:'medium',validation:{pattern:'^[A-Za-z0-9._]{1,30}$',maxLength:30},description:'Public profile demonstrated by the restricted reviewer workflow. Standard access supports only official Meta accounts such as threads; other public profiles need Advanced Access and at least 100 followers. Changing this invalidates pending review requests.'},
  {key:'META_REVIEW_PUBLIC_ORIGIN',label:'Meta review media origin',category,valueType:'string',defaultValue:'https://omni-lodge.com',impact:'high',validation:{maxLength:200,pattern:'^https://[a-zA-Z0-9.-]+(?::\\d{1,5})?$'},description:'Public HTTPS origin serving the fixed synthetic review image. Never a URL supplied by a reviewer; no customer media is served by this endpoint.'},
];
export type MetaReviewConfig={enabled:boolean;dailyWriteLimit:number;challengeMinutes:number;expiresAt:string;facebookTester:string;instagramTester:string;facebookBoundAt?:string;instagramBoundAt?:string;facebookProofId?:string;instagramProofId?:string;adAccount:string;catalog:string;threadsLookupUsername:string;publicOrigin:string;meta:MetaApiConfig;fingerprint:string;baseFingerprint?:string};
export async function readMetaReviewConfig():Promise<MetaReviewConfig>{
  const {getConfigValue,refreshConfigCacheKeys}=await import('../services/configService.js');
  await refreshConfigCacheKeys(META_REVIEW_CONFIG.map(d=>d.key));
  const text=(k:string)=>String(getConfigValue(`META_REVIEW_${k}`)??'').trim();
  const numeric=(k:string)=>/^\d{1,40}$/.test(text(k))?text(k):'';
  const publicOrigin=/^https:\/\/[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(text('PUBLIC_ORIGIN'))?text('PUBLIC_ORIGIN'):'';
  const meta=await readMetaApiConfig();
  const limit=Number(getConfigValue('META_REVIEW_DAILY_WRITE_LIMIT'));
  const challenge=Number(getConfigValue('META_REVIEW_CHALLENGE_MINUTES'));
  const lookup=text('THREADS_LOOKUP_USERNAME');
  const values={enabled:getConfigValue('META_REVIEW_ENABLED')===true,dailyWriteLimit:Number.isInteger(limit)&&limit>=1&&limit<=100?limit:25,challengeMinutes:Number.isInteger(challenge)&&challenge>=5&&challenge<=30?challenge:10,expiresAt:text('EXPIRES_AT'),facebookTester:'',instagramTester:'',adAccount:numeric('AD_ACCOUNT_ID')?`act_${numeric('AD_ACCOUNT_ID')}`:'',catalog:numeric('CATALOG_ID'),threadsLookupUsername:/^[A-Za-z0-9._]{1,30}$/.test(lookup)?lookup:'threads',publicOrigin,meta};
  const fingerprint=createHash('sha256').update(JSON.stringify({...values,meta:{app:meta.appId,page:meta.pageId,instagram:meta.instagramId,threads:meta.threadsAppId,assets:meta.allowedAssets}})).digest('hex');
  return {...values,fingerprint};
}
