import {parsePublisherSelection,publisherContentHash,publisherHash,publisherOrigin,type PublisherBrief} from './socialPublisherPolicy.js';
import {publicationAssetStep,publicationPublishStep,publicationPermalink,validPublicationId} from './socialPublisherPlan.js';
import type {Publication,PublisherSnapshot} from './socialPublisherService.js';
const asset=(id:number,kind='final_image')=>({id,kind,originalName:'final.jpg',mimeType:'image/jpeg',sizeBytes:32,driveFileId:'private-'+id,updatedAt:'2026-12-29T12:00:00Z'});
const brief:PublisherBrief={id:1,title:'Technical post',status:'ready',platformCaption:'Original',hashtags:[],readyAt:'2026-12-29T12:00:00Z',updatedAt:'2026-12-29T12:00:00Z',assets:[asset(1),asset(2)]};
const input={platform:'instagram',assetIds:[2,1],caption:'Approved caption',publishAt:'now'};
describe('Planner public publishing approval boundary',()=>{
  test('preserves selected order, requires final owned files and rejects hidden fields',()=>{
    expect(parsePublisherSelection(input,brief,30).assetIds).toEqual([2,1]);
    for(const change of [{assetIds:[1,1]},{assetIds:[3]},{assetIds:[]},{assetIds:['1']},{platform:'tiktok'},{url:'https://evil.test'},{altTexts:{9:'Foreign image'}}])expect(()=>parsePublisherSelection({...input,...change},brief,30)).toThrow();
    expect(()=>parsePublisherSelection(input,{...brief,status:'archived'},30)).toThrow(/ready/);
  });
  test('photo-only needs no raw/project files; any video keeps both requirements',()=>{
    expect(parsePublisherSelection(input,brief,30).platform).toBe('instagram');
    expect(()=>parsePublisherSelection({...input,assetIds:[3]},{...brief,assets:[asset(3,'final_video')]},30)).toThrow(/Upload/);
    const video={...brief,assets:[asset(3,'final_video'),asset(4,'raw_material'),asset(5,'project_file'),asset(1)]};
    expect(parsePublisherSelection({...input,assetIds:[3]},video,30).assetIds).toEqual([3]);
    expect(()=>parsePublisherSelection({...input,platform:'facebook',assetIds:[1,3]},video,30)).toThrow(/single Reel/);
  });
  test('time, caption and alt limits reject malformed or stale schedules',()=>{
    const now=Date.parse('2026-12-29T12:00:00Z');
    expect(parsePublisherSelection(input,brief,30,now).publishAt).toBe('2026-12-29T12:00:00.000Z');
    for(const publishAt of ['yesterday','2026-12-29T12:00:00+00:00','2026-12-28T12:00:00.000Z','2027-03-01T12:00:00.000Z'])expect(()=>parsePublisherSelection({...input,publishAt},brief,30,now)).toThrow();
    expect(()=>parsePublisherSelection({...input,caption:'a'.repeat(2201)},brief,30)).toThrow();
    expect(()=>parsePublisherSelection({...input,platform:'threads',caption:'🍻'.repeat(126)},brief,30)).toThrow();
    expect(()=>parsePublisherSelection({...input,altTexts:{1:'x'.repeat(1001)}},brief,30)).toThrow();
  });
  test('immutable fingerprints include raw files and source versions, canonicalize object keys',()=>{
    expect(publisherHash({b:2,a:1})).toBe(publisherHash({a:1,b:2}));
    expect(publisherContentHash(brief)).not.toBe(publisherContentHash({...brief,assets:[...brief.assets,asset(9,'raw_material')]}));
    expect(publisherContentHash(brief)).not.toBe(publisherContentHash({...brief,assets:[{...brief.assets[0],driveFileId:'replaced'},brief.assets[1]]}));
    for(const origin of ['http://example.test','https://user:pass@example.test','https://example.test/path','https://example.test/?x=1'])expect(()=>publisherOrigin(origin)).toThrow();
  });
  test('platform plans keep captions/alt/files on their own declared API paths',()=>{
    const selection=parsePublisherSelection(input,brief,30),s={selection,files:[{assetId:1,kind:'final_image'}],format:'image',origin:'https://omni.example.test',mediaKey:'a'.repeat(64)} as PublisherSnapshot;
    const job={id:'synthetic',platform:'instagram'} as Publication,target={assetId:'123',accountId:'123',feature:'instagram',credential:'page',host:'facebook'} as const;
    expect(publicationAssetStep(job,s,target,0).body).toMatchObject({caption:'Approved caption',image_url:expect.stringContaining('/synthetic/0/')});
    expect(publicationPublishStep(job,s,target,'456')).toMatchObject({path:'123/media_publish',body:{creation_id:'456'}});
    expect(publicationAssetStep({...job,platform:'threads'},s,{...target,assetId:'me'},0)).toMatchObject({path:'me/threads',body:{media_type:'IMAGE',text:'Approved caption'}});
    expect(publicationAssetStep({...job,platform:'facebook'},s,target,0)).toMatchObject({path:'123/photos',body:{published:false}});
  });
  test('only verified platform identities and provider links become results',()=>{
    expect(validPublicationId('instagram','123_456')).toBeNull();expect(validPublicationId('facebook','123_456')).toBe('123_456');
    expect(publicationPermalink('instagram','https://instagram.com.evil.test/p/abc')).toBeNull();
    expect(publicationPermalink('threads','https://threads.com/@owned/post/abc')).toBe('https://threads.com/@owned/post/abc');
    expect(publicationPermalink('facebook','javascript:alert(1)')).toBeNull();
  });
});
