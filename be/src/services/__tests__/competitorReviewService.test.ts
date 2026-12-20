jest.mock('../../config/database.js',()=>({__esModule:true,default:{transaction:jest.fn(),query:jest.fn()}}));
jest.mock('../../models/CompetitorReviewSnapshot.js',()=>({__esModule:true,default:{findAll:jest.fn(),findOne:jest.fn(),upsert:jest.fn()},CompetitorReviewCheck:{findByPk:jest.fn(),findAll:jest.fn(),upsert:jest.fn()}}));
jest.mock('../../models/ReviewPlatform.js',()=>({__esModule:true,default:{findAll:jest.fn()}}));
jest.mock('../../models/AuditLog.js',()=>({__esModule:true,default:{create:jest.fn()}}));
jest.mock('../configService.js',()=>({getConfigValue:jest.fn(),refreshConfigCacheKeys:jest.fn(async()=>{})}));
jest.mock('../competitorReviewFetch.js',()=>({fetchCompetitorListing:jest.fn(),platformListingUrl:jest.fn()}));
jest.mock('../competitorGoogleMaps.js',()=>({fetchGoogleMapsAggregate:jest.fn(),googleListingId:jest.fn()}));
jest.mock('../competitorTripAdvisor.js',()=>({...jest.requireActual('../competitorTripAdvisor.js'),fetchTripAdvisorAggregate:jest.fn()}));
jest.mock('../competitorGetYourGuide.js',()=>({...jest.requireActual('../competitorGetYourGuide.js'),fetchGetYourGuideAggregate:jest.fn()}));
jest.mock('../../utils/logger.js',()=>({__esModule:true,default:{error:jest.fn()}}));

import sequelize from '../../config/database.js';
import Snapshot,{CompetitorReviewCheck as Check} from '../../models/CompetitorReviewSnapshot.js';
import Platform from '../../models/ReviewPlatform.js';
import Audit from '../../models/AuditLog.js';
import {getConfigValue} from '../configService.js';
import {fetchCompetitorListing} from '../competitorReviewFetch.js';
import {fetchGoogleMapsAggregate} from '../competitorGoogleMaps.js';
import {fetchTripAdvisorAggregate} from '../competitorTripAdvisor.js';
import {fetchGetYourGuideAggregate} from '../competitorGetYourGuide.js';
import {COMPETITOR_CONFIG_KEY,DEFAULT_COMPETITOR_TRACKING} from '../../config/competitorReviewConfig.js';
import {competitorCheckSlot} from '../competitorReviewParser.js';
import {competitorOverview,competitorSourceKey,recordCompetitorObservation,runCompetitorChecks} from '../competitorReviewService.js';

const listing={platformId:2,url:'https://www.freetour.com/example/crawl',label:'Test Crawl',method:'public-page' as const,enabled:true};
const config={...DEFAULT_COMPETITOR_TRACKING,checksPerDay:4,competitors:[{...DEFAULT_COMPETITOR_TRACKING.competitors[0],listings:[listing]}]};
const key=competitorSourceKey(config.competitors[0].id,listing);
const now=new Date('2026-11-17T13:05:00Z');
const slot=()=>competitorCheckSlot(now,'Europe/Warsaw',4,8).key;
const mock=(value:unknown)=>value as jest.Mock;

beforeEach(()=>{
  jest.clearAllMocks();jest.useFakeTimers().setSystemTime(now);
  mock(sequelize.transaction).mockImplementation(async(fn:(transaction:object)=>unknown)=>fn({}));
  mock(sequelize.query).mockResolvedValue([[{locked:true}]]);
  mock(Platform.findAll).mockResolvedValue([{id:2,name:'FreeTour',slug:'freetour',platformUrl:null,isActive:true}]);
  mock(getConfigValue).mockImplementation((name:string)=>name===COMPETITOR_CONFIG_KEY?config:name==='SCHED_TZ'?'Europe/Warsaw':undefined);
  mock(Check.findByPk).mockResolvedValue(null);mock(Check.findAll).mockResolvedValue([]);
  mock(Snapshot.findOne).mockResolvedValue(null);mock(Snapshot.findAll).mockResolvedValue([]);
  mock(fetchCompetitorListing).mockResolvedValue(`<script type="application/ld+json">${JSON.stringify({'@type':'TouristAttraction',name:listing.label,url:listing.url,aggregateRating:{reviewCount:40,ratingValue:4.8}})}</script>`);
});
afterEach(()=>jest.useRealTimers());

