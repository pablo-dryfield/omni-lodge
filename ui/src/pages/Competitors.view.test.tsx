import type {ReactNode} from 'react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {fireEvent,render,screen,within} from '@testing-library/react';
import {MemoryRouter,useLocation} from 'react-router-dom';
import Competitors from './Competitors';
import {checkCompetitors,getCompetitors} from '../api/competitors';
import type {CompetitorOverview} from '../api/competitors';

jest.mock('../api/competitors',()=>({getCompetitors:jest.fn(),checkCompetitors:jest.fn(),saveCompetitorConfig:jest.fn(),saveCompetitorObservation:jest.fn()}));
jest.mock('../components/access/PageAccessGuard',()=>({PageAccessGuard:({children}:{children:ReactNode})=>children}));
const mockDispatch=jest.fn();
let mockCanConfigure=false;
jest.mock('../store/hooks',()=>({useAppDispatch:()=>mockDispatch}));
jest.mock('../hooks/useModuleAccess',()=>({useModuleAccess:()=>({canView:true,canCreate:mockCanConfigure,canUpdate:mockCanConfigure})}));
jest.mock('recharts',()=>({ResponsiveContainer:()=>null,LineChart:()=>null,Line:()=>null,CartesianGrid:()=>null,Legend:()=>null,Tooltip:()=>null,XAxis:()=>null,YAxis:()=>null}));
class TestResizeObserver implements ResizeObserver {
  observe(_target:Element):void {}
  unobserve(_target:Element):void {}
  disconnect():void {}
}
global.ResizeObserver=TestResizeObserver;

const data:CompetitorOverview={
  config:{enabled:true,hour:8,checksPerDay:4,competitors:[{id:'our',name:'Our Crawl',isOwn:true,enabled:true,listings:[{platformId:1,url:'https://google.com/maps/test',label:'Our Crawl',method:'public-page',enabled:true}]}]},
  today:'2026-11-17',start:'2026-11-11',timeZone:'Europe/Warsaw',schedule:['02:00','08:00','14:00','20:00'],running:false,
  platforms:[{id:1,name:'Google',slug:'google',isActive:true,platformUrl:'https://google.com/'}],
  sources:[{key:'abc',competitorId:'our',platformId:1,url:'https://google.com/maps/test',label:'Our Crawl',enabled:true,latest:{date:'2026-11-15',reviewCount:20,rating:4.8,ratingMax:5,observedAt:'2026-11-15T08:00:00Z',method:'manual'},dailyChange:null,check:{status:'failed',checkedAt:'2026-11-17T08:00:00Z',error:'The platform returned HTTP 403.'}}],
  snapshots:[],
};
const Location=()=>{const location=useLocation();return <output data-testid="location">{location.search}</output>;};
function show(entry='/competitors?days=7&platform=1'){
  const client=new QueryClient({defaultOptions:{queries:{retry:false}}});
  return render(<QueryClientProvider client={client}><MemoryRouter initialEntries={[entry]}><MantineProvider><Competitors/><Location/></MantineProvider></MemoryRouter></QueryClientProvider>);
}
beforeEach(()=>{
  jest.clearAllMocks();mockCanConfigure=false;
  (getCompetitors as jest.Mock).mockResolvedValue(data);
  Object.defineProperty(window,'matchMedia',{writable:true,value:jest.fn().mockImplementation(query=>({matches:false,media:query,addListener:jest.fn(),removeListener:jest.fn(),addEventListener:jest.fn(),removeEventListener:jest.fn(),dispatchEvent:jest.fn()}))});
});

