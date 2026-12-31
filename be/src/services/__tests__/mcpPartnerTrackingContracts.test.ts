import { partnerTrackingCapabilities } from '../mcp/partnerTrackingCapabilities';
import { callMcpApi } from '../mcp/gateway';
jest.mock('../../config/database.js', () => ({ __esModule: true, default: {} }));
jest.mock('../mcp/gateway', () => ({ callMcpApi: jest.fn() }));
const find = (name: string) => partnerTrackingCapabilities.find(c => c.name === name)!;
beforeEach(() => jest.clearAllMocks());

test('tracking checks use fixed pure native paths and cannot reserve or reassign tags', () => {
  const c = find('partners.check_tracking_link');
  const input = { partnerId: 7, userId: 9, utmSource: 'publisher', utmMedium: 'affiliate', utmCampaign: 'homepage' };
  expect(c.risk).toBe('read');
  expect(c.request!(input)).toEqual({ capability: c.name, method: 'POST', path: '/api/partners/7/tracking-links/check', body: { userId: 9, utmSource: 'publisher', utmMedium: 'affiliate', utmCampaign: 'homepage' }, write: false });
  for (const extra of [{ url: '/api/other' }, { actorId: 1 }, { accessToken: 'forged' }, { destinationUrl: 'https://other.invalid' }, { changes: {} }]) expect(c.input.safeParse({ ...input, ...extra }).success).toBe(false);
  expect(callMcpApi).not.toHaveBeenCalled();
});

test('activation binds the native reviewed user, agreement revision and webhook without caller authority', async () => {
  const c = find('partners.enable_tracking'), sourceDigest = 'a'.repeat(64);
  const state = { before: { partner: { id: 7, name: 'Synthetic partner', version: 3, agreement: {} }, user: { id: 9, name: 'Synthetic login', email: 'synthetic@example.invalid' }, webhook: { active: true, origin: 'https://partner.invalid' } },
    sourceDigest, alreadyEnabled: false, proposed: { partnerId: 7, userId: 9 } };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: state });
  const input = { partnerId: 7, userId: 9, reason: 'Enable native attribution' }, preview = await c.preview!('not-a-real-token', input);
  expect(c.roles).toEqual(['admin', 'administrator', 'owner', 'manager']);
  expect(c.recovery).toBe('transactional-database-receipt-v1'); expect(typeof c.authorizeStored).toBe('function');
  expect(preview.request).toMatchObject({ method: 'POST', path: '/api/partners/7/tracking-links/enable', write: true, body: { userId: 9, version: 3, expectedSourceDigest: sourceDigest } });
  expect(preview.effects.some(effect => effect.includes('https://partner.invalid'))).toBe(true);
  expect(c.intent!(input, preview)).toEqual(c.intent!({ ...input, reason: 'Another reason' }, preview));
  for (const extra of [{ actorId: 1 }, { version: 9 }, { effectiveAt: '2020-01-01' }, { agreement: {} }, { createdBy: 1 }, { previewPartner: true }]) expect(c.input.safeParse({ ...input, ...extra }).success).toBe(false);
});

test('already-enabled tracking and refused native previews cannot compile another write', async () => {
  const c = find('partners.enable_tracking'), input = { partnerId: 7, userId: 9, reason: 'Enable native attribution' };
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 403, data: {} });
  await expect(c.preview!('not-a-real-token', input)).rejects.toMatchObject({ status: 403 });
  (callMcpApi as jest.Mock).mockResolvedValue({ status: 200, data: { before: { partner: { id: 7, name: 'Synthetic', version: 3, agreement: {} }, user: { id: 9, name: 'Synthetic', email: 'synthetic@example.invalid' }, webhook: { active: false, origin: null } }, sourceDigest: 'a'.repeat(64), alreadyEnabled: true, proposed: { partnerId: 7, userId: 9 } } });
  await expect(c.preview!('not-a-real-token', input)).rejects.toMatchObject({ status: 409 });
});

test('tracking saves bind a stable native link identity and exact reviewed URL without caller authority or arbitrary fields', async () => {
  const c=find('partners.save_tracking_link'),draftId='455046dd-6a03-4c8f-b111-733de9493cdd';
  const input={partnerId:7,userId:9,draftId,label:'Website',destinationUrl:'https://krawlthroughkrakow.com/',utmSource:'publisher',utmMedium:'affiliate',utmCampaign:'homepage',reason:'Create native link'};
  const proposed={id:draftId,userId:9,label:input.label,destinationUrl:input.destinationUrl,utmSource:input.utmSource,utmMedium:input.utmMedium,utmCampaign:input.utmCampaign,url:input.destinationUrl+'?utm_source=publisher&utm_medium=affiliate&utm_campaign=homepage'};
  const state={partnerId:7,partnerName:'Synthetic',userId:9,before:null,proposed,sourceDigest:'b'.repeat(64),webhook:{active:false,origin:null}};
  (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:state});
  const preview=await c.preview!('not-a-real-token',input);
  expect(preview.request).toMatchObject({method:'POST',path:'/api/partners/7/tracking-links',write:true,body:{draftId,userId:9,expectedSourceDigest:state.sourceDigest}});
  expect(c.intent!(input,preview)).toEqual(c.intent!({...input,reason:'Another explanation'},preview));
  expect(c.intent!(input,preview)).toEqual(c.intent!({...input,draftId:'455046dd-6a03-4c8f-b111-733de9493cde'}, {...preview,before:{...state,sourceDigest:'c'.repeat(64),proposed:{...proposed,id:'455046dd-6a03-4c8f-b111-733de9493cde'}}}));
  for(const extra of [{actorId:1},{expectedSourceDigest:'c'.repeat(64)},{validFrom:'2020-01-01'},{rules:[]},{notes:'arbitrary'},{previewPartner:true}])expect(c.input.safeParse({...input,...extra}).success).toBe(false);
  expect(c.input.safeParse({...input,id:'existing',version:'a'.repeat(64)}).success).toBe(false);
  expect(c.input.safeParse({...input,draftId:undefined,id:'existing',version:'a'.repeat(64)}).success).toBe(true);
  expect(c.recovery).toBe('transactional-database-receipt-v1');expect(typeof c.authorizeStored).toBe('function');
  (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:{...state,userId:10}});
  await expect(c.preview!('not-a-real-token',input)).rejects.toMatchObject({status:409});
});

test('protected credential URLs and refused link previews cannot be converted into a saved write',async()=>{
  const c=find('partners.save_tracking_link'),input={partnerId:7,draftId:'455046dd-6a03-4c8f-b111-733de9493cdd',label:'Website',destinationUrl:'https://krawlthroughkrakow.com/',utmSource:'publisher',utmMedium:'affiliate',utmCampaign:'homepage',reason:'Create native link'};
  (callMcpApi as jest.Mock).mockResolvedValue({status:403,data:{}});
  await expect(c.preview!('not-a-real-token',input)).rejects.toMatchObject({status:403});
  const url=input.destinationUrl+'?access_token=PRIVATE';
  (callMcpApi as jest.Mock).mockResolvedValue({status:200,data:{partnerId:7,partnerName:'Synthetic',userId:9,before:null,sourceDigest:'b'.repeat(64),webhook:{active:false,origin:null},proposed:{id:input.draftId,userId:9,label:'Website',destinationUrl:url,url,utmSource:input.utmSource,utmMedium:input.utmMedium,utmCampaign:input.utmCampaign}}});
  await expect(c.preview!('not-a-real-token',input)).rejects.toMatchObject({status:409});
});
