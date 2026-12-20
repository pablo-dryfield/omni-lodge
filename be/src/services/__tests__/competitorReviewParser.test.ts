import { competitorCheckSlot, competitorDay, parseListingAggregate, validateReviewAggregate } from '../competitorReviewParser.js';
import { DEFAULT_COMPETITOR_TRACKING, parseCompetitorTracking, listingUrl } from '../../config/competitorReviewConfig.js';
import { platformListingUrl, publicReviewAddress, robotsAllows } from '../competitorReviewFetch.js';

const url='https://www.tripadvisor.com/Attraction_Review-d123-Reviews-Crawl.html';
const html=(value:unknown)=>`<script type="application/ld+json">${JSON.stringify(value)}</script>`;
const listing={ '@type':'TouristAttraction',url,name:'The Crawl',aggregateRating:{ratingValue:4.9,reviewCount:1234}};
describe('competitor observations',()=>{
  it('reads the exact listing aggregate without counting the downloaded review objects',()=>{
    expect(parseListingAggregate(html({'@graph':[listing,{'@type':'Review',aggregateRating:{ratingValue:1,reviewCount:1}}]}),url,'The Crawl')).toEqual({reviewCount:1234,rating:4.9,ratingMax:5});
  });
  it('rejects related products, conflicting totals and rounded counts',()=>{
    expect(()=>parseListingAggregate(html({'@type':'ItemList',itemListElement:[listing]}),url,'The Crawl')).toThrow('No identifiable');
    expect(()=>parseListingAggregate(html([listing,{...listing,aggregateRating:{ratingValue:4.8,reviewCount:1235}}]),url,'The Crawl')).toThrow('Conflicting');
    expect(()=>validateReviewAggregate({reviewCount:'1.2K',rating:4.9})).toThrow('exact review count');
    expect(()=>validateReviewAggregate({reviewCount:null,rating:4.9})).toThrow();
  });
  it('preserves a real zero without inventing a rating and validates scales',()=>{
    expect(validateReviewAggregate({reviewCount:0,rating:null})).toEqual({reviewCount:0,rating:null,ratingMax:5});
    expect(validateReviewAggregate({reviewCount:20,rating:9.5,ratingMax:10})).toEqual({reviewCount:20,rating:9.5,ratingMax:10});
    expect(()=>validateReviewAggregate({reviewCount:20,rating:null})).toThrow();
    expect(()=>validateReviewAggregate({reviewCount:20,rating:6})).toThrow();
  });
  it('does not confuse a namesake recommendation with the requested listing URL',()=>{
    expect(()=>parseListingAggregate(html({...listing,url:'https://other.example/',name:'Another Crawl'}),url,'The Crawl')).toThrow('No identifiable');
    expect(()=>parseListingAggregate(html({...listing,url:'https://other.example/'}),url,'The Crawl')).toThrow('No identifiable');
    expect(parseListingAggregate(html({...listing,url:undefined}),url,'The Crawl').reviewCount).toBe(1234);
  });
  it('rejects a reused or renamed operator listing even when its old URL still resolves',()=>{
    expect(()=>parseListingAggregate(html({...listing,name:'A Different Operator'}),url,'The Crawl')).toThrow('listing title does not match');
    expect(parseListingAggregate(html({...listing,url:url.replace('Crawl.html','Renamed_Slug.html')}),url,'The Crawl').reviewCount).toBe(1234);
  });
  it('does not turn conflicting FreeTour empty-rating/count markup into a false zero',()=>{
    expect(()=>parseListingAggregate('<h1>The Crawl</h1><span class="tour-rating__empty">Be the first to review</span><div data-count="3081"></div>','https://www.freetour.com/krakow/crawl','The Crawl')).toThrow('conflicting review information');
  });
});
describe('evenly distributed checks',()=>{
  it('spaces four checks six hours apart with an anchor and catches up only the latest slot',()=>{
    const slot=competitorCheckSlot(new Date('2026-11-17T14:05:00Z'),'Europe/Warsaw',4,8);
    expect(slot.times).toEqual(['02:00','08:00','14:00','20:00']);
    expect(slot.key).toBe('2026-11-17@14:00/4/8');
    expect(competitorCheckSlot(new Date('2026-11-17T00:00:00Z'),'Europe/Warsaw',4,8).key).toBe('2026-11-16@20:00/4/8');
  });
  it('supports frequencies that do not divide 24 and does not duplicate a fall-back local slot',()=>{
    const times=competitorCheckSlot(new Date('2026-11-17T12:00:00Z'),'Europe/Warsaw',7,0).times;
    expect(times).toHaveLength(7);expect(new Set(times).size).toBe(7);
    const first=competitorCheckSlot(new Date('2026-10-25T00:30:00Z'),'Europe/Warsaw',24,0);
    const repeated=competitorCheckSlot(new Date('2026-10-25T01:30:00Z'),'Europe/Warsaw',24,0);
    expect(first.key).toBe(repeated.key);
    expect(competitorDay(new Date('2026-11-16T23:30:00Z'),'Europe/Warsaw')).toBe('2026-11-17');
  });
});
describe('configuration and network boundaries',()=>{
  it('requires valid recurrence and one listing per platform per competitor',()=>{
    expect(parseCompetitorTracking(DEFAULT_COMPETITOR_TRACKING).competitors).toHaveLength(4);
    expect(()=>parseCompetitorTracking({...DEFAULT_COMPETITOR_TRACKING,checksPerDay:0})).toThrow('1 and 24');
    const source={platformId:1,url,label:'The Crawl',enabled:true,method:'public-page'};
    expect(()=>parseCompetitorTracking({...DEFAULT_COMPETITOR_TRACKING,competitors:[{...DEFAULT_COMPETITOR_TRACKING.competitors[0],listings:[source,source]}]})).toThrow('only once');
    expect(()=>parseCompetitorTracking({...DEFAULT_COMPETITOR_TRACKING,competitors:[{...DEFAULT_COMPETITOR_TRACKING.competitors[0],listings:[source]},{...DEFAULT_COMPETITOR_TRACKING.competitors[1],listings:[{...source,url:url.replace('Crawl.html','Another_Slug.html')}]}]})).toThrow('same listing');
  });
  it('keeps five Civitatis languages as separate sources and rejects duplicate language variants',()=>{
    const languages=['en','es','fr','it','pt'];
    const source={platformId:6,label:'Pub Crawl',enabled:true,method:'public-page'};
    const listings=languages.map(language=>({...source,url:`https://www.civitatis.com/${language}/krakow/pub-crawl/`}));
    const config={...DEFAULT_COMPETITOR_TRACKING,competitors:[{...DEFAULT_COMPETITOR_TRACKING.competitors[0],listings}]};
    expect(parseCompetitorTracking(config).competitors[0].listings).toHaveLength(5);
    expect(()=>parseCompetitorTracking({...config,competitors:[{...config.competitors[0],listings:[...listings,{...source,url:'https://www.civitatis.com/ar/krakow/pub-crawl/'}]}]})).toThrow('only once');
    expect(()=>parseCompetitorTracking({...config,competitors:[...config.competitors,{...DEFAULT_COMPETITOR_TRACKING.competitors[1],listings:[listings[0]]}]})).toThrow('same listing');
  });
  it('rejects credentials, cross-platform redirects and private or mapped network addresses',()=>{
    expect(()=>listingUrl('https://example.com/?api_key=secret')).toThrow('credentials');
    expect(()=>platformListingUrl('https://evil.example/listing','https://tripadvisor.com/')).toThrow('configured review platform');
    for(const ip of ['127.0.0.1','10.0.0.1','169.254.169.254','::1','::ffff:127.0.0.1','2002:7f00:1::'])expect(publicReviewAddress(ip)).toBe(false);
    expect(publicReviewAddress('8.8.8.8')).toBe(true);
  });
  it('honours robots disallow, more specific allow and this crawler’s rules',()=>{
    expect(robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/public','/private/secret')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /private\nAllow: /private/public','/private/public/a')).toBe(true);
    expect(robotsAllows('User-agent: OmniLodgeCompetitorMonitor\nDisallow: /\nUser-agent: *\nAllow: /','/tour')).toBe(false);
    expect(robotsAllows('User-agent: *\nDisallow: /*?secret=$','/tour?secret=')).toBe(false);
  });
});
