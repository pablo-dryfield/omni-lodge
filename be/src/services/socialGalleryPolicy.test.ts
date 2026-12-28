import {DEFAULT_GALLERY_SETTINGS,galleryMediaUrl,instagramPermalink,parseGallerySettings} from './socialGalleryPolicy.js';
import {SocialGalleryMetaClient} from './socialGalleryMetaClient.js';
const config={enabled:true,accountId:'123',appId:'456',appSecret:'a'.repeat(32),token:'private-token'.repeat(4),version:'v25.0',intervalMinutes:60,pageSize:50,pagesPerTick:2,timeoutMs:1000,maxStaleHours:24,publicCacheSeconds:60,embedsEnabled:false,embedCacheMinutes:60,publicOrigins:[]};
const response=(v:unknown,status=200,headers:Record<string,string>={})=>new Response(JSON.stringify(v),{status,headers});
describe('Instagram gallery provider contract',()=>{
  test('rejects credential-bearing, deceptive and executable media URLs',()=>{
    for(const url of ['http://cdninstagram.com/x','https://cdninstagram.com.evil.test/x','https://evil.test/a.jpg','https://cdninstagram.com/x?access_token=secret','javascript:alert(1)','https://user:pass@cdninstagram.com/x'])expect(galleryMediaUrl(url)).toBeNull();
    expect(galleryMediaUrl('https://scontent.cdninstagram.com/photo.jpg?signature=abc')).not.toBeNull();
    expect(instagramPermalink('https://www.instagram.com/reel/Ab_c1/?utm_source=x')).toBe('https://www.instagram.com/reel/Ab_c1/');
  });
  test('validates responsive settings without accepting unknown script options',()=>{
    expect(parseGallerySettings({columns:{mobile:1,tablet:3,desktop:6}}).columns.desktop).toBe(6);
    expect(()=>parseGallerySettings({...DEFAULT_GALLERY_SETTINGS,script:'evil'})).toThrow();
    expect(()=>parseGallerySettings({columns:{mobile:8,tablet:3,desktop:4}})).toThrow();
  });
  test('keeps licensed-audio Reels available through their permalink when media_url is absent',async()=>{
    const fetchImpl=jest.fn().mockResolvedValue(response({data:[{id:'100',media_type:'VIDEO',media_product_type:'REELS',permalink:'https://www.instagram.com/reel/Abc/',timestamp:'2026-12-27T18:00:00Z',thumbnail_url:'https://scontent.cdninstagram.com/thumb.jpg'}]}));
    const batch=await new SocialGalleryMetaClient(config,fetchImpl).mediaPage();expect(batch.media[0]).toMatchObject({kind:'reel',mediaUrl:null,permalink:'https://www.instagram.com/reel/Abc/'});
    const [url,options]=fetchImpl.mock.calls[0];expect(url.hostname).toBe('graph.facebook.com');expect(options.redirect).toBe('error');expect(options.headers.Authorization).toBe(`Bearer ${config.token}`);
  });
  test('never follows provider next URLs and validates cursor presence',async()=>{
    const fetchImpl=jest.fn().mockResolvedValue(response({data:[],paging:{next:'https://evil.test/?token=hidden'}}));
    await expect(new SocialGalleryMetaClient(config,fetchImpl).mediaPage()).rejects.toMatchObject({code:'invalid_response'});expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  test('malformed provider IDs use the recoverable provider-contract category',async()=>{
    const fetchImpl=jest.fn().mockResolvedValue(response({data:[{id:'not-a-native-id',media_type:'IMAGE',permalink:'https://www.instagram.com/p/Abc/',timestamp:'2026-12-27T18:00:00Z'}]}));
    await expect(new SocialGalleryMetaClient(config,fetchImpl).mediaPage()).rejects.toMatchObject({code:'invalid_response'});
  });
  test('an omitted media count cannot be interpreted as a verified empty account',async()=>{
    const fetchImpl=jest.fn().mockResolvedValue(response({id:'123',username:'synthetic'}));
    await expect(new SocialGalleryMetaClient(config,fetchImpl).profile()).rejects.toMatchObject({code:'invalid_response'});
  });
  test('rate limits use bounded cooldowns and no transport retries',async()=>{
    const fetchImpl=jest.fn().mockResolvedValue(response({error:{code:4,message:config.token}},429,{'retry-after':'9999999'}));
    await expect(new SocialGalleryMetaClient(config,fetchImpl).profile()).rejects.toMatchObject({code:'rate_limit',retryAfterMs:3600000});expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
  test('connection requires the same app and explicitly granted gallery read permissions',async()=>{
    const fetchImpl=jest.fn().mockResolvedValue(response({data:{is_valid:true,app_id:'other',scopes:['instagram_basic','pages_read_engagement']}}));
    await expect(new SocialGalleryMetaClient(config,fetchImpl).tokenHealth()).rejects.toMatchObject({code:'permission'});
  });
});
