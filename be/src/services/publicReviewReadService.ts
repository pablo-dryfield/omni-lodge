import {DomUtils,parseDocument} from 'htmlparser2';
import {fetchCompetitorListing} from './competitorReviewFetch.js';
import {loadCompetitorTracking} from './competitorReviewService.js';
import {getConfigValue,refreshConfigCacheKeys} from './configService.js';
import {parseCivitatisPublicReviews,mergeCivitatisReviews,type CivitatisPublicPage,type CivitatisPublicReview} from './civitatisPublicReviews.js';
import {tripAdvisorListing} from './competitorTripAdvisor.js';

export type OwnCivitatisReviews={provider:'civitatis';observedAt:string;partial:boolean;sources:Array<Omit<CivitatisPublicPage,'reviews'>>;reviews:CivitatisPublicReview[]};
export type OwnFreeTourReviews={provider:'freetour';mode:'tripadvisor';observedAt:string;sourceUrl:string;tripadvisorUrl:string;displayedExternalCount:number|null};
type OwnPublicReviews=OwnCivitatisReviews|OwnFreeTourReviews;
const cache=new Map<string,{key:string;expires:number;data:OwnPublicReviews}>(),pending=new Map<string,Promise<OwnPublicReviews>>();
const keys=['PUBLIC_REVIEW_READ_TIMEOUT_MS','PUBLIC_REVIEW_READ_CACHE_SECONDS','CIVITATIS_REVIEWS_PROVIDER_ID'];
export function readOwnPublicReviews(provider:'civitatis'):Promise<OwnCivitatisReviews>;
export function readOwnPublicReviews(provider:'freetour'):Promise<OwnFreeTourReviews>;
export function readOwnPublicReviews(provider:'civitatis'|'freetour'):Promise<OwnPublicReviews>;
export async function readOwnPublicReviews(provider:'civitatis'|'freetour'):Promise<OwnPublicReviews>{
  await refreshConfigCacheKeys(keys);const config=await loadCompetitorTracking();
  const own=config.competitors.find(c=>c.isOwn&&c.enabled);if(!own)throw new Error('Configure the own-business listings in Competitors first.');
  const listings=own.listings.filter(l=>l.enabled&&l.method==='public-page'&&['www.'+provider+'.com',provider+'.com'].includes(new URL(l.url).hostname));
  if(!listings.length)throw new Error(`Configure the own-business ${provider} listing in Competitors first.`);
  const timeout=Number(getConfigValue(keys[0])??12000),seconds=Number(getConfigValue(keys[1])??60),supplier=String(getConfigValue(keys[2])??'54913');
  const ownTripadvisor=own.listings.find(l=>['www.tripadvisor.com','tripadvisor.com'].includes(new URL(l.url).hostname));
  const key=JSON.stringify([provider,listings,timeout,seconds,supplier,ownTripadvisor?.url]);
  const previous=cache.get(provider);if(previous?.key===key&&previous.expires>Date.now())return previous.data;
  const inflight=pending.get(key);if(inflight)return inflight;
  const work=(async()=>{
    let result:OwnPublicReviews;
    if(provider==='civitatis'){
      const pages=await Promise.all(listings.map(async l=>parseCivitatisPublicReviews(await fetchCompetitorListing(l.url,'https://www.civitatis.com',timeout),l.url,l.label,supplier)));
      result={provider,observedAt:new Date().toISOString(),partial:pages.some(p=>p.partial),sources:pages.map(({reviews,...source})=>source),reviews:mergeCivitatisReviews(pages)};
    }else{
      const listing=listings[0],html=await fetchCompetitorListing(listing.url,'https://www.freetour.com',timeout),document=parseDocument(html);
      const heading=DomUtils.findOne(e=>e.name==='h1',document.children),normalize=(v:string)=>v.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
      if(!heading||normalize(DomUtils.textContent(heading))!==normalize(listing.label))throw new Error('FreeTour title does not match the approved own-business listing.');
      const nativeEmpty=DomUtils.findOne(e=>(e.attribs.class??'').split(/\s+/).includes('tour-rating__empty'),document.children);
      const links=DomUtils.findAll(e=>e.name==='a'&&Boolean(e.attribs.href),document.children).filter(e=>{try{return tripAdvisorListing(e.attribs.href).locationId===tripAdvisorListing(ownTripadvisor?.url??'').locationId;}catch{return false;}});
      if(!nativeEmpty||!ownTripadvisor||!links.length)throw new Error('The FreeTour review source could not be verified. Open the listing for its native reviews; no unrelated archive was substituted.');
      const container=DomUtils.findOne(e=>e.attribs.id==='reviews-container',document.children),count=Number(container?.attribs['data-count']);
      result={provider,mode:'tripadvisor',observedAt:new Date().toISOString(),sourceUrl:listing.url,tripadvisorUrl:ownTripadvisor.url,displayedExternalCount:Number.isSafeInteger(count)&&count>=0?count:null};
    }
    cache.set(provider,{key,expires:Date.now()+seconds*1000,data:result});return result;
  })();pending.set(key,work);
  try{return await work;}finally{pending.delete(key);}
}
