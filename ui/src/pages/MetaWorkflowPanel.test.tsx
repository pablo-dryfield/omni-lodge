import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import MetaWorkflowPanel,{MetaResults} from './MetaWorkflowPanel';
import {metaGet,metaPost,type MetaStatus,type MetaOperation} from '../api/metaControl';
jest.mock('../api/metaControl',()=>({metaGet:jest.fn(),metaPost:jest.fn()}));
const get=metaGet as jest.Mock,post=metaPost as jest.Mock;
const status:MetaStatus={appId:'456',pageId:'123',instagramId:'789',threadsAppId:null,writesEnabled:true,version:'v25.0',threadsVersion:'v1.0',credentials:{page:{configured:true,health:{valid:true,scopes:['pages_read_engagement','pages_manage_posts']}}},appConfigured:true,allowedAssets:['123'],oauthConfigured:true,scopes:[],threadsScopes:[],
  features:[{id:'pages',name:'Facebook Page',description:'Page content',host:'facebook',credential:'page',scopes:['pages_read_engagement'],docs:'https://developers.facebook.com/docs/pages-api/',presets:[]}],
  workflows:[{id:'publish-post',feature:'pages',name:'Publish Page Post',method:'POST',resourceRequired:false,requiresConfirmation:true,scopes:['pages_manage_posts'],fields:[{key:'message',label:'Message',type:'textarea',location:'body',required:true,defaultValue:''}]}]};
const operation:MetaOperation={id:'preview-1',actorId:1,feature:'pages',credential:'page',method:'POST',path:'123/feed',assetId:'123',digest:'saved-digest',status:'prepared',httpStatus:null,errorCode:null,createdAt:'2026-12-28T18:00:00Z',expiresAt:'2026-12-28T18:10:00Z',executedAt:null,completedAt:null,reviewedAt:null,reviewReason:null};
beforeAll(()=>{
  window.matchMedia=((()=>({matches:false,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()})) as unknown as typeof window.matchMedia);
  global.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};Element.prototype.scrollIntoView=jest.fn();
});
beforeEach(()=>{jest.clearAllMocks();get.mockResolvedValue({items:[]});});
function show(value=status){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MantineProvider><MetaWorkflowPanel status={value} feature={value.features[0]} onFeature={jest.fn()}/></MantineProvider></QueryClientProvider>);}

test('guided writes preview without dispatch and a lost response consumes confirmation',async()=>{
  post.mockImplementation(path=>path.endsWith('/prepare')?Promise.resolve(operation):Promise.reject(new Error('Synthetic lost response')));show();
  fireEvent.change(await screen.findByRole('textbox',{name:/^Message/}),{target:{value:'Inspect before publishing'}});
  fireEvent.change(screen.getByRole('textbox',{name:/^Reason/}),{target:{value:'Owner request'}});fireEvent.click(screen.getByRole('button',{name:'Review Action'}));
  await screen.findByText('Review Before Confirming');expect(post).toHaveBeenCalledTimes(1);expect(post.mock.calls[0][0]).toBe('/workflows/prepare');
  fireEvent.click(screen.getByRole('button',{name:'Confirm Action'}));await screen.findByText(/Check operation history/);
  expect(post).toHaveBeenCalledTimes(2);expect(screen.queryByRole('button',{name:'Confirm Action'})).not.toBeInTheDocument();
});

test('editing content invalidates the immutable preview',async()=>{
  post.mockResolvedValue(operation);show();fireEvent.change(await screen.findByRole('textbox',{name:/^Message/}),{target:{value:'First'}});
  fireEvent.change(screen.getByRole('textbox',{name:/^Reason/}),{target:{value:'Preview'}});fireEvent.click(screen.getByRole('button',{name:'Review Action'}));await screen.findByText('Review Before Confirming');
  fireEvent.change(screen.getByRole('textbox',{name:/^Message/}),{target:{value:'Changed'}});await waitFor(()=>expect(screen.queryByRole('button',{name:'Confirm Action'})).not.toBeInTheDocument());expect(post).toHaveBeenCalledTimes(1);
});

test('provider eligibility and permission gates disable writes without any provider call',async()=>{
  show({...status,availability:{pages:{status:'unavailable',message:'Provider account is ineligible',blocked:true}}});
  await screen.findByText('Provider account is ineligible');expect(screen.getByRole('button',{name:'Review Action'})).toBeDisabled();expect(post).not.toHaveBeenCalled();
});

test('Facebook-only Instagram operations request a different connection rather than an invented scope',async()=>{
  const instagram={...status,features:[{...status.features[0],id:'instagram',credential:'instagram' as const}],workflows:[{...status.workflows![0],feature:'instagram',directInstagramSupported:false}]};
  show(instagram);await screen.findByText('Use the Facebook-linked Page or User connection for this action.');
  expect(screen.getByRole('button',{name:'Review Action'})).toBeDisabled();expect(screen.queryByText(/instagram_business_manage_contents/)).not.toBeInTheDocument();expect(post).not.toHaveBeenCalled();
});

test('a guided read loads results and provider continuation reuses the validated filters',async()=>{
  const read={...status,workflows:[{id:'posts',feature:'pages',name:'Posts',method:'GET' as const,resourceRequired:false,requiresConfirmation:false,scopes:[],fields:[]}]};
  post.mockImplementation(path=>Promise.resolve(path.endsWith('/prepare')?{...operation,method:'GET'}:{...operation,method:'GET',status:'completed',result:{data:{data:[{id:'333',message:'Visible post'}],paging:{next:'https://graph.facebook.com/?access_token=REDACTED',cursors:{after:'opaque-next'}}}}}));
  show(read);fireEvent.click(await screen.findByRole('button',{name:'Load Results'}));await screen.findByText('Visible post');
  fireEvent.click(screen.getByRole('button',{name:'Next Provider Page'}));await waitFor(()=>expect(post).toHaveBeenCalledTimes(4));
  expect(post.mock.calls[2][1]).toMatchObject({workflowId:'posts',after:'opaque-next',assetId:'123'});
});

test('result filtering and resource drill-down operate on loaded records without another provider call',async()=>{
  const selected=jest.fn();render(<MantineProvider><MetaResults reporting={false} onResource={selected} data={{data:[{id:'333',name:'One'},{id:'444',name:'Two'}]}}/></MantineProvider>);
  fireEvent.change(screen.getByRole('textbox',{name:'Search loaded records'}),{target:{value:'Two'}});expect(screen.queryByText('One')).not.toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'444'}));expect(selected).toHaveBeenCalledWith('444');expect(post).not.toHaveBeenCalled();
});
