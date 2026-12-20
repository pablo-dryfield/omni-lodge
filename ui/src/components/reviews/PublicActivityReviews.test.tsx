import {fireEvent,render,screen,within} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter,useLocation} from 'react-router-dom';
import axios from '../../utils/axiosInstance';
import PublicActivityReviews from './PublicActivityReviews';
jest.mock('../../utils/axiosInstance',()=>({__esModule:true,default:{get:jest.fn()}}));
jest.mock('./ReviewArchivePanel',()=>({__esModule:true,default:({platform,canManage,autoSync}:{platform:string;canManage:boolean;autoSync:boolean})=><output data-testid="linked-archive">{JSON.stringify({platform,canManage,autoSync})}</output>}));
const Location=()=>{const location=useLocation();return <output data-testid="public-review-location">{location.search}</output>;};
function show(provider:'civitatis'|'freetour'){
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[`/reviews?tab=${provider}`]}><MantineProvider><PublicActivityReviews provider={provider}/><Location/></MantineProvider></MemoryRouter></QueryClientProvider>);
}
beforeEach(()=>{jest.clearAllMocks();Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn()}))});Object.defineProperty(global,'ResizeObserver',{writable:true,value:jest.fn().mockImplementation(()=>({observe:jest.fn(),unobserve:jest.fn(),disconnect:jest.fn()}))});});
it('switches translated text without duplicating reviews and preserves language in the URL',async()=>{
  (axios.get as jest.Mock).mockResolvedValue({data:{provider:'civitatis',observedAt:'2026-12-20T13:00:00Z',partial:true,sources:[],reviews:[{id:'101',name:'Guest',date:'2026-12-12',rating:5,ratingMax:5,originalLanguage:'es',originalComment:'Original review',variants:{en:{comment:'English translation',url:'https://www.civitatis.com/en/krakow/pub-crawl/'},es:{comment:'Original review',url:'https://www.civitatis.com/es/cracovia/pub-crawl-cracovia/'}}}]}});
  show('civitatis');expect(await screen.findByText('Original review')).toBeInTheDocument();
  expect(screen.getByRole('alert',{name:'Public review preview'})).toBeInTheDocument();
  fireEvent.click(screen.getByRole('textbox',{name:'Display Language'}));fireEvent.click(await screen.findByRole('option',{name:'English',exact:true}));
  expect(await screen.findByText('English translation')).toBeInTheDocument();expect(screen.getAllByTestId(/^civitatis-review-/)).toHaveLength(1);
  expect(screen.getByTestId('public-review-location')).toHaveTextContent('reviewLanguage=en');
  fireEvent.change(screen.getByRole('textbox',{name:'Search'}),{target:{value:'not present'}});expect(screen.getByText('No Reviews Found')).toBeInTheDocument();
});
it('reuses the existing Tripadvisor archive passively for FreeTour without granting edit or sync actions',async()=>{
  (axios.get as jest.Mock).mockResolvedValue({data:{provider:'freetour',mode:'tripadvisor',observedAt:'2026-12-20T13:00:00Z',sourceUrl:'https://www.freetour.com/krakow/crawl',tripadvisorUrl:'https://www.tripadvisor.com/Attraction_Review-d123-Reviews.html',displayedExternalCount:3081}});
  show('freetour');const linked=await screen.findByTestId('linked-archive');expect(linked).toHaveTextContent('"platform":"tripadvisor"');expect(linked).toHaveTextContent('"canManage":false');expect(linked).toHaveTextContent('"autoSync":false');
  expect(within(screen.getByRole('alert')).getByText(/no duplicate reviews or staff credit/i)).toBeInTheDocument();
});
it('shows provider failures rather than an invented empty review result',async()=>{
  (axios.get as jest.Mock).mockRejectedValue({response:{data:{error:'Supplier identity does not match.'}}});show('civitatis');
  expect(await screen.findByText('Supplier identity does not match.')).toBeInTheDocument();expect(screen.queryByText('No Reviews Found')).not.toBeInTheDocument();
});
