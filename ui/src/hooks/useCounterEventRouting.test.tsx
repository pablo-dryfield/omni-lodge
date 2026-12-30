import type { PropsWithChildren } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { focusManager, onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import axios from '../utils/axiosInstance';
import { useCounterEventRouting } from './useCounterEventRouting';
jest.mock('../utils/axiosInstance',()=>({__esModule:true,default:{post:jest.fn(),get:jest.fn()}}));
beforeEach(()=>jest.clearAllMocks());

test('opening reservation check preassigns stable colours before loading the customer cards without marking attendance',async()=>{
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  (axios.post as jest.Mock).mockResolvedValue({data:{assigned:[{bookingId:7}]}});
  (axios.get as jest.Mock).mockResolvedValue({data:{eventId:'synthetic',reservations:[{bookingId:7,assignment:{colour:{name:'Yellow',hex:'#FFEB00'}}}]}});
  const wrapper=({children}:PropsWithChildren)=> <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  const {result,unmount}=renderHook(()=>useCounterEventRouting(23,true,1),{wrapper});
  await waitFor(()=>expect(result.current.data?.reservations[0].assignment?.colour.name).toBe('Yellow'));
  expect(axios.post).toHaveBeenCalledWith('/counters/23/event-routing/prepare',{});
  expect(axios.get).toHaveBeenCalledWith('/counters/23/event-routing');
  expect((axios.post as jest.Mock).mock.invocationCallOrder[0]).toBeLessThan((axios.get as jest.Mock).mock.invocationCallOrder[0]);
  expect((axios.post as jest.Mock).mock.calls).toHaveLength(1);
  unmount();client.clear();
});

const assignment={bookingId:7,routeKey:'coco',routeName:'Coco',guests:3,departure:'19:30',colour:{name:'Yellow',hex:'#FFEB00'},revision:4};
function fixture(data:unknown){
  const client=new QueryClient({defaultOptions:{queries:{retry:false,gcTime:0}}});
  (axios.post as jest.Mock).mockResolvedValue({data:{assigned:[]}});
  (axios.get as jest.Mock).mockResolvedValue({data});
  const wrapper=({children}:PropsWithChildren)=><QueryClientProvider client={client}>{children}</QueryClientProvider>;
  return {client,wrapper};
}

test('Full/Partial draft validation uses the loaded colour and revision with zero extra HTTP requests',async()=>{
  const {client,wrapper}=fixture({eventId:'synthetic',reservations:[{bookingId:7,assignment,needsReview:false}]});
  const {result,unmount}=renderHook(()=>useCounterEventRouting(23,true,1),{wrapper});
  await waitFor(()=>expect(result.current.data).toBeDefined());
  act(()=>{expect(result.current.validateDraftAssignment(7)).toBe(true);expect(result.current.validateDraftAssignment(7,4)).toBe(true);});
  expect(result.current.getReservedRevision(7)).toBe(4);
  expect(axios.post).toHaveBeenCalledTimes(1);expect(axios.get).toHaveBeenCalledTimes(1);
  act(()=>expect(result.current.validateDraftAssignment(7,3)).toBe(false));
  expect(result.current.error).toMatch(/colour changed/);
  expect(axios.post).toHaveBeenCalledTimes(1);expect(axios.get).toHaveBeenCalledTimes(1);
  unmount();client.clear();
});

test('routing does not poll, refetch on focus or reconnect while staff stage attendance',async()=>{
  jest.useFakeTimers();
  const {client,wrapper}=fixture({eventId:'synthetic',reservations:[{bookingId:7,assignment,needsReview:false}]});
  const {result,unmount}=renderHook(()=>useCounterEventRouting(23,true,1),{wrapper});
  try{
    await waitFor(()=>expect(result.current.data).toBeDefined());
    await act(async()=>{focusManager.setFocused(false);onlineManager.setOnline(false);focusManager.setFocused(true);onlineManager.setOnline(true);jest.advanceTimersByTime(60000);});
    expect(axios.post).toHaveBeenCalledTimes(1);expect(axios.get).toHaveBeenCalledTimes(1);
  }finally{unmount();client.clear();focusManager.setFocused(undefined);onlineManager.setOnline(true);jest.useRealTimers();}
});

test('entering the reservation step again refreshes colours once; local draft validation does not',async()=>{
  const {client,wrapper}=fixture({eventId:'synthetic',reservations:[{bookingId:7,assignment,needsReview:false}]});
  const {result,rerender,unmount}=renderHook(({enabled})=>useCounterEventRouting(23,enabled,1),{wrapper,initialProps:{enabled:true}});
  await waitFor(()=>expect(result.current.data).toBeDefined());
  rerender({enabled:false});expect(axios.post).toHaveBeenCalledTimes(1);
  rerender({enabled:true});await waitFor(()=>expect(axios.get).toHaveBeenCalledTimes(2));
  await waitFor(()=>expect(result.current.busy).toBe(false));
  act(()=>expect(result.current.validateDraftAssignment(7)).toBe(true));
  expect(axios.post).toHaveBeenCalledTimes(2);expect(axios.get).toHaveBeenCalledTimes(2);
  unmount();client.clear();
});

test.each([null,{eventId:'synthetic',reservations:[{bookingId:7,assignment:null,needsReview:true}]}])('non-event counters stay local and unresolved colours fail closed without per-booking HTTP',async data=>{
  const {client,wrapper}=fixture(data),{result,unmount}=renderHook(()=>useCounterEventRouting(23,true,1),{wrapper});
  await waitFor(()=>expect(result.current.data).toBeDefined());
  act(()=>expect(result.current.validateDraftAssignment(7)).toBe(data===null));
  expect(axios.post).toHaveBeenCalledTimes(1);expect(axios.get).toHaveBeenCalledTimes(1);
  unmount();client.clear();
});

test('opening counter Summary reads existing colours without preparing or changing assignments',async()=>{
  const {client,wrapper}=fixture({eventId:'synthetic',reservations:[{bookingId:7,assignment,needsReview:false}]});
  const {result,unmount}=renderHook(()=>useCounterEventRouting(23,true,1,false),{wrapper});
  await waitFor(()=>expect(result.current.getReservedAssignment(7)?.colour.name).toBe('Yellow'));
  expect(axios.get).toHaveBeenCalledTimes(1);expect(axios.post).not.toHaveBeenCalled();
  unmount();client.clear();
});
