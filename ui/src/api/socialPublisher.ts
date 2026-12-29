import axios from '../utils/axiosInstance';
export type PublisherPlatform='instagram'|'facebook'|'threads';
export type PublisherStatus={enabled:boolean;originConfigured:boolean;connected:boolean;platforms:{platform:PublisherPlatform;connected:boolean;accountId:string|null;error:string|null}[];writesEnabled:boolean;canApprove:boolean;canReview:boolean;actorId:number;maxDays:number;maxCaption:number;maxBytes:number;previewHours:number;timezone:string};
export type PublicationSelection={platform:PublisherPlatform;assetIds:number[];caption:string;altTexts:Record<string,string>;shareToFeed:boolean;publishAt:string};
export type Publication={id:string;contentId:number;platform:PublisherPlatform;status:'preview'|'approved'|'processing'|'published'|'failed'|'unknown'|'cancelled'|'blocked'|'missed';actorId:number;approvedBy:number|null;title:string;format:'image'|'reel'|'carousel';digest:string;
  selection:PublicationSelection&{immediate:boolean};files:{assetId:number;name:string;kind:'final_image'|'final_video';mime:string;bytes:number;width?:number;height?:number}[];
  publishAt:string;approvedAt:string|null;startedAt:string|null;publishedAt:string|null;createdAt:string;mediaId:string|null;permalink:string|null;error:string|null;reviewedAt:string|null;reviewReason:string|null};
export type PublicationMetrics={views:number|null;reach:number|null;interactions:number|null;likes:number|null;comments:number|null;reactions:number|null;shares:number|null;replies:number|null;reposts:number|null;quotes:number|null};
export type PublicationInsight={id:string;observedAt:string;metrics:PublicationMetrics;error:string|null};
export type PublicationQueueParams={q?:string;status?:string;offset:number;limit:number;sort:'publishAt'|'createdAt'|'title'|'status';direction:'asc'|'desc'};
const root='/social-media/publishing';
export const publisherApi={
  status:async()=>(await axios.get<PublisherStatus>(root+'/status')).data,
  list:async(params:PublicationQueueParams)=>(await axios.get<{rows:Publication[];total:number}>(root,{params})).data,
  get:async(id:string)=>(await axios.get<Publication>(root+'/'+id)).data,
  forContent:async(id:number)=>(await axios.get<{rows:Publication[]}>(root+'/content/'+id)).data,
  prepare:async(id:number,requestId:string,selection:PublicationSelection)=>(await axios.post<Publication>(root+'/content/'+id+'/preview',{id:requestId,selection},{timeout:300000})).data,
  approve:async(job:Publication)=>(await axios.post<Publication>(root+'/'+job.id+'/approve',{digest:job.digest,confirmed:true})).data,
  cancel:async(id:string,reason:string)=>(await axios.post<Publication>(root+'/'+id+'/cancel',{reason})).data,
  review:async(id:string,reason:string)=>(await axios.post<Publication>(root+'/'+id+'/review',{reason,confirmed:true})).data,
  media:async(id:string,index:number)=>(await axios.get<Blob>(root+'/'+id+'/files/'+index,{responseType:'blob',timeout:300000})).data,
  insights:async(id:string)=>(await axios.get<{cached:boolean;rows:PublicationInsight[]}>(root+'/'+id+'/insights')).data,
  refreshInsights:async(id:string)=>(await axios.post<{cached:boolean;rows:PublicationInsight[]}>(root+'/'+id+'/insights/refresh',{})).data,
};
