import {fetchTripAdvisorAggregate,parseTripAdvisorWidget,tripAdvisorListing} from '../competitorTripAdvisor.js';

const url='https://www.tripadvisor.com/Attraction_Review-g1-d123-Reviews-Test_Crawl.html';
const title='Test Crawl';
const html=(count='1,234',bubble='49',href=url,name=title)=>`<div id="CDSRATINGWIDGET1"><div class="cdsLocName"><a href="${href}">${name}</a></div><div class="cdsRating"><span class="ui_bubble_rating bubble_${bubble}"></span><span>${count} reviews</span></div></div>`;
const widget=(markup=html())=>'holderElement.innerHTML = '+JSON.stringify(markup)+';';
const originalFetch=global.fetch;
beforeEach(()=>{global.fetch=jest.fn();});
afterEach(()=>{global.fetch=originalFetch;});

it('reads paired overall metrics from the identified widget and ignores outside recommendations',()=>{
  const script=widget(html()+'<div class="cdsRating"><span class="ui_bubble_rating bubble_10"></span>999 reviews</div>')+'\nvar widgetHtml = '+JSON.stringify(html())+';';
  expect(parseTripAdvisorWidget(script,url,title)).toEqual({reviewCount:1234,rating:4.9,ratingMax:5});
});
it('decodes concatenated literals, escaped quotes and entities without evaluating scripts',()=>{
  const name="Test's Crawl & Co";
  const markup=html('12','50',url,"Test&#39;s Crawl &amp; Co");
  const script="globalThis.untrustedWidgetRan=true; holderElement.innerHTML = '"+markup.replace(/'/g,"\\'")+"' + '';";
  expect(parseTripAdvisorWidget(script,url,name)).toEqual({reviewCount:12,rating:5,ratingMax:5});
  expect((globalThis as Record<string,unknown>).untrustedWidgetRan).toBeUndefined();
});
it.each([
  html('12','49',url.replace('-d123-','-d456-')),
  html('12','49',url,'Other crawl'),
  html('12','49',url.replace('www.tripadvisor.com','evil.example')),
])('rejects mismatched location identities or titles',markup=>{
  expect(()=>parseTripAdvisorWidget(widget(markup),url,title)).toThrow('identity or title');
});
it.each(['1.2K','1,23','-1','1.5','001'])('rejects rounded or invalid totals: %s',count=>{
  expect(()=>parseTripAdvisorWidget(widget(html(count)),url,title)).toThrow('exact overall count');
});
it.each(['99','0','5'])('rejects invalid overall ratings: %s',bubble=>{
  expect(()=>parseTripAdvisorWidget(widget(html('12',bubble)),url,title)).toThrow();
});
it('permits a genuine zero count and no rating, but never substitutes an individual review rating',()=>{
  expect(parseTripAdvisorWidget(widget(html('0','00')),url,title)).toEqual({reviewCount:0,rating:null,ratingMax:5});
  expect(()=>parseTripAdvisorWidget(widget(html().replace('ui_bubble_rating bubble_49','individual-review-score')),url,title)).toThrow();
});
it('rejects conflicting layouts and missing or dynamic markup',()=>{
  expect(()=>parseTripAdvisorWidget(widget()+widget(html('1235')),url,title)).toThrow('conflicting');
  expect(()=>parseTripAdvisorWidget('<html>Access denied</html>',url,title)).toThrow('No supported');
  expect(()=>parseTripAdvisorWidget("holderElement.innerHTML = '<div>' + dangerousFunction();",url,title)).toThrow('string literal');
  expect(()=>parseTripAdvisorWidget("holderElement.innerHTML = '<div>'",url,title)).toThrow('incomplete');
});
it('requests only the fixed public widget, without cookies, redirects or review pagination',async()=>{
  jest.mocked(fetch).mockResolvedValue(new Response(widget(),{status:200}));
  await expect(fetchTripAdvisorAggregate(url,title,12000)).resolves.toEqual({reviewCount:1234,rating:4.9,ratingMax:5});
  expect(fetch).toHaveBeenCalledTimes(1);
  const [request,options]=jest.mocked(fetch).mock.calls[0];
  const target=new URL(String(request));
  expect(target.origin).toBe('https://www.tripadvisor.com');
  expect(target.pathname).toBe('/WidgetEmbed-cdsratingsonlywide');
  expect(Object.fromEntries(target.searchParams)).toEqual({locationId:'123',display_version:'2',uniq:'1',lang:'en_US'});
  expect(options?.redirect).toBe('manual');
  expect(Object.keys(options?.headers??{})).toEqual(['User-Agent','Accept']);
});
it.each([403,429,302,500])('stops on HTTP %s without changing transport or following redirects',async status=>{
  jest.mocked(fetch).mockResolvedValue(new Response('unavailable',{status}));
  await expect(fetchTripAdvisorAggregate(url,title,12000)).rejects.toThrow(`HTTP ${status}`);
  expect(fetch).toHaveBeenCalledTimes(1);
});
it('bounds response size',async()=>{
  jest.mocked(fetch).mockResolvedValue(new Response('x'.repeat(512001),{status:200}));
  await expect(fetchTripAdvisorAggregate(url,title,12000)).rejects.toThrow('collection limit');
});
it.each(['https://evil.example/Attraction_Review-d123-Reviews-Crawl.html',url+'#REVIEWS',url.replace('-d123-','-d0-'),url.replace('Attraction_Review','Hotel_Review')])('rejects unsupported listing URLs: %s',value=>{
  expect(()=>tripAdvisorListing(value)).toThrow();
});
it('rejects a configurable endpoint outside the fixed widget route before making a request',async()=>{
  await expect(fetchTripAdvisorAggregate(url,title,12000,'//evil.example/widget')).rejects.toThrow('valid Tripadvisor widget path');
  expect(fetch).not.toHaveBeenCalled();
});
