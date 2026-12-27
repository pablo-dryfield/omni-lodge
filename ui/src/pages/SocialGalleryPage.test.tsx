import {fireEvent,render,screen,waitFor} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import SocialGalleryPage from './SocialGalleryPage';
import {galleryGet,galleryPatch,galleryPost,defaultGallerySettings,type GalleryFeed,type GalleryMedia} from '../api/socialGallery';
jest.mock('../api/socialGallery',()=>({...jest.requireActual('../api/socialGallery'),galleryGet:jest.fn(),galleryPatch:jest.fn(),galleryPost:jest.fn(),galleryArchive:jest.fn()}));
jest.mock('../hooks/useModuleAccess',()=>({useModuleAccess:()=>({ready:true,canView:true,canCreate:true,canUpdate:true,canDelete:true})}));
const get=galleryGet as jest.Mock,patch=galleryPatch as jest.Mock,post=galleryPost as jest.Mock;
const feed:GalleryFeed={id:1,slug:'website',name:'Website',accountId:'123',enabled:false,settings:defaultGallerySettings,updatedAt:'2026-12-27T18:00:00Z'};
const item:GalleryMedia={id:'101',kind:'photo',caption:'Synthetic caption',permalink:'https://www.instagram.com/p/ABC/',publishedAt:'2026-12-27T18:00:00Z',mediaUrl:'https://scontent.cdninstagram.com/test.jpg',thumbnailUrl:null,children:[],available:true,hidden:false,productIds:[],tags:[],curationVersion:7,selection:null,pinned:false,position:0,captionOverride:null,altText:null};
beforeAll(()=>{window.matchMedia=((()=>({matches:false,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()})) as unknown as typeof window.matchMedia);global.ResizeObserver=class{observe(){}unobserve(){}disconnect(){}};Element.prototype.scrollIntoView=jest.fn();});
beforeEach(()=>{jest.clearAllMocks();get.mockImplementation((path:string)=>Promise.resolve(path==='/feeds'?{items:[feed]}:path==='/activities'?{items:[]}:path==='/media'?{items:[item],total:1}:path==='/status'?{enabled:true,configured:true,syncing:false,incomplete:false,importedCount:1,profile:{username:'synthetic'},intervalMinutes:60}:{}));patch.mockResolvedValue({updated:1});post.mockResolvedValue(feed);});
function show(){render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MantineProvider><MemoryRouter><SocialGalleryPage/></MemoryRouter></MantineProvider></QueryClientProvider>);}
test('bulk moderation sends displayed revision values and never touches the provider',async()=>{
  show();await screen.findByText('Synthetic caption');fireEvent.click(screen.getByLabelText('Select post 101'));fireEvent.click(screen.getByRole('button',{name:'Hide Globally'}));
  await waitFor(()=>expect(patch).toHaveBeenCalledWith('/media',{items:[{id:'101',curationVersion:7}],changes:{hidden:true}}));expect(post).not.toHaveBeenCalled();
});
test('publishing sends only the feed fields with its current comparison revision',async()=>{
  show();await screen.findByText('Synthetic caption');fireEvent.click(screen.getByRole('textbox',{name:'Gallery'}));fireEvent.click(await screen.findByRole('option',{name:/Website.*Draft/}));
  fireEvent.click(await screen.findByRole('button',{name:'Publish'}));await waitFor(()=>expect(patch).toHaveBeenCalledWith('/feeds/website',{name:'Website',slug:'website',settings:defaultGallerySettings,enabled:true,expectedUpdatedAt:feed.updatedAt}));
});

