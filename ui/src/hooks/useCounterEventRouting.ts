import { useCallback, useRef, useState } from 'react';
import { isAxiosError } from 'axios';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import axios from '../utils/axiosInstance';
export type WristbandAssignment = { bookingId: number; routeKey: string; routeName: string; guests: number; departure: string; colour: { name: string; hex: string }; revision: number };
export type CounterEventRouting = {
  eventId: string; date: string; timeZone: string;
  routes: Array<{ key: string; name: string; capacity: number | null; reserved: number }>;
  departures: Array<{ time: string; guests: number; bookings: number }>;
  unresolved: Array<{ bookingId: number; departure: string | null; guests: number }>;
  heldReservations: WristbandAssignment[];
  reservations: Array<{ bookingId: number; guests: number; departure: string | null; assignment: WristbandAssignment | null; needsReview: boolean }>;
};
export function useCounterEventRouting(counterId: number | null, enabled: boolean, userId:number|null) {
  const client=useQueryClient(),[busy,setBusy]=useState(false),[actionError,setActionError]=useState<string|null>(null);
  const confirmed=useRef(new Map<string,WristbandAssignment>());
  const getReservedAssignment=useCallback((bookingId:number)=>confirmed.current.get(`${userId}/${counterId}/${bookingId}`),[counterId,userId]);
  const getReservedRevision=useCallback((bookingId:number)=>getReservedAssignment(bookingId)?.revision,[getReservedAssignment]);
  const key=['counter-event-routing',userId,counterId];
  const query=useQuery<CounterEventRouting|null>({queryKey:key,enabled:enabled&&counterId!==null&&userId!==null,queryFn:async()=> (await axios.get(`/counters/${counterId}/event-routing`)).data,staleTime:15000,refetchInterval:enabled?30000:false});
  const reserve=useCallback(async(bookingId:number):Promise<boolean>=>{
    if(counterId===null||userId===null)return false;
    setBusy(true);setActionError(null);
    try{
      const {data}=await axios.post<WristbandAssignment|null>(`/counters/${counterId}/event-routing/${bookingId}`,{});
      if(data)confirmed.current.set(`${userId}/${counterId}/${bookingId}`,data);else confirmed.current.delete(`${userId}/${counterId}/${bookingId}`);
      if(data)client.setQueryData<CounterEventRouting|null>(['counter-event-routing',userId,counterId],(previous:CounterEventRouting|null|undefined)=>previous?{...previous,reservations:previous.reservations.map(r=>r.bookingId===bookingId?{...r,assignment:data,needsReview:false}:r)}:previous);
      await client.invalidateQueries({queryKey:['counter-event-routing',userId,counterId]});
      return true;
    }catch(error){setActionError(isAxiosError(error)?String(error.response?.data?.message??error.response?.data?.error??error.message):'Could not assign a wristband. Refresh and retry.');return false;}
    finally{setBusy(false);}
  },[counterId,client,userId]);
  return {data:query.data,error:actionError??(query.error?'Unable to load wristband assignments. Refresh before check-in.':null),busy,reserve,getReservedRevision,getReservedAssignment};
}
