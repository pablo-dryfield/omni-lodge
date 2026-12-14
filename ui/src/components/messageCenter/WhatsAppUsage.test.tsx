import {render,screen} from '@testing-library/react';
import {MantineProvider} from '@mantine/core';
import {QueryClient,QueryClientProvider} from '@tanstack/react-query';
import {MemoryRouter} from 'react-router-dom';
import WhatsAppUsage from './WhatsAppUsage';
import {whatsappApi} from '../../api/whatsappMessages';
jest.mock('../../api/whatsappMessages',()=>({whatsappApi:{usage:jest.fn()}}));
beforeAll(()=>{window.matchMedia=query=>({matches:false,media:query,onchange:null,addListener:()=>{},removeListener:()=>{},addEventListener:()=>{},removeEventListener:()=>{},dispatchEvent:()=>true});global.ResizeObserver=class{observe(){} unobserve(){} disconnect(){}};});
it('shows a PLN rate-card estimate while Meta COST remains unavailable, with honest partial coverage',async()=>{
 (whatsappApi.usage as jest.Mock).mockResolvedValue({available:true,costAvailable:false,source:'meta',currency:'EUR',error:'Meta withholds COST.',fetchedAt:null,estimation:{rateCards:[],excludes:'Taxes'},local:[],points:[
  {date:'2026-12-13',start:1,country:'PL',volume:2,pricing_category:'UTILITY',pricing_type:'REGULAR',cost:null,pln:null,estimate:{pln:0.09,eur:0.0202,unitRate:0.0101,market:'Poland',basis:'reported tier',cardFrom:'2026-10-01',fx:{rate:4.4788,effectiveAt:'2026-12-11',source:'NBP Table A',table:'241/A/NBP/2026'}}},
  {date:'2026-12-13',start:2,country:'PL',volume:1,pricing_category:'SERVICE',pricing_type:'FREE_CUSTOMER_SERVICE',cost:null,pln:null,estimate:{pln:0,eur:0}},
  {date:'2026-12-13',start:3,volume:1,pricing_category:'UTILITY',pricing_type:'REGULAR',cost:null,pln:null,estimate:{pln:null,eur:null,reason:'Unknown recipient market'}},
 ]});
 render(<MantineProvider><QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}><MemoryRouter><WhatsAppUsage/></MemoryRouter></QueryClientProvider></MantineProvider>);
 expect(await screen.findByText('Meta withholds COST.')).toBeInTheDocument();
 expect(screen.getByText('3 / 4 messages priced')).toBeInTheDocument();
 expect(screen.getAllByText(/PLN.*0\.09/).length).toBe(1);
 expect(screen.getByText('Some messages are unpriced. See row details.')).toBeInTheDocument();
});
