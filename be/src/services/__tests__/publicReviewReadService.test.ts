jest.mock('../competitorReviewService.js',()=>({loadCompetitorTracking:jest.fn()}));
jest.mock('../competitorReviewFetch.js',()=>({fetchCompetitorListing:jest.fn()}));
jest.mock('../configService.js',()=>({getConfigValue:jest.fn(),refreshConfigCacheKeys:jest.fn()}));
jest.mock('../civitatisPublicReviews.js',()=>({parseCivitatisPublicReviews:jest.fn(()=>({url:'https://www.civitatis.com/en/krakow/pub-crawl/',language:'en',title:'Own Crawl',reviewCount:1,rating:9,ratingMax:10,pageTotal:2,partial:true,reviews:[{id:'100'}]})),mergeCivitatisReviews:jest.fn(()=>[{id:'100'}])}));
import {readOwnPublicReviews} from '../publicReviewReadService.js';
import {loadCompetitorTracking} from '../competitorReviewService.js';
import {fetchCompetitorListing} from '../competitorReviewFetch.js';
import {getConfigValue} from '../configService.js';
let clock=1000000000;
const listing=(platformId:number,url:string,label='Own Crawl')=>({platformId,url,label,method:'public-page',enabled:true});
const config=()=>({enabled:true,hour:8,checksPerDay:1,competitors:[{id:'own',name:'Own',isOwn:true,enabled:true,listings:[listing(6,'https://www.civitatis.com/en/krakow/pub-crawl/'),listing(4,'https://www.freetour.com/krakow/own'),listing(2,'https://www.tripadvisor.com/Attraction_Review-g274772-d2725527-Reviews-Crawl.html')]},{id:'other',name:'Other',isOwn:false,enabled:true,listings:[listing(6,'https://www.civitatis.com/en/krakow/other/')]}]});
beforeEach(()=>{jest.clearAllMocks();clock+=100000;jest.spyOn(Date,'now').mockImplementation(()=>clock);(loadCompetitorTracking as jest.Mock).mockResolvedValue(config());(getConfigValue as jest.Mock).mockImplementation(key=>({PUBLIC_REVIEW_READ_TIMEOUT_MS:12000,PUBLIC_REVIEW_READ_CACHE_SECONDS:60,CIVITATIS_REVIEWS_PROVIDER_ID:'54913'} as Record<string,unknown>)[key]);(fetchCompetitorListing as jest.Mock).mockResolvedValue('<html>public fixture</html>');});
afterEach(()=>jest.restoreAllMocks());
it('fetches only approved own-business sources and shares in-flight/cached reads between viewers',async()=>{
  const [first,second]=await Promise.all([readOwnPublicReviews('civitatis'),readOwnPublicReviews('civitatis')]);
  expect(first).toEqual(second);expect(fetchCompetitorListing).toHaveBeenCalledTimes(1);expect(fetchCompetitorListing).toHaveBeenCalledWith('https://www.civitatis.com/en/krakow/pub-crawl/','https://www.civitatis.com',12000);
  await readOwnPublicReviews('civitatis');expect(fetchCompetitorListing).toHaveBeenCalledTimes(1);
  const changed=config();changed.competitors[0].listings[0].url='https://www.civitatis.com/es/cracovia/pub-crawl-cracovia/';(loadCompetitorTracking as jest.Mock).mockResolvedValue(changed);
  await readOwnPublicReviews('civitatis');expect(fetchCompetitorListing).toHaveBeenCalledTimes(2);
});
it('does not cache failed requests or substitute a successful empty review list',async()=>{
  (fetchCompetitorListing as jest.Mock).mockRejectedValueOnce(new Error('HTTP 403'));
  await expect(readOwnPublicReviews('civitatis')).rejects.toThrow('HTTP 403');
  const result=await readOwnPublicReviews('civitatis');expect(result).toMatchObject({partial:true,reviews:[{id:'100'}]});expect(fetchCompetitorListing).toHaveBeenCalledTimes(2);
});
it('links the FreeTour view only to the same verified own-business Tripadvisor listing',async()=>{
  (fetchCompetitorListing as jest.Mock).mockResolvedValue('<h1>Own Crawl</h1><span class="tour-rating__empty">Be the first to review</span><div id="reviews-container" data-count="3081"></div><a href="https://www.tripadvisor.com/Attraction_Review-g274772-d2725527-Reviews-Crawl.html">See all reviews</a>');
  expect(await readOwnPublicReviews('freetour')).toMatchObject({provider:'freetour',mode:'tripadvisor',displayedExternalCount:3081});
  clock+=100000;(fetchCompetitorListing as jest.Mock).mockResolvedValue('<h1>Own Crawl</h1><span class="tour-rating__empty">Be the first to review</span><a href="https://www.tripadvisor.com/Attraction_Review-g274772-d999-Reviews-Other.html">See all reviews</a>');
  await expect(readOwnPublicReviews('freetour')).rejects.toThrow('source could not be verified');
});
