import { competitorChartData, competitorDiagnostics,competitorPlatformCoverage } from './Competitors';
import type { CompetitorOverview } from '../api/competitors';
import {competitorChartSeries} from '../utils/competitorReviewViews';
import {competitorListingLanguage} from '../utils/competitorListingLanguage';
const fixture:CompetitorOverview={
  config:{enabled:true,hour:8,checksPerDay:4,competitors:[{id:'our',name:'Our Crawl',isOwn:true,enabled:true,listings:[]}]},
  today:'2026-11-17',start:'2026-11-15',timeZone:'Europe/Warsaw',schedule:['02:00','08:00','14:00','20:00'],running:false,
  platforms:[{id:1,name:'Google',slug:'google',isActive:true,platformUrl:'https://google.com/'}],
  sources:[{key:'abc',competitorId:'our',platformId:1,url:'https://google.com/maps/test',label:'Our Crawl',enabled:true,latest:{date:'2026-11-15',reviewCount:20,rating:9,ratingMax:10,observedAt:'2026-11-15T08:00:00Z',method:'manual'},dailyChange:null,check:{status:'failed',checkedAt:'2026-11-17T08:00:00Z',error:'The platform returned HTTP 403.'}}],
  snapshots:[{sourceKey:'abc',date:'2026-11-15',reviewCount:20,rating:9,ratingMax:10,method:'manual',observedAt:'2026-11-15T08:00:00Z'},{sourceKey:'abc',date:'2026-11-17',reviewCount:18,rating:8,ratingMax:10,method:'manual',observedAt:'2026-11-17T08:00:00Z'}],
};
it('keeps missing days blank, preserves decreases and normalizes only the rating chart',()=>{
  expect(competitorChartData(fixture,1,'reviewCount')).toEqual([{date:'2026-11-15',our:20},{date:'2026-11-16',our:null},{date:'2026-11-17',our:18}]);
  expect(competitorChartData(fixture,1,'rating')[0].our).toBe(4.5);
});
it('provides shareable source-specific errors and the last good observation',()=>{
  const diagnostics=JSON.parse(competitorDiagnostics(fixture,fixture.sources[0]));
  expect(diagnostics).toMatchObject({competitor:'Our Crawl',platform:'Google',check:{error:'The platform returned HTTP 403.'},lastSuccessfulObservation:{reviewCount:20}});
  expect(diagnostics).not.toHaveProperty('config');
});
it('distinguishes missing listing setup from failed collection and older observations',()=>{
  const data:CompetitorOverview={...fixture,config:{...fixture.config,competitors:[...fixture.config.competitors,{id:'other',name:'Other Crawl',enabled:true,isOwn:false,listings:[]}]}};
  expect(competitorPlatformCoverage(data,1)).toEqual({total:2,current:0,missing:['Other Crawl'],failed:['Our Crawl']});
});
it('keeps localized Civitatis counts and ratings in separate series without summing or overwriting them',()=>{
  const data:CompetitorOverview=JSON.parse(JSON.stringify(fixture));
  data.sources=['en','es','fr','it','pt'].map((lang,i)=>({...fixture.sources[0],key:`civi-${lang}`,platformId:6,url:`https://www.civitatis.com/${lang}/krakow/pub-crawl/`,check:null,latest:{...fixture.sources[0].latest!,date:data.today,reviewCount:i+3}}));
  data.snapshots=data.sources.map((s,i)=>({...fixture.snapshots[1],sourceKey:s.key,reviewCount:i+3,rating:9.3}));
  const all=competitorChartData(data,6,'reviewCount').at(-1)!;
  expect(all).toMatchObject({'civi-en':3,'civi-es':4,'civi-fr':5,'civi-it':6,'civi-pt':7});
  expect(all).not.toHaveProperty('our');
  expect(competitorChartSeries(data,6).map(s=>s.name)).toContain('Our Crawl · English');
  expect(competitorChartData(data,6,'reviewCount','en').at(-1)).toEqual({date:data.today,our:3});
  expect(competitorChartData(data,6,'rating','en').at(-1)?.our).toBe(4.65);
  expect(competitorPlatformCoverage(data,6).current).toBe(1);
  data.sources[4].latest!.date='2026-11-15';
  expect(competitorPlatformCoverage(data,6).current).toBe(0);
  expect(competitorPlatformCoverage(data,6,'en').current).toBe(1);
  expect(competitorListingLanguage('https://www.civitatis.com/br/cracovia/pub-crawl/')).toBe('pt');
  expect(competitorListingLanguage('https://evil.example/en/')).toBeNull();
});
