import {DomUtils,parseDocument} from 'htmlparser2';
import {competitorListingIdentity,competitorListingLanguage} from '../config/competitorReviewConfig.js';

export type CivitatisPublicReview={id:string;name:string;date:string;rating:number;ratingMax:5;originalLanguage:string;originalComment:string|null;variants:Record<string,{comment:string|null;url:string}>};
export type CivitatisPublicPage={url:string;language:string;title:string;reviewCount:number;rating:number;ratingMax:10;pageTotal:number;partial:boolean;reviews:CivitatisPublicReview[]};
const object=(v:unknown):v is Record<string,unknown>=>Boolean(v)&&typeof v==='object'&&!Array.isArray(v);
const title=(v:unknown)=>String(v??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
const sameUrl=(value:unknown,url:string)=>{try{return typeof value==='string'&&competitorListingIdentity(new URL(value,url).href)===competitorListingIdentity(url);}catch{return false;}};

/** Read JSON data literals from the published React stream. Never execute provider JavaScript. */
function pageRecords(html:string):unknown[]{
  const document=parseDocument(html),records=new Map<string,unknown>();
  for(const script of DomUtils.findAll(e=>e.name==='script',document.children)){
    const text=DomUtils.textContent(script),match=text.match(/^self\.__next_f\.push\((\[[\s\S]*\])\);?$/);if(!match)continue;
    let payload:unknown;try{payload=JSON.parse(match[1]);}catch{continue;}
    if(!Array.isArray(payload)||payload[0]!==1||typeof payload[1]!=='string')continue;
    for(const line of payload[1].split('\n')){
      const colon=line.indexOf(':');if(colon<1||!/^[a-f0-9]+$/.test(line.slice(0,colon)))continue;
      try{records.set(line.slice(0,colon),JSON.parse(line.slice(colon+1)));}catch{/* Modules, functions and non-JSON stream records are not evaluated. */}
      if(records.size>10000)throw new Error('Civitatis review page exceeded its metadata limit.');
    }
  }
  let nodes=0;
  function resolve(value:unknown,depth=0,seen=new Set<string>()):unknown{
    if(depth>32||++nodes>100000)throw new Error('Civitatis review metadata exceeded its structural limit.');
    const reference=typeof value==='string'?value.match(/^\$@?([a-f0-9]+)$/):null;
    if(reference&&records.has(reference[1])){if(seen.has(reference[1]))return null;return resolve(records.get(reference[1]),depth+1,new Set([...seen,reference[1]]));}
    if(Array.isArray(value))return value.map(v=>resolve(v,depth+1,seen));
    if(object(value))return Object.fromEntries(Object.entries(value).map(([k,v])=>[k,resolve(v,depth+1,seen)]));
    return value;
  }
  return [...records.values()].map(v=>resolve(v));
}

export function parseCivitatisPublicReviews(html:string,url:string,expectedTitle:string,providerId:string):CivitatisPublicPage{
  if(!/^[1-9]\d{0,15}$/.test(providerId))throw new Error('Configure the Civitatis review supplier ID in Control Panel.');
  const language=competitorListingLanguage(url);if(!language)throw new Error('Use an approved Civitatis language listing.');
  const document=parseDocument(html),heading=DomUtils.findOne(e=>e.name==='h1',document.children);
  if(!heading||title(DomUtils.textContent(heading))!==title(expectedTitle))throw new Error('Civitatis listing title does not match the approved own-business listing.');
  const values:Record<string,unknown>[]=[];let nodes=0;
  function walk(v:unknown,depth=0):void{if(++nodes>100000||depth>32||!v||typeof v!=='object')return;if(Array.isArray(v)){v.forEach(x=>walk(x,depth+1));return;}values.push(v as Record<string,unknown>);Object.values(v).forEach(x=>walk(x,depth+1));}
  pageRecords(html).forEach(v=>walk(v));
  const activities=values.filter(v=>object(v.canonical)&&sameUrl(v.canonical.url,url)&&sameUrl(v.url,url)&&title(v.title)===title(expectedTitle)&&Array.isArray(v.providers));
  if(activities.length!==1||!(activities[0].providers as unknown[]).some(p=>object(p)&&String(p.id)===providerId))throw new Error('Civitatis activity identity or supplier does not match the approved business.');
  const activity=activities[0],collections=values.filter(v=>sameUrl(v.activityUrl,url)&&object(v.reviews)&&Array.isArray(v.reviews.items));
  if(!collections.length)throw new Error('Civitatis public review data is unavailable; no empty result was substituted.');
  const collection=collections[0],page=collection.reviews as Record<string,unknown>;
  const count=Number(collection.commentsTotal),rating=Number(collection.ratingOf10),pageTotal=Number(page.total);
  if(!Number.isSafeInteger(count)||count<0||!Number.isSafeInteger(pageTotal)||pageTotal<0||!Number.isFinite(rating)||rating<0||rating>10||Number(activity.total_reviews)!==count)throw new Error('Civitatis public review totals are inconsistent.');
  const raw=[...(page.items as unknown[]),...values.filter(v=>String(v.activityId)===String(activity.id)&&object(v.reviewToDisplay)).map(v=>v.reviewToDisplay)];
  const reviews=new Map<string,CivitatisPublicReview>();let skipped=0;
  for(const item of raw){
    if(!object(item)||!/^\d+$/.test(String(item.id??''))){skipped++;continue;}
    if(!object(item.provider)||String(item.provider.id)!==providerId)throw new Error('A Civitatis review belongs to a different supplier.');
    const score=Number(item.score),created=object(item.date)?String(item.date.created_at??''):'';
    const date=created.slice(0,10),name=String(item.name??'').trim();
    if(!name||name.length>255||!Number.isFinite(score)||score<0||score>5||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date){skipped++;continue;}
    const comment=(v:unknown)=>typeof v==='string'&&v.trim()?v.trim():null;
    const original=comment(item.original_comment),translated=comment(item.traveler_comment);
    if((original?.length??0)>100000||(translated?.length??0)>100000){skipped++;continue;}
    const originalLanguage=typeof item.original_lang==='string'&&/^[a-z]{2}(?:-[A-Za-z]{2})?$/.test(item.original_lang)?item.original_lang:language;
    const review:CivitatisPublicReview={id:String(item.id),name,date,rating:score,ratingMax:5,originalLanguage,originalComment:original??(originalLanguage===language?translated:null),variants:{[language]:{comment:translated,url}}};
    const previous=reviews.get(review.id);
    if(previous&&(previous.rating!==review.rating||previous.date!==review.date||previous.name!==review.name))throw new Error('Conflicting versions of the same Civitatis review were returned.');
    reviews.set(review.id,review);
  }
  if(count>0&&!reviews.size)throw new Error('No complete Civitatis reviews could be verified.');
  return {url,language,title:expectedTitle,reviewCount:count,rating,ratingMax:10,pageTotal,partial:skipped>0||reviews.size!==pageTotal,reviews:[...reviews.values()]};
}

export function mergeCivitatisReviews(pages:CivitatisPublicPage[]):CivitatisPublicReview[]{
  const reviews=new Map<string,CivitatisPublicReview>();
  for(const page of pages)for(const review of page.reviews){const previous=reviews.get(review.id);
    if(!previous){reviews.set(review.id,structuredClone(review));continue;}
    if(previous.date!==review.date||previous.rating!==review.rating||previous.name!==review.name||previous.originalLanguage!==review.originalLanguage||(previous.originalComment&&review.originalComment&&previous.originalComment!==review.originalComment))throw new Error('Civitatis language views disagree about the same review.');
    previous.originalComment??=review.originalComment;Object.assign(previous.variants,review.variants);
  }
  return [...reviews.values()].sort((a,b)=>b.date.localeCompare(a.date)||b.id.localeCompare(a.id));
}