it('preserves the previous totals when a source fails and saves shareable attempt details',async()=>{
  mock(fetchCompetitorListing).mockRejectedValue(new Error('The platform returned HTTP 403.'));
  await runCompetitorChecks(7);
  expect(Snapshot.upsert).not.toHaveBeenCalled();
  expect(Check.upsert).toHaveBeenCalledWith(expect.objectContaining({sourceKey:key,status:'failed',slotKey:slot(),error:'The platform returned HTTP 403.'}),expect.anything());
  expect(Audit.create).toHaveBeenCalledWith(expect.objectContaining({actorId:7,action:'competitor-review.failed',metaJson:expect.objectContaining({url:listing.url})}),expect.anything());
});
it('deduplicates the due slot, honours the manual cooldown and skips a held distributed lock',async()=>{
  mock(Check.findByPk).mockResolvedValue({slotKey:slot(),checkedAt:new Date(now.getTime()-120000)});
  await runCompetitorChecks(null,true);
  expect(fetchCompetitorListing).not.toHaveBeenCalled();
  mock(Check.findByPk).mockResolvedValue({slotKey:'old',checkedAt:new Date(now.getTime()-1000)});
  await runCompetitorChecks(7);
  expect(fetchCompetitorListing).not.toHaveBeenCalled();
  mock(sequelize.query).mockResolvedValue([[{locked:false}]]);
  await runCompetitorChecks(null,true);
  expect(fetchCompetitorListing).not.toHaveBeenCalled();
});
it('writes an automatic aggregate and its prior value to the audit trail',async()=>{
  mock(Snapshot.findOne).mockResolvedValue({method:'public-page',reviewCount:42,rating:'4.9000'});
  await runCompetitorChecks(7);
  expect(Snapshot.upsert).toHaveBeenCalledWith(expect.objectContaining({reviewCount:40,rating:4.8,snapshotDate:'2026-11-17'}),expect.anything());
  expect(Audit.create).toHaveBeenCalledWith(expect.objectContaining({action:'competitor-review.observed',metaJson:expect.objectContaining({previous:{reviewCount:42,rating:'4.9000'},reviewCount:40})}),expect.anything());
});
it('does not fetch other listings during a single-source retry',async()=>{
  await runCompetitorChecks(7,false,'unrelated-source');
  expect(fetchCompetitorListing).not.toHaveBeenCalled();
  expect(fetchGoogleMapsAggregate).not.toHaveBeenCalled();
  await runCompetitorChecks(7,false,key);
  expect(fetchCompetitorListing).toHaveBeenCalledTimes(1);
});
it('preserves a manual correction against an in-flight same-slot result but allows the next slot',async()=>{
  mock(Snapshot.findOne).mockResolvedValue({method:'manual',reviewCount:45,rating:'4.9000'});
  mock(Check.findByPk).mockResolvedValueOnce(null).mockResolvedValueOnce({slotKey:slot()});
  await runCompetitorChecks(7);
  expect(Snapshot.upsert).not.toHaveBeenCalled();
  mock(Check.findByPk).mockResolvedValue({slotKey:'previous-slot',checkedAt:new Date(now.getTime()-120000)});
  await runCompetitorChecks(null,true);
  expect(Snapshot.upsert).toHaveBeenCalledTimes(1);
});
it('requires an observation reason and rejects a stale configuration identity',async()=>{
  await expect(recordCompetitorObservation(key,{reviewCount:40,rating:4.8,reason:''},7)).rejects.toThrow('Provide a reason');
  await expect(recordCompetitorObservation('old-source',{reviewCount:40,rating:4.8,reason:'Verified listing'},7)).rejects.toThrow('configuration changed');
  await recordCompetitorObservation(key,{reviewCount:40,rating:4.8,reason:'Verified listing'},7);
  expect(Audit.create).toHaveBeenCalledWith(expect.objectContaining({actorId:7,metaJson:expect.objectContaining({method:'manual',reason:'Verified listing'})}),expect.anything());
});
it('retains older latest observations but calculates changes only from consecutive days',async()=>{
  mock(sequelize.query).mockResolvedValue([[{source_key:key,snapshot_date:'2026-10-01',review_count:30,rating:'4.8',rating_max:'5',method:'manual',observed_at:'2026-10-01T08:00:00Z'}]]);
  mock(Snapshot.findAll).mockResolvedValue([{sourceKey:key,snapshotDate:'2026-11-17',reviewCount:40,rating:'4.8',ratingMax:'5',method:'public-page',observedAt:now},{sourceKey:key,snapshotDate:'2026-11-16',reviewCount:42,rating:'4.8',ratingMax:'5',method:'public-page',observedAt:now}]);
  const data=await competitorOverview(7);
  expect(data.sources[0]).toMatchObject({latest:{date:'2026-10-01',reviewCount:30},dailyChange:-2});
  mock(Snapshot.findAll).mockResolvedValue([]);
  expect((await competitorOverview(7)).sources[0].dailyChange).toBeNull();
});
it('collects Google before Tripadvisor and records its provider method accurately',async()=>{
  const tripadvisor={...listing,url:'https://www.tripadvisor.com/Attraction_Review-d123-Reviews-Crawl.html'};
  const google={...listing,platformId:1,url:'https://www.google.com/maps?cid=13029801561964341792',method:'google-maps' as const};
  const configured={...config,competitors:[{...config.competitors[0],listings:[tripadvisor,google]}]};
  mock(Platform.findAll).mockResolvedValue([{id:2,name:'Tripadvisor',slug:'tripadvisor',isActive:true},{id:1,name:'Google',slug:'google',isActive:true}]);
  mock(getConfigValue).mockImplementation((name:string)=>name===COMPETITOR_CONFIG_KEY?configured:name==='SCHED_TZ'?'Europe/Warsaw':name==='SERPAPI_API_KEY'?'private-key':undefined);
  mock(fetchGoogleMapsAggregate).mockResolvedValue({reviewCount:70,rating:4.9,ratingMax:5});
  mock(fetchTripAdvisorAggregate).mockResolvedValue({reviewCount:40,rating:4.8,ratingMax:5});
  await runCompetitorChecks(7);
  expect(mock(fetchGoogleMapsAggregate).mock.invocationCallOrder[0]).toBeLessThan(mock(fetchTripAdvisorAggregate).mock.invocationCallOrder[0]);
  expect(fetchCompetitorListing).not.toHaveBeenCalled();
  expect(fetchTripAdvisorAggregate).toHaveBeenCalledWith(tripadvisor.url,tripadvisor.label,12000,'/WidgetEmbed-cdsratingsonlywide');
  expect(Snapshot.upsert).toHaveBeenCalledWith(expect.objectContaining({method:'google-maps',reviewCount:70}),expect.anything());
  expect(Snapshot.upsert).toHaveBeenCalledWith(expect.objectContaining({reviewCount:40,rating:4.8}),expect.anything());
  expect(Audit.create).toHaveBeenCalledWith(expect.objectContaining({metaJson:expect.objectContaining({collector:'tripadvisor-rating-widget',locationId:123,scope:'overall-listing'})}),expect.anything());
  expect((await competitorOverview(7)).platforms.map(p=>p.slug)).toEqual(['google','tripadvisor']);
});

