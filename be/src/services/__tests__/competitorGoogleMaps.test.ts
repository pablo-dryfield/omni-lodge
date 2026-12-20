import {googleListingId,parseGoogleMapsAggregate,fetchGoogleMapsAggregate} from '../competitorGoogleMaps.js';
import {competitorPlatformPriority} from '../../config/competitorReviewConfig.js';

const url='https://www.google.com/maps?cid=13029801561964341792';
const place={title:'Krawl Through Krakow - Pub crawl',data_id:'0x47165bf213d4292f:0xb4d3277c5ab6ea20',data_cid:'13029801561964341792',place_id:'ChIJLynUE_JbFkcRIOq2Wnwn07Q',reviews:2472,rating:5};
const originalFetch=global.fetch;
afterEach(()=>{global.fetch=originalFetch;});

it('prioritizes Google, Tripadvisor, GetYourGuide, Airbnb and then other configured platforms',()=>{
  expect(['airbnb','civitatis','reviews-from-getyourguide','google','tripadvisor','freetour'].map(slug=>({slug,name:slug})).sort((a,b)=>competitorPlatformPriority(a)-competitorPlatformPriority(b)).map(p=>p.slug)).toEqual(['google','tripadvisor','reviews-from-getyourguide','airbnb','civitatis','freetour']);
});
it('requires an exact Google Maps CID or place ID, preserving 64-bit identifiers',()=>{
  expect(googleListingId(url)).toEqual({parameter:'data_cid',value:'13029801561964341792'});
  expect(googleListingId('https://www.google.com/maps/search/?api=1&query_place_id=ChIJLynUE_JbFkcRIOq2Wnwn07Q')).toEqual({parameter:'place_id',value:place.place_id});
  for(const candidate of ['https://evil.example/maps?cid=123','https://www.google.com/maps?q=Krakow','https://maps.app.goo.gl/abcdef','https://www.google.com/maps?cid=18446744073709551616'])expect(()=>googleListingId(candidate)).toThrow('Google Maps');
});
it('uses only the requested place aggregate and rejects namesakes, missing and rounded totals',()=>{
  expect(parseGoogleMapsAggregate({place_results:{...place,people_also_search_for:[{rating:1,reviews:999}]}},url,place.title)).toEqual({reviewCount:2472,rating:5,ratingMax:5});
  expect(()=>parseGoogleMapsAggregate({place_results:{...place,data_cid:'123'}},url,place.title)).toThrow('identity or title');
  expect(()=>parseGoogleMapsAggregate({place_results:{...place,title:'Another Crawl'}},url,place.title)).toThrow('identity or title');
  expect(()=>parseGoogleMapsAggregate({local_results:[place]},url,place.title)).toThrow('exact Google Maps place');
  expect(()=>parseGoogleMapsAggregate({place_results:{...place,reviews:'2.5K'}},url,place.title)).toThrow('exact review count');
  const exactHex='0x0:0x'+BigInt('13029801561964341792').toString(16);
  expect(parseGoogleMapsAggregate({place_results:{...place,data_cid:Number('13029801561964341792'),data_id:exactHex}},url,place.title).reviewCount).toBe(2472);
});
it('checks place IDs independently of CIDs',()=>{
  const link='https://www.google.com/maps/search/?api=1&query_place_id='+place.place_id;
  expect(parseGoogleMapsAggregate({place_results:place},link,place.title).reviewCount).toBe(2472);
  expect(()=>parseGoogleMapsAggregate({place_results:{...place,place_id:'wrong-place'}},link,place.title)).toThrow('identity or title');
});
it('requests a fresh exact place using the shared credential and exposes only validated totals',async()=>{
  const fetch=jest.fn<ReturnType<typeof global.fetch>,Parameters<typeof global.fetch>>(async()=>new Response(JSON.stringify({place_results:place}),{status:200}));global.fetch=fetch as typeof global.fetch;
  expect(await fetchGoogleMapsAggregate(url,place.title,'private-test-key',45000)).toEqual({reviewCount:2472,rating:5,ratingMax:5});
  const called=new URL(String(fetch.mock.calls[0]?.[0]));
  expect(called.origin).toBe('https://serpapi.com');expect(called.searchParams.get('data_cid')).toBe('13029801561964341792');expect(called.searchParams.get('no_cache')).toBe('true');
});
it('shows actionable quota and authentication errors without copying provider payload secrets',async()=>{
  global.fetch=jest.fn(async()=>new Response(JSON.stringify({error:'Quota exceeded: private-test-key'}),{status:429})) as typeof global.fetch;
  await expect(fetchGoogleMapsAggregate(url,place.title,'private-test-key',45000)).rejects.toThrow('search quota is exhausted');
  global.fetch=jest.fn(async()=>new Response(JSON.stringify({error:'Invalid API key private-test-key'}),{status:401})) as typeof global.fetch;
  await expect(fetchGoogleMapsAggregate(url,place.title,'private-test-key',45000)).rejects.toThrow('authentication failed');
  global.fetch=jest.fn(async()=>{throw Error('URL contains private-test-key');}) as typeof global.fetch;
  await expect(fetchGoogleMapsAggregate(url,place.title,'private-test-key',45000)).rejects.toThrow('failed or timed out');
  await expect(fetchGoogleMapsAggregate(url,place.title,'',45000)).rejects.toThrow('SERPAPI_API_KEY');
});
