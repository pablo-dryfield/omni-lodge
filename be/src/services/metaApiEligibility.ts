import type {MetaApiConfig} from '../config/metaApiConfig.js';
import {META_API_FEATURES,type MetaFeatureId} from '../config/metaApiFeatures.js';
import {MetaApiError,type MetaApiRequest} from './metaApiPolicy.js';

const EEA=new Set(['AT','BE','BG','HR','CY','CZ','DK','EE','FI','FR','DE','GR','HU','IE','IT','LV','LT','LU','MT','NL','PL','PT','RO','SK','SI','ES','SE','IS','LI','NO']);
export type MetaAvailability={status:'ready'|'setup_required'|'unavailable';message:string|null;blocked:boolean};

/** Connection health and provider eligibility are deliberately separate. */
export function metaFeatureAvailability(config:MetaApiConfig):Record<MetaFeatureId,MetaAvailability>{
  const result=Object.fromEntries(META_API_FEATURES.map(f=>[f.id,{status:'ready',message:null,blocked:false}])) as Record<MetaFeatureId,MetaAvailability>;
  const eligibility=config.eligibility;
  if(eligibility?.businessCountry&&EEA.has(eligibility.businessCountry)){
    result.fundraisers={status:'unavailable',message:'Meta fundraising tools are unavailable to EEA charities. A permission grant cannot remove this regional restriction.',blocked:true};
  }else if(!eligibility?.businessCountry||!eligibility.fundraisersEligible){
    result.fundraisers={status:'setup_required',message:'Confirm the operating country and Meta organization eligibility in Control Panel before using Fundraisers.',blocked:true};
  }
  if(!eligibility?.promotedAppId)result['app-ads']={status:'setup_required',message:'Select an existing registered mobile app in Control Panel before configuring its promotion. Authorized business app discovery remains available.',blocked:false};
  if(!eligibility?.audiencePropertyIds.length)result['audience-network']={status:'setup_required',message:'Audience Network reporting requires an eligible mobile-app property from Meta Monetization Manager. Configure its existing property ID in Control Panel.',blocked:false};
  return result;
}

export function assertMetaEligibility(config:MetaApiConfig,request:MetaApiRequest):void{
  const availability=metaFeatureAvailability(config)[request.feature];
  if(availability.blocked)throw new MetaApiError(409,availability.message!,'provider_eligibility');
  if(request.feature==='audience-network'&&request.path.endsWith('/adnetworkanalytics')&&!config.eligibility?.audiencePropertyIds.includes(request.assetId)){
    throw new MetaApiError(409,'Configure this eligible Audience Network property in Control Panel first.','provider_eligibility');
  }
}
