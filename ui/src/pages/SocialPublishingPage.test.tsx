import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import SocialPublishingPage from './SocialPublishingPage';
import {publisherApi,type Publication} from '../api/socialPublisher';
jest.mock('../api/socialPublisher',()=>({publisherApi:{status:jest.fn(),list:jest.fn(),get:jest.fn(),media:jest.fn(),approve:jest.fn(),cancel:jest.fn(),review:jest.fn(),insights:jest.fn(),refreshInsights:jest.fn(),prepare:jest.fn()}}));
const mockItems=[{id:7,title:'Synthetic ready photo',platformCaption:'Tonight',hashtags:['krakow'],assets:[{id:9,kind:'final_image',originalName:'final.jpg'}]}];
jest.mock('../api/socialMedia',()=>({useSocialMediaContentList:()=>({data:{items:mockItems}})}));
jest.mock('../hooks/useModuleAccess',()=>({useModuleAccess:()=>({canView:true,canUpdate:true})}));
const job:Publication={id:'12345678-1234-4234-8234-123456789012',contentId:7,platform:'instagram',status:'preview',actorId:1,approvedBy:null,title:'Synthetic ready photo',format:'image',digest:'saved-digest',selection:{platform:'instagram',assetIds:[9],caption:'Approved only',altTexts:{},shareToFeed:true,publishAt:'2026-12-29T19:00:00.000Z',immediate:false},files:[{assetId:9,name:'final.jpg',kind:'final_image',mime:'image/jpeg',bytes:32}],publishAt:'2026-12-29T19:00:00.000Z',approvedAt:null,startedAt:null,publishedAt:null,createdAt:'2026-12-29T12:00:00.000Z',mediaId:null,permalink:null,error:null,reviewedAt:null,reviewReason:null};
const settings={enabled:true,originConfigured:true,connected:true,writesEnabled:true,canApprove:true,canReview:true,actorId:1,maxDays:30,maxCaption:2200,maxBytes:1000,previewHours:48,timezone:'Europe/Warsaw',platforms:[{platform:'instagram',connected:true,accountId:'123'},{platform:'facebook',connected:true,accountId:'789'},{platform:'threads',connected:true,accountId:'999'}]};
const mocked=publisherApi as jest.Mocked<typeof publisherApi>;
beforeEach(()=>{
  jest.clearAllMocks();Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()}))});
  window.HTMLElement.prototype.scrollIntoView=jest.fn();global.ResizeObserver=class{observe(){} unobserve(){} disconnect(){}};
  URL.createObjectURL=jest.fn(()=> 'blob:synthetic');URL.revokeObjectURL=jest.fn();Object.defineProperty(globalThis,'crypto',{configurable:true,value:{randomUUID:()=>job.id}});
  mocked.status.mockResolvedValue(settings as any);mocked.list.mockResolvedValue({rows:[job],total:1});mocked.get.mockResolvedValue(job);mocked.media.mockResolvedValue(new Blob(['synthetic'],{type:'image/jpeg'}));mocked.approve.mockResolvedValue({...job,status:'approved'});mocked.prepare.mockResolvedValue(job);mocked.review.mockResolvedValue({...job,status:'unknown',reviewedAt:'2026-12-29T12:01:00Z'});mocked.insights.mockResolvedValue({cached:true,rows:[]});
});
function show(path='/'){return render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}})}><MantineProvider><MemoryRouter initialEntries={[path]}><SocialPublishingPage/></MemoryRouter></MantineProvider></QueryClientProvider>);}
test('opening a post never approves it; approval requires its exact visible preview',async()=>{
  show();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  const approval=await screen.findByRole('button',{name:'Approve Schedule'});expect(approval).toBeDisabled();expect(mocked.approve).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('checkbox',{name:/I approve publishing/}));fireEvent.click(approval);await waitFor(()=>expect(mocked.approve).toHaveBeenCalledTimes(1));expect(mocked.approve).toHaveBeenCalledWith(job);
});
test('producer sees saved preview but cannot approve public posts',async()=>{
  mocked.status.mockResolvedValue({...settings,canApprove:false,canReview:false} as any);show();fireEvent.click(await screen.findByRole('button',{name:'Open'}));
  await screen.findByText('Approved only');expect(screen.queryByRole('button',{name:'Approve Schedule'})).not.toBeInTheDocument();expect(mocked.approve).not.toHaveBeenCalled();
});
test('an uncertain outcome cannot be cancelled or retried and requires explicit review evidence',async()=>{
  mocked.get.mockResolvedValue({...job,status:'unknown',error:'The provider outcome is uncertain.'});show();fireEvent.click(await screen.findByRole('button',{name:'Open'}));fireEvent.click(await screen.findByRole('button',{name:'Review Uncertain Outcome'}));
  expect(screen.queryByRole('button',{name:'Cancel Publication'})).not.toBeInTheDocument();const save=screen.getByRole('button',{name:'Save Review'});expect(save).toBeDisabled();fireEvent.change(screen.getByLabelText('Provider checks and evidence'),{target:{value:'Checked the technical post in Meta.'}});expect(save).toBeDisabled();fireEvent.click(screen.getByRole('checkbox',{name:/I checked Meta/}));fireEvent.click(save);await waitFor(()=>expect(mocked.review).toHaveBeenCalledWith(job.id,'Checked the technical post in Meta.'));expect(mocked.approve).not.toHaveBeenCalled();
});
test('a producer can prepare a new preview without publishing or approving it',async()=>{
  show('/social-media?section=publishing&content=7');await screen.findByLabelText('Caption');const create=screen.getByRole('button',{name:'Create Preview'});await waitFor(()=>expect(create).toBeEnabled());fireEvent.click(create);
  await waitFor(()=>expect(mocked.prepare).toHaveBeenCalledWith(7,job.id,{platform:'instagram',assetIds:[9],caption:'Tonight\n\n#krakow',altTexts:{},shareToFeed:true,publishAt:'now'}));expect(mocked.approve).not.toHaveBeenCalled();
});
test('idea choices inside the modal remain accessible and selectable',async()=>{
  show();const prepare=await screen.findByRole('button',{name:'Prepare publication'});await waitFor(()=>expect(prepare).toBeEnabled());fireEvent.click(prepare);
  fireEvent.click(screen.getByRole('textbox',{name:'Ready Idea'}));fireEvent.click(await screen.findByRole('option',{name:'Synthetic ready photo'}));
  await screen.findByLabelText('Caption');await waitFor(()=>expect(screen.getByRole('button',{name:'Create Preview'})).toBeEnabled());
  expect(mocked.prepare).not.toHaveBeenCalled();expect(mocked.approve).not.toHaveBeenCalled();
});
test('carousel preview downloads one selected file at a time instead of exhausting media capacity',async()=>{
  mocked.get.mockResolvedValue({...job,format:'carousel',files:[job.files[0],{...job.files[0],assetId:10,name:'second.jpg'}],selection:{...job.selection,assetIds:[9,10]}});
  show();fireEvent.click(await screen.findByRole('button',{name:'Open'}));await screen.findByAltText('final.jpg');expect(mocked.media).toHaveBeenCalledTimes(1);expect(mocked.media).toHaveBeenCalledWith(job.id,0);
  fireEvent.click(screen.getByRole('textbox',{name:'Preview File'}));fireEvent.click(await screen.findByRole('option',{name:'2. second.jpg'}));
  await waitFor(()=>expect(mocked.media).toHaveBeenCalledWith(job.id,1));expect(mocked.media).toHaveBeenCalledTimes(2);expect(mocked.approve).not.toHaveBeenCalled();
});