it('shows the failed source and last good figure, while managers cannot configure or correct it',async()=>{
  show();
  expect(await screen.findByRole('heading',{name:'Competitors',exact:true})).toBeInTheDocument();
  expect(screen.getByRole('heading',{name:'1 listing needs attention'})).toBeInTheDocument();
  expect(screen.getAllByText('The platform returned HTTP 403.').length).toBeGreaterThan(0);
  fireEvent.click(screen.getByRole('button',{name:/Our Crawl.*Google/}));
  expect(await screen.findByRole('button',{name:'Copy diagnostics'})).toBeInTheDocument();
  expect(screen.getByText('Last good observation: 20 reviews on 2026-11-15.')).toBeInTheDocument();
  expect(screen.getByText('20',{exact:true})).toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Manage tracking'})).not.toBeInTheDocument();
  expect(screen.queryByRole('button',{name:'Record observation'})).not.toBeInTheDocument();
  expect(getCompetitors).toHaveBeenCalledWith(7);
  expect(screen.getByTestId('location')).toHaveTextContent('days=7&platform=1');
});
it('allows owners to edit the same configuration and requires a change reason',async()=>{
  mockCanConfigure=true;show();
  fireEvent.click(await screen.findByRole('button',{name:'Manage tracking'}));
  const dialog=await screen.findByRole('dialog',{name:'Competitor tracking settings'});
  expect(within(dialog).getByRole('textbox',{name:'Checks per day'})).toHaveValue('4');
  expect(within(dialog).getByRole('button',{name:'Save tracking settings'})).toBeDisabled();
  fireEvent.change(within(dialog).getByRole('textbox',{name:'Reason for change'}),{target:{value:'Increase observation frequency'}});
  expect(within(dialog).getByRole('button',{name:'Save tracking settings'})).toBeEnabled();
});
it('retries only the failed listing without fetching all platforms again',async()=>{
  (checkCompetitors as jest.Mock).mockResolvedValue(undefined);show();
  await screen.findByRole('heading',{name:'Competitors',exact:true});
  fireEvent.click(screen.getByRole('button',{name:/Our Crawl.*Google/}));
  fireEvent.click(await screen.findByRole('button',{name:'Retry listing'}));
  expect(await screen.findByText('Retry requested for this listing. Other listings will not be fetched.')).toBeInTheDocument();
  expect(checkCompetitors).toHaveBeenCalledTimes(1);
  expect(checkCompetitors).toHaveBeenCalledWith('abc');
});
it('displays a traceable server error rather than crashing on the monitored response object',async()=>{
  (getCompetitors as jest.Mock).mockRejectedValue({response:{data:{error:{message:'Request failed. Error reference: test-reference.',reference:'test-reference'}}}});
  show();
  expect(await screen.findByText('Request failed. Error reference: test-reference.')).toBeInTheDocument();
  expect(screen.getByRole('button',{name:'Retry'})).toBeInTheDocument();
});
it('explains estimated shared provider usage before saving a Google collection schedule',async()=>{
  mockCanConfigure=true;
  const google:CompetitorOverview=JSON.parse(JSON.stringify(data));
  google.config.competitors[0].listings[0].method='google-maps';
  (getCompetitors as jest.Mock).mockResolvedValue(google);show();
  fireEvent.click(await screen.findByRole('button',{name:'Manage tracking'}));
  const dialog=await screen.findByRole('dialog',{name:'Competitor tracking settings'});
  expect(within(dialog).getByRole('alert',{name:'Shared SerpApi search quota'})).toHaveTextContent('approximately 120 searches per 30 days');
  expect(within(dialog).getByRole('textbox',{name:'Collection method'})).toHaveValue('Google Maps / SerpApi');
});
it('opens the right competitor and platform when an owner configures a missing listing',async()=>{
  mockCanConfigure=true;
  const missing:CompetitorOverview=JSON.parse(JSON.stringify(data));
  missing.config.competitors.push({id:'other',name:'Other Crawl',isOwn:false,enabled:true,listings:[]});
  (getCompetitors as jest.Mock).mockResolvedValue(missing);show();
  expect(await screen.findByText('Listing links still needed: Other Crawl.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('button',{name:'Configure listing for Other Crawl'}));
  const dialog=await screen.findByRole('dialog',{name:'Competitor tracking settings'});
  expect(within(dialog).getByRole('textbox',{name:'Competitor name'})).toHaveValue('Other Crawl');
  expect(within(dialog).getByRole('textbox',{name:'Platform'})).toHaveValue('Google');
  expect(within(dialog).getByRole('textbox',{name:'Listing URL'})).toHaveValue('');
});
it('shows all five Civitatis observations and keeps a chosen language in the URL',async()=>{
  const localized:CompetitorOverview=JSON.parse(JSON.stringify(data));
  localized.platforms=[{id:6,name:'Civitatis',slug:'civitatis',isActive:true,platformUrl:'https://www.civitatis.com/'}];
  localized.sources=['en','es','fr','it','pt'].map((language,i)=>({...data.sources[0],key:`civi-${language}`,platformId:6,url:`https://www.civitatis.com/${language}/krakow/pub-crawl/`,label:`Pub Crawl ${language}`,check:null,latest:{...data.sources[0].latest!,date:localized.today,reviewCount:i+3,rating:9.3,ratingMax:10}}));
  localized.config.competitors[0].listings=localized.sources.map(s=>({platformId:6,url:s.url,label:s.label,method:'public-page',enabled:true}));
  (getCompetitors as jest.Mock).mockResolvedValue(localized);show('/competitors?days=7&platform=6');
  const selector=await screen.findByRole('textbox',{name:'Listing language'});
  expect(selector).toHaveValue('All Languages');
  expect(screen.getAllByTestId(/^listing-civi-/)).toHaveLength(5);
  expect(within(screen.getByTestId('listing-civi-en')).getByText('3',{exact:true})).toBeInTheDocument();
  expect(within(screen.getByTestId('listing-civi-pt')).getByText('7',{exact:true})).toBeInTheDocument();
  fireEvent.click(selector);fireEvent.click(await screen.findByRole('option',{name:'English',exact:true}));
  expect(screen.getByTestId('location')).toHaveTextContent('language=en');
  expect(screen.getAllByTestId(/^listing-civi-/)).toHaveLength(1);
  expect(screen.getByTestId('listing-civi-en')).toBeInTheDocument();
});
