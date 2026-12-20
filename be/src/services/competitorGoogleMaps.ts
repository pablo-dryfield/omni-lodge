import {listingUrl} from '../config/competitorReviewConfig.js';
import {validateReviewAggregate,type ReviewAggregate} from './competitorReviewParser.js';

type GoogleListingId={parameter:'data_cid'|'place_id';value:string};
export function googleListingId(value:string):GoogleListingId {
  const url=new URL(listingUrl(value));
  if(!['google.com','www.google.com','maps.google.com'].includes(url.hostname)||!/^\/maps(?:\/|$)/.test(url.pathname))throw new Error('Use a full Google Maps listing URL containing cid or query_place_id.');
  const cid=url.searchParams.get('cid');
  if(cid&&/^\d{1,20}$/.test(cid)&&BigInt(cid)>0n&&BigInt(cid)<=18446744073709551615n)return {parameter:'data_cid',value:cid};
  const id=url.searchParams.get('query_place_id')??url.searchParams.get('place_id');
  if(id&&/^[A-Za-z0-9_-]{10,240}$/.test(id))return {parameter:'place_id',value:id};
  throw new Error('Use a full Google Maps listing URL containing its exact cid or query_place_id; a name search or shortened link cannot identify the business safely.');
}
const title=(value:unknown)=>String(value??'').normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^\p{L}\p{N}]+/gu,' ').trim();
function resultCid(row:Record<string,unknown>):string|null {
  if(typeof row.data_cid==='string'&&/^\d+$/.test(row.data_cid))return row.data_cid;
  if(typeof row.data_cid==='number'&&Number.isSafeInteger(row.data_cid))return String(row.data_cid);
  const hex=typeof row.data_id==='string'?row.data_id.match(/:0x([\da-f]+)$/i)?.[1]:null;
  return hex?BigInt('0x'+hex).toString():null;
}
export function parseGoogleMapsAggregate(payload:Record<string,unknown>,url:string,expectedTitle:string):ReviewAggregate {
  const id=googleListingId(url),row=payload.place_results;
  if(!row||typeof row!=='object'||Array.isArray(row))throw new Error('SerpApi did not return an exact Google Maps place result. No total was saved.');
  const place=row as Record<string,unknown>;
  if((id.parameter==='place_id'?place.place_id!==id.value:resultCid(place)!==id.value)||title(place.title)!==title(expectedTitle))throw new Error('The Google Maps listing identity or title does not match. Verify the configured business before collecting totals.');
  // Only the selected place's aggregate, never recommendations or individual review objects.
  return validateReviewAggregate({reviewCount:place.reviews,rating:place.rating,ratingMax:5});
}
export async function fetchGoogleMapsAggregate(url:string,expectedTitle:string,key:string,timeout:number):Promise<ReviewAggregate> {
  if(!key.trim())throw new Error('Google collection needs SERPAPI_API_KEY in Settings / Control Panel.');
  const id=googleListingId(url);
  const params=new URLSearchParams({engine:'google_maps',[id.parameter]:id.value,hl:'en',api_key:key.trim(),no_cache:'true'});
  let response:Response;
  try{response=await fetch('https://serpapi.com/search.json?'+params,{headers:{Accept:'application/json'},redirect:'error',signal:AbortSignal.timeout(timeout)});}
  catch{throw new Error('The Google Maps provider request failed or timed out. Check connectivity and the Google request timeout in Control Panel.');}
  let payload:Record<string,unknown>;
  try{
    const reader=response.body?.getReader();if(!reader)throw new Error();
    const chunks:Uint8Array[]=[];let size=0;
    try{for(;;){const part=await reader.read();if(part.done)break;size+=part.value.length;if(size>2500000)throw new Error();chunks.push(part.value);}}finally{await reader.cancel().catch(()=>{});}
    payload=JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string,unknown>;
    if(!payload||typeof payload!=='object'||Array.isArray(payload))throw new Error();
  }catch{throw new Error(`The Google Maps provider returned an unreadable response (HTTP ${response.status}).`);}
  if(!response.ok||payload.error){
    // Provider payloads/URLs can echo credentials. Return only known safe categories.
    const detail=typeof payload.error==='string'?payload.error:'';
    if(response.status===429||/quota|credit|search.*limit|run out|exceed/i.test(detail))throw new Error('SerpApi search quota is exhausted. Review the shared SEO quota and competitor check frequency in Control Panel.');
    if(response.status===401||/api.?key|authenticat/i.test(detail))throw new Error('SerpApi authentication failed. Check SERPAPI_API_KEY in Control Panel.');
    throw new Error(`Google Maps collection failed at SerpApi (HTTP ${response.status}). No total was saved.`);
  }
  return parseGoogleMapsAggregate(payload,url,expectedTitle);
}
