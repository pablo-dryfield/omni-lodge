import {createHash} from 'node:crypto';
import {MetaApiState} from '../models/MetaApi.js';
import type {MetaApiConfig} from '../config/metaApiConfig.js';
import type {MetaCredential,MetaFeatureId} from '../config/metaApiFeatures.js';
import type {PublisherPlatform} from './socialPublisherPolicy.js';
import HttpError from '../errors/HttpError.js';
export type PublisherTarget={feature:MetaFeatureId;credential:MetaCredential;assetId:string;accountId:string;host:'facebook'|'threads'};
export async function resolvePublisherTarget(api:MetaApiConfig,platform:PublisherPlatform):Promise<PublisherTarget>{
  if(platform==='threads'){
    const health=(await MetaApiState.findByPk('credential:threads'))?.data;
    if(!api.tokens.threads||health?.valid!==true||health.fingerprint!==createHash('sha256').update(api.tokens.threads).digest('hex')||typeof health.subjectId!=='string'||!/^\d{1,40}$/.test(health.subjectId)||health.expiresAt&&Date.parse(String(health.expiresAt))<=Date.now())throw new HttpError(409,'Check the connected Threads account in Meta Controls before publishing.');
    return {feature:'threads',credential:'threads',assetId:'me',accountId:health.subjectId,host:'threads'};
  }
  const accountId=platform==='facebook'?api.pageId:api.instagramId;
  if(!accountId||!api.pageId||!api.tokens.page)throw new HttpError(409,'Connect the Facebook Page and Instagram account in Meta Controls before publishing.');
  const health=(await MetaApiState.findByPk('credential:page'))?.data;
  if(health?.fingerprint===createHash('sha256').update(api.tokens.page).digest('hex')&&health.valid===false)throw new HttpError(409,'The Page connection needs to be renewed before publishing.');
  return {feature:platform==='facebook'?'pages':'instagram',credential:'page',assetId:accountId,accountId,host:'facebook'};
}
