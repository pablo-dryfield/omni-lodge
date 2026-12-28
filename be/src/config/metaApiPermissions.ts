import {META_API_FEATURES,type MetaCredential,type MetaFeatureId} from './metaApiFeatures.js';

export function metaResourceHost(request:{feature:MetaFeatureId;credential:MetaCredential}):string{
  return request.feature==='instagram'&&request.credential==='instagram'?'instagram':META_API_FEATURES.find(f=>f.id===request.feature)!.host;
}

/** These are separate permission families, not a general prefix substitution. */
const directInstagram:Record<string,string>={
  instagram_basic:'instagram_business_basic',
  instagram_content_publish:'instagram_business_content_publish',
  instagram_manage_comments:'instagram_business_manage_comments',
  instagram_manage_insights:'instagram_business_manage_insights',
  instagram_manage_messages:'instagram_business_manage_messages',
};
export function metaPermissionsForCredential(scopes:string[],credential:MetaCredential):string[]|null{
  if(credential!=='instagram')return [...new Set(scopes)];
  if(scopes.some(scope=>scope.startsWith('instagram_')&&!directInstagram[scope]))return null;
  return [...new Set(scopes.map(scope=>directInstagram[scope]??scope))];
}
