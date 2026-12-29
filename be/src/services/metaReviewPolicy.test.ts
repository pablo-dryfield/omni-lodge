import type {MetaReviewConfig} from '../config/metaReviewConfig.js';
import {META_REVIEW_ACTIONS,META_REVIEW_TEXT,assertReviewOpen,buildReviewRequest,parseReviewInput,restrictReviewResult,reviewActionAvailable} from './metaReviewPolicy.js';
const config=():MetaReviewConfig=>({
  enabled:true,dailyWriteLimit:25,challengeMinutes:10,expiresAt:'2099-12-31T23:59:59Z',publicOrigin:'https://review.example.test',facebookTester:'444',instagramTester:'555',facebookBoundAt:'2026-12-28T10:00:00Z',instagramBoundAt:'2026-12-28T10:00:00Z',adAccount:'act_666',catalog:'777',threadsLookupUsername:'threads',fingerprint:'synthetic',
  meta:{appId:'111',appSecret:'synthetic',pageId:'222',instagramId:'333',tokens:{page:'synthetic-page-token',user:'synthetic-user-token',threads:'synthetic-threads-token',system:'',instagram:''},allowedAssets:['act_666','777']} as MetaReviewConfig['meta'],
});
describe('restricted Meta reviewer policy',()=>{
  test.each([{actionId:'messenger-reply',recipient:'customer'},{actionId:'page-create',body:{published:true}},{actionId:'ad-create',status:'ACTIVE'},{actionId:'instagram-prepare',image_url:'https://attacker.example/file'},{actionId:'ad-activate'}])('rejects caller-supplied destinations or broader effects %#',input=>expect(()=>parseReviewInput(input)).toThrow());
  test.each([{enabled:false},{expiresAt:'2020-01-01T00:00:00Z'},{expiresAt:'2099-02-31T23:59:59Z'},{expiresAt:''},{publicOrigin:''}])('fails closed for disabled or invalid expiry %#',changes=>expect(()=>assertReviewOpen({...config(),...changes})).toThrow());
  test('messaging is unavailable without a verified participant and binding date',()=>{
    const action=META_REVIEW_ACTIONS.find(a=>a.id==='messenger-reply')!;
    expect(reviewActionAvailable(action,{...config(),facebookTester:''})).toBe(false);
    expect(reviewActionAvailable(action,{...config(),facebookBoundAt:undefined})).toBe(false);
    expect(reviewActionAvailable(action,config())).toBe(true);
  });
  test('fixes the exact designated recipient and Meta-owned account path',()=>{
    const request=buildReviewRequest({actionId:'messenger-reply'},config(),[]);
    expect(request.path).toBe('222/messages');expect(request.body.recipient).toEqual({id:'444'});
    expect(request.body.message).toEqual({text:META_REVIEW_TEXT});expect(request.body.messaging_type).toBe('RESPONSE');
    expect(buildReviewRequest({actionId:'instagram-message-reply'},config(),[]).body.recipient).toEqual({id:'555'});
    const inbox=buildReviewRequest({actionId:'instagram-conversations'},config(),[]);
    expect(inbox.path).toBe('222/conversations');expect(inbox.assetId).toBe('333');
    expect(inbox.query).toMatchObject({platform:'instagram',user_id:'555'});
  });
  test('fixes technical media URLs and requires an explicit technical prefix',()=>{
    const request=buildReviewRequest({actionId:'instagram-prepare'},config(),[]);
    expect(request.body.image_url).toBe('https://review.example.test/api/public/meta-review/test.jpg');
    expect(()=>buildReviewRequest({actionId:'page-create',text:'Unlabelled business content'},config(),[])).toThrow();
  });
  test('never activates an ad or accepts a budget in this workspace',()=>{
    const request=buildReviewRequest({actionId:'ad-create'},config(),[]);
    expect(request.path).toBe('act_666/campaigns');expect(request.body.status).toBe('PAUSED');expect(request.body.is_adset_budget_sharing_enabled).toBe(false);
    expect(META_REVIEW_ACTIONS.some(a=>/activate|budget/.test(a.id))).toBe(false);
  });
  test('private catalog sets use a returned existing product SKU rather than an invalid empty set',()=>{
    expect(()=>buildReviewRequest({actionId:'catalog-create',resourceId:'34'},config(),[])).toThrow();
    const request=buildReviewRequest({actionId:'catalog-create',resourceId:'34'},config(),[{id:'34',kind:'catalog-product',created:false}]);
    expect(request.body.filter).toEqual({retailer_id:{is_any:['34']}});
  });
  test('a technical Threads reply can target only a thread created by this reviewer workspace',()=>{
    expect(()=>buildReviewRequest({actionId:'threads-prepare-reply',resourceId:'888'},config(),[{id:'888',kind:'thread',created:false}])).toThrow();
    const request=buildReviewRequest({actionId:'threads-prepare-reply',resourceId:'888'},config(),[{id:'888',kind:'thread',created:true}]);
    expect(request.body.reply_to_id).toBe('888');expect(request.body.text).toBe(META_REVIEW_TEXT);
  });
  test('account insight time series do not mix the incompatible total-value profile metric',()=>{
    const request=buildReviewRequest({actionId:'instagram-account-insights'},config(),[]);
    expect(request.query.metric).toBe('reach');expect(request.query.fields).toBe('name,period,values');
  });
  test('public Threads lookup uses the administrator sample, never a caller-supplied profile',()=>{
    expect(buildReviewRequest({actionId:'threads-lookup'},config(),[]).query.username).toBe('threads');
    expect(buildReviewRequest({actionId:'threads-lookup'},{...config(),threadsLookupUsername:'meta'},[]).query.username).toBe('meta');
    expect(()=>parseReviewInput({actionId:'threads-lookup',username:'another-profile'})).toThrow();
  });
  test('prevents deletion or publication of production or wrong-kind resources',()=>{
    expect(()=>buildReviewRequest({actionId:'page-delete',resourceId:'222_999'},config(),[{id:'222_999',kind:'page-post',created:false}])).toThrow();
    expect(()=>buildReviewRequest({actionId:'instagram-publish',resourceId:'999'},config(),[{id:'999',kind:'instagram-media',created:true}])).toThrow();
    expect(buildReviewRequest({actionId:'page-delete',resourceId:'222_999'},config(),[{id:'222_999',kind:'page-post',created:true}]).path).toBe('222_999');
  });
  test('cannot read unrelated private conversation IDs despite normal account provenance',()=>{
    expect(()=>buildReviewRequest({actionId:'messenger-messages',resourceId:'t_customer'},config(),[])).toThrow();
    expect(buildReviewRequest({actionId:'messenger-messages',resourceId:'t_self'},config(),[{id:'t_self',kind:'messenger-conversation',created:false}]).path).toBe('t_self/messages');
    expect(buildReviewRequest({actionId:'messenger-conversations'},config(),[]).query.user_id).toBe('444');
  });
  test('defensively drops unrelated and group conversations even if a provider ignores its filter',()=>{
    const data={data:[{id:'self',participants:{data:[{id:'444'},{id:'222'}]}},{id:'customer',participants:{data:[{id:'888'},{id:'222'}]}},{id:'group',participants:{data:[{id:'444'},{id:'222'},{id:'888'}]}}],paging:{next:'private-next-url'},summary:{total_count:1000}};
    expect(restrictReviewResult('messenger-conversations',data,config())).toEqual({data:[data.data[0]]});
    expect(JSON.stringify(restrictReviewResult('messenger-conversations',data,config()))).not.toContain('customer');
  });
  test('shows only bound-participant messages after proof, not older private chat history',()=>{
    const message=(id:string,at:string,from='444',to=['222'])=>({id,created_time:at,from:{id:from},to:{data:to.map(id=>({id}))},message:id});
    const data={data:[message('current','2026-12-28T10:00:01Z'),message('prior-private','2026-12-27T23:00:00Z'),message('other-customer','2026-12-28T10:00:01Z','888'),message('group','2026-12-28T10:00:01Z','444',['222','888'])]};
    expect(restrictReviewResult('messenger-messages',data,config())).toEqual({data:[data.data[0]]});
    expect(restrictReviewResult('messenger-messages',data,{...config(),facebookBoundAt:undefined})).toEqual({data:[]});
  });
  test('retains explicit provider failures rather than inventing empty successful data',()=>{
    const error={error:{code:10,message:'Permission missing'}};
    expect(restrictReviewResult('messenger-conversations',error,config())).toEqual(error);
  });
});