it('preserves the prior Tripadvisor observation if the widget is blocked',async()=>{
  const tripadvisor={...listing,url:'https://www.tripadvisor.com/Attraction_Review-d123-Reviews-Crawl.html'};
  mock(Platform.findAll).mockResolvedValue([{id:2,name:'Tripadvisor',slug:'tripadvisor',isActive:true}]);
  mock(getConfigValue).mockImplementation((name:string)=>name===COMPETITOR_CONFIG_KEY?{...config,competitors:[{...config.competitors[0],listings:[tripadvisor]}]}:undefined);
  mock(fetchTripAdvisorAggregate).mockRejectedValue(new Error('Tripadvisor rating widget returned HTTP 403; the previous observation is preserved.'));
  await runCompetitorChecks(7);
  expect(Snapshot.upsert).not.toHaveBeenCalled();
  expect(fetchCompetitorListing).not.toHaveBeenCalled();
  expect(Check.upsert).toHaveBeenCalledWith(expect.objectContaining({status:'failed',error:expect.stringContaining('HTTP 403')}),expect.anything());
});

it('uses the exact GetYourGuide activity widget and records its overall scope',async()=>{
  const listingGyg={...listing,platformId:3,url:'https://www.getyourguide.com/example-l1/test-crawl-t456/'};
  mock(Platform.findAll).mockResolvedValue([{id:3,name:'GetYourGuide',slug:'reviews-from-getyourguide',isActive:true}]);
  mock(getConfigValue).mockImplementation((name:string)=>name===COMPETITOR_CONFIG_KEY?{...config,competitors:[{...config.competitors[0],listings:[listingGyg]}]}:undefined);
  mock(fetchGetYourGuideAggregate).mockResolvedValue({reviewCount:129,rating:4.7,ratingMax:5});
  await runCompetitorChecks(7);
  expect(fetchGetYourGuideAggregate).toHaveBeenCalledWith(listingGyg.url,listingGyg.label,12000,'/default/activities.frame');
  expect(fetchCompetitorListing).not.toHaveBeenCalled();
  expect(Snapshot.upsert).toHaveBeenCalledWith(expect.objectContaining({reviewCount:129,rating:4.7}),expect.anything());
  expect(Audit.create).toHaveBeenCalledWith(expect.objectContaining({metaJson:expect.objectContaining({collector:'getyourguide-activity-widget',activityId:456,scope:'overall-activity'})}),expect.anything());
});
