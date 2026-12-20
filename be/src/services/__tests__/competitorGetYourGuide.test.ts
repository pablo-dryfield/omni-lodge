import {fetchGetYourGuideAggregate,getYourGuideListing,parseGetYourGuideWidget} from '../competitorGetYourGuide.js';

const url='https://www.getyourguide.com/example-l1/test-crawl-t456/';
const title='Test Crawl';
const activity=(id=456,name=title,count:unknown=129,rating:unknown=4.7,activityUrl=url)=>({tourId:[0,id],title:[0,name],reviewCount:[0,count],stars:[0,rating],urlToAdp:[0,activityUrl]});
function widget(activities=[activity()]){
  const props={widgetJson:[0,{$global:[0,{visitorId:[0,'discarded']}],activities:[1,activities.map(value=>[0,value])]}]};
  const escaped=JSON.stringify(props).replace(/&/g,'&amp;').replace(/"/g,'&quot;');
  return `<astro-island component-url="https://cdn.getyourguide.com/pwa/_astro/ActivityWidget.test.js" props="${escaped}"><script>globalThis.untrustedWidgetRan=true</script></astro-island>`;
}
const originalFetch=global.fetch;
beforeEach(()=>{global.fetch=jest.fn();});
afterEach(()=>{global.fetch=originalFetch;});

it('reads exact paired activity totals and ignores recommendations, tracking metadata and scripts',()=>{
  const value=parseGetYourGuideWidget(widget([activity(999,'Other activity',9999,5),activity()]),url,title);
  expect(value).toEqual({reviewCount:129,rating:4.7,ratingMax:5});
  expect(Object.keys(value)).toEqual(['reviewCount','rating','ratingMax']);
  expect((globalThis as Record<string,unknown>).untrustedWidgetRan).toBeUndefined();
});
it.each([
  activity(456,'Other activity'),
  activity(456,title,129,4.7,url.replace('-t456/','-t789/')),
  activity(456,title,129,4.7,url.replace('www.getyourguide.com','evil.example')),
])('rejects mismatched titles and canonical activity URLs',row=>{
  expect(()=>parseGetYourGuideWidget(widget([row]),url,title)).toThrow();
});
it.each(['129','1.2K',-1,1.5,2147483648])('rejects rounded, non-numeric and invalid totals: %s',count=>{
  expect(()=>parseGetYourGuideWidget(widget([activity(456,title,count)]),url,title)).toThrow();
});
it.each([null,'4.7',0,6])('rejects missing or invalid overall ratings: %s',rating=>{
  expect(()=>parseGetYourGuideWidget(widget([activity(456,title,129,rating)]),url,title)).toThrow();
});
it('does not use a recommendation when the requested activity is missing, or conflicting layouts',()=>{
  expect(()=>parseGetYourGuideWidget(widget([activity(999)]),url,title)).toThrow('missing or conflicting');
  expect(()=>parseGetYourGuideWidget(widget()+widget([activity(456,title,130)]),url,title)).toThrow('conflicting');
  expect(()=>parseGetYourGuideWidget('<html>Access denied</html>',url,title)).toThrow('missing or conflicting');
});
it('validates structured widget metadata rather than visible unassociated numbers',()=>{
  expect(()=>parseGetYourGuideWidget(widget().replace('widgetJson','otherJson'),url,title)).toThrow('format changed');
  expect(()=>parseGetYourGuideWidget(widget().replace('cdn.getyourguide.com','evil.example'),url,title)).toThrow('missing or conflicting');
});
it('requests only the fixed activity widget without affiliate IDs, cookies or scripts',async()=>{
  jest.mocked(fetch).mockResolvedValue(new Response(widget(),{status:200}));
  await expect(fetchGetYourGuideAggregate(url,title,12000)).resolves.toEqual({reviewCount:129,rating:4.7,ratingMax:5});
  expect(fetch).toHaveBeenCalledTimes(1);
  const [request,options]=jest.mocked(fetch).mock.calls[0];
  const target=new URL(String(request));
  expect(target.origin).toBe('https://widget.getyourguide.com');
  expect(target.pathname).toBe('/default/activities.frame');
  expect(Object.fromEntries(target.searchParams)).toEqual({tour_ids:'456',locale_code:'en-US',number_of_items:'1'});
  expect(options?.redirect).toBe('manual');
  expect(Object.keys(options?.headers??{})).toEqual(['User-Agent','Accept']);
});
it('keeps blocked responses as explicit failures',async()=>{
  jest.mocked(fetch).mockResolvedValue(new Response('unavailable',{status:403}));
  await expect(fetchGetYourGuideAggregate(url,title,12000)).rejects.toThrow('GetYourGuide rating widget returned HTTP 403');
});
it.each(['https://evil.example/krakow-l40/test-t456/',url+'#reviews',url.replace('-t456/','-t0/')])('refuses unsupported listing URLs: %s',value=>{
  expect(()=>getYourGuideListing(value)).toThrow();
});
it('refuses an arbitrary configured endpoint before sending requests',async()=>{
  await expect(fetchGetYourGuideAggregate(url,title,12000,'https://evil.example/data')).rejects.toThrow('valid GetYourGuide widget path');
  expect(fetch).not.toHaveBeenCalled();
});
