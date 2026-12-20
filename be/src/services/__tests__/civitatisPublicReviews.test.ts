import {mergeCivitatisReviews,parseCivitatisPublicReviews} from '../civitatisPublicReviews.js';
const url='https://www.civitatis.com/en/krakow/pub-crawl/';
const review=(id='101',provider='54913')=>({id,name:'Guest',score:5,provider:{id:provider},date:{created_at:'2026-12-12 09:35:30'},lang:'en',original_lang:'es',original_comment:'Original review',traveler_comment:'Translated review'});
function html(options:{url?:string;provider?:string;items?:unknown[];total?:number;highlight?:unknown;extra?:string}={}){
  const activity={id:'123',title:'Our Crawl',url:options.url??url,canonical:{url:options.url??url},total_reviews:2,providers:[{id:options.provider??'54913'}]};
  const collection={activityUrl:options.url??url,commentsTotal:2,ratingOf10:9.3,reviews:{items:options.items??[review(),review('102')],total:options.total??2,page:1,limit:10}};
  const records=`1:${JSON.stringify(activity)}\n2:${JSON.stringify(collection)}\n3:${JSON.stringify({activityId:'123',reviewToDisplay:options.highlight??review()})}\n`;
  return `<h1>Our Crawl</h1><script>self.__next_f.push(${JSON.stringify([1,records])})</script>${options.extra??''}`;
}
it('reads stable own-business review IDs and merges translations without creating five reviews',()=>{
  const en=parseCivitatisPublicReviews(html(),url,'Our Crawl','54913');
  expect(en.partial).toBe(false);expect(en.reviews).toHaveLength(2);expect(en.reviews[0]).toMatchObject({id:'101',originalComment:'Original review',originalLanguage:'es',rating:5,date:'2026-12-12'});
  const esUrl=url.replace('/en/','/es/');const es=parseCivitatisPublicReviews(html({url:esUrl}),esUrl,'Our Crawl','54913');
  const merged=mergeCivitatisReviews([en,es]);expect(merged).toHaveLength(2);expect(Object.keys(merged[0].variants).sort()).toEqual(['en','es']);
});
it('does not execute scripts and does not invent a complete history from incomplete public data',()=>{
  const marker=globalThis as typeof globalThis&{civitatisUnsafeTest?:boolean};
  const result=parseCivitatisPublicReviews(html({items:['$Lunsupported',review('102')],total:4,extra:'<script>globalThis.civitatisUnsafeTest=true</script>'}),url,'Our Crawl','54913');
  expect(marker.civitatisUnsafeTest).toBeUndefined();expect(result.partial).toBe(true);expect(result.reviews).toHaveLength(2);expect(result.pageTotal).toBe(4);
});
it('rejects another supplier, another listing and renamed products',()=>{
  expect(()=>parseCivitatisPublicReviews(html({provider:'999'}),url,'Our Crawl','54913')).toThrow('supplier');
  expect(()=>parseCivitatisPublicReviews(html({items:[review('101','999')]}),url,'Our Crawl','54913')).toThrow('different supplier');
  expect(()=>parseCivitatisPublicReviews(html({url:url+'other/'}),url,'Our Crawl','54913')).toThrow('identity');
  expect(()=>parseCivitatisPublicReviews(html(),url,'Other Crawl','54913')).toThrow('title');
});
it('rejects conflicting IDs and inconsistent translations instead of silently choosing a version',()=>{
  expect(()=>parseCivitatisPublicReviews(html({items:[review(),{...review(),score:2}]}),url,'Our Crawl','54913')).toThrow('Conflicting');
  const page=parseCivitatisPublicReviews(html(),url,'Our Crawl','54913');
  const other=structuredClone(page);other.reviews[0].rating=1;
  expect(()=>mergeCivitatisReviews([page,other])).toThrow('disagree');
});
