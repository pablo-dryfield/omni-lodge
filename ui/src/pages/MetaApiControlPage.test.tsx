import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import MetaApiControlPage from './MetaApiControlPage';
import {metaGet,metaPost,type MetaStatus,type MetaOperation} from '../api/metaControl';
jest.mock('../api/metaControl',()=>({metaGet:jest.fn(),metaPost:jest.fn(),metaPut:jest.fn(),metaDelete:jest.fn()}));
const get=metaGet as jest.Mock,post=metaPost as jest.Mock;
const status:MetaStatus={appId:'456',pageId:'123',instagramId:'789',threadsAppId:null,writesEnabled:true,version:'v25.0',threadsVersion:'v1.0',credentials:{page:{configured:true,health:{valid:true,scopes:['pages_read_engagement'],permissionsVerified:true}}},appConfigured:true,allowedAssets:['123'],oauthConfigured:true,scopes:[],threadsScopes:[],
  features:[{id:'pages',name:'Facebook Page',description:'Page content',host:'facebook',credential:'page',scopes:['pages_read_engagement'],docs:'https://developers.facebook.com/docs/pages-api/',presets:[]}]};
const operation:MetaOperation={id:'preview-1',actorId:1,feature:'pages',credential:'page',method:'POST',path:'123/feed',assetId:'123',digest:'saved-digest',status:'prepared',httpStatus:null,errorCode:null,createdAt:'2026-12-27T18:00:00Z',expiresAt:'2026-12-27T18:10:00Z',executedAt:null,completedAt:null,reviewedAt:null,reviewReason:null};
beforeAll(()=>{
  window.matchMedia=((()=>({matches:false,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()})) as unknown as typeof window.matchMedia);
  global.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};
  Element.prototype.scrollIntoView=jest.fn();
});
beforeEach(()=>{jest.clearAllMocks();get.mockResolvedValue(status);});
function show(){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}})}><MantineProvider><MemoryRouter><MetaApiControlPage/></MemoryRouter></MantineProvider></QueryClientProvider>);}
test('external writes require the saved preview and an explicit second action; uncertain writes are not retried',async()=>{
  post.mockImplementation((path:string)=>Promise.resolve(path.endsWith('/prepare')?operation:{...operation,status:'uncertain',result:{data:null,message:'Check Meta'}}));show();
  fireEvent.click(await screen.findByRole('button',{name:'Open Controls'}));
  fireEvent.click(screen.getByRole('textbox',{name:'Parent Asset'}));fireEvent.click(await screen.findByRole('option',{name:'123'}));
  fireEvent.click(screen.getByRole('textbox',{name:'Method'}));fireEvent.click(await screen.findByRole('option',{name:'POST'}));
  fireEvent.change(screen.getByLabelText('Relative Resource Path'),{target:{value:'123/feed'}});fireEvent.change(screen.getByLabelText('Request Body (JSON)'),{target:{value:'{"message":"Preview first"}'}});
  fireEvent.change(screen.getByRole('textbox',{name:/^Reason/}),{target:{value:'Owner requested update'}});fireEvent.click(screen.getByRole('button',{name:'Preview Request'}));
  await screen.findByText('Saved Request Preview');expect(post).toHaveBeenCalledTimes(1);expect(post.mock.calls[0][0]).toBe('/operations/prepare');
  fireEvent.click(screen.getByRole('button',{name:'Confirm & Execute'}));await screen.findByText('uncertain');
  expect(post).toHaveBeenCalledTimes(2);expect(post.mock.calls[1]).toEqual(['/operations/preview-1/execute',{digest:'saved-digest',confirmed:true}]);
  expect(screen.queryByRole('button',{name:'Confirm & Execute'})).not.toBeInTheDocument();expect(screen.getByText(/will not be retried automatically/)).toBeInTheDocument();
});
test('disabled writes prevent preparation and no connection check happens merely by viewing a page',async()=>{
  get.mockResolvedValue({...status,writesEnabled:false});show();fireEvent.click(await screen.findByRole('button',{name:'Open Controls'}));
  fireEvent.click(screen.getByRole('textbox',{name:'Method'}));fireEvent.click(await screen.findByRole('option',{name:'POST'}));
  expect(screen.getByText('Writes Disabled In Control Panel')).toBeInTheDocument();expect(screen.getByRole('button',{name:'Preview Request'})).toBeDisabled();expect(post).not.toHaveBeenCalled();
});

test('maintenance displays real configuration and checks only after the explicit action',async()=>{
  get.mockResolvedValue({...status,maintenance:{enabled:true,autoRenew:false,intervalMinutes:60,warningDays:14,results:{threads:{issue:'renewal_uncertain',renewed:false}}},credentials:{...status.credentials,system:{configured:false,health:null},instagram:{configured:false,health:null}}});
  post.mockResolvedValue({status:'complete'});show();await screen.findByRole('button',{name:'Open Controls'});
  fireEvent.click(screen.getByRole('tab',{name:'Connections'}));expect(await screen.findByText('Automatic Renewal Off')).toBeInTheDocument();expect(screen.getAllByText('Optional Alternative')).toHaveLength(2);expect(post).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button',{name:'Check Connections Now'}));await waitFor(()=>expect(post).toHaveBeenCalledWith('/maintenance/check'));
});
