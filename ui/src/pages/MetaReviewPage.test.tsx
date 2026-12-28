import {act,fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import MetaReviewPage from './MetaReviewPage';
import axios from '../utils/axiosInstance';
jest.mock('../utils/axiosInstance',()=>({get:jest.fn(),post:jest.fn()}));
jest.mock('../components/access/PageAccessGuard',()=>({PageAccessGuard:({children}:{children:React.ReactNode})=><>{children}</>}));
jest.mock('../hooks/useModuleAccess',()=>({useModuleAccess:()=>({canView:true,canCreate:true,canUpdate:true,canDelete:true})}));
const get=axios.get as jest.Mock,post=axios.post as jest.Mock;
const prefix='OmniLodge App Review — temporary technical check';
const initial={expiresAt:'2099-12-31T23:59:59Z',testPrefix:prefix,actions:[{id:'page-create',name:'Publish Technical Test Post',feature:'pages',method:'POST',text:true}],resources:[],imageUrl:'https://synthetic.example/test.jpg',testers:{messenger:false,instagram:false},testerProofs:{messenger:null as string|null,instagram:null as string|null}};
const preview={id:'preview-1',digest:'saved-digest',status:'prepared',method:'POST',request:{feature:'pages',path:'123/feed',body:{message:prefix,published:true}}};
let state=initial;
beforeAll(()=>{window.matchMedia=((()=>({matches:false,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()})) as unknown as typeof window.matchMedia);global.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};Element.prototype.scrollIntoView=jest.fn();});
beforeEach(()=>{jest.clearAllMocks();state=initial;get.mockImplementation((path:string)=>Promise.resolve({data:path.endsWith('/status')?state:{items:[]}}));});
function show(){const client=new QueryClient({defaultOptions:{queries:{retry:false},mutations:{retry:false}}});const view=render(<QueryClientProvider client={client}><MantineProvider><MetaReviewPage/></MantineProvider></QueryClientProvider>);return {...view,client};}
async function choosePost(){fireEvent.click(await screen.findByRole('textbox',{name:'Use Case'}));fireEvent.click(await screen.findByRole('option',{name:'Facebook Page'}));fireEvent.click(screen.getByRole('textbox',{name:'Action'}));fireEvent.click(await screen.findByRole('option',{name:'Publish Technical Test Post'}));}
test('opening the reviewer workspace only loads authorized status/history and never sends',async()=>{show();await screen.findByRole('heading',{name:'My Test Conversations'});expect(post).not.toHaveBeenCalled();expect(screen.queryByRole('button',{name:'Confirm Technical Test'})).not.toBeInTheDocument();});
test('external test actions require saved preview then an explicit confirmation; uncertain results do not retry',async()=>{
  post.mockImplementation((path:string)=>Promise.resolve({data:path.endsWith('/prepare')?preview:{...preview,status:'uncertain',httpStatus:500,result:{message:'Outcome uncertain'}}}));show();await choosePost();fireEvent.click(screen.getByRole('button',{name:'Review Test Action'}));await screen.findByRole('heading',{name:'Saved Request Preview'});expect(post).toHaveBeenCalledTimes(1);expect(post.mock.calls[0][0]).toBe('/meta-review/prepare');
  fireEvent.click(screen.getByRole('button',{name:'Confirm Technical Test'}));await screen.findByText('uncertain');expect(post).toHaveBeenCalledTimes(2);expect(post.mock.calls[1]).toEqual(['/meta-review/operations/preview-1/execute',{digest:'saved-digest',confirmed:true},{timeout:45000}]);expect(screen.queryByRole('button',{name:'Confirm Technical Test'})).not.toBeInTheDocument();expect(screen.getByText(/will not retry automatically/)).toBeInTheDocument();
});
test('editing the technical message invalidates an already saved preview',async()=>{
  post.mockResolvedValue({data:preview});show();await choosePost();fireEvent.click(screen.getByRole('button',{name:'Review Test Action'}));await screen.findByRole('heading',{name:'Saved Request Preview'});fireEvent.change(screen.getByRole('textbox',{name:'Technical Test Message'}),{target:{value:prefix+' edited'}});await waitFor(()=>expect(screen.queryByRole('button',{name:'Confirm Technical Test'})).not.toBeInTheDocument());expect(post).toHaveBeenCalledTimes(1);
});
test('relinking an existing conversation retains the new code until its exact verified proof arrives',async()=>{
  state={...initial,testers:{messenger:true,instagram:false},testerProofs:{messenger:'old-proof',instagram:null}};
  const challenge={id:'new-proof',platform:'messenger',message:'OMNI-REVIEW ABCDEF1234567890ABCDEF1234567890',expiresAt:new Date(Date.now()+600000).toISOString(),recipient:'https://m.me/123'};
  post.mockResolvedValue({data:challenge});const {client}=show();fireEvent.click(await screen.findByRole('button',{name:'Relink Messenger'}));expect(await screen.findByText(challenge.message)).toBeInTheDocument();expect(post).toHaveBeenCalledTimes(1);expect(post.mock.calls[0][0]).toBe('/meta-review/challenges');
  state={...state,testerProofs:{messenger:'new-proof',instagram:null}};await act(async()=>{await client.invalidateQueries({queryKey:['meta-review','status']});});await waitFor(()=>expect(screen.queryByText(challenge.message)).not.toBeInTheDocument());expect(post).toHaveBeenCalledTimes(1);
});
