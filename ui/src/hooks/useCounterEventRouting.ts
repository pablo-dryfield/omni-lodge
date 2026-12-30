import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import axios from '../utils/axiosInstance';
import type { EventCapacityRoute } from '../components/counters/EventCapacitySummary';
export type WristbandAssignment = { bookingId: number; routeKey: string; routeName: string; guests: number; departure: string; colour: { name: string; hex: string }; revision: number };
export type CounterEventRouting = {
  eventId: string; date: string; timeZone: string;
  departureRoutes?: Record<string, string>;
  routes: EventCapacityRoute[];
  departures: Array<{ time: string; guests: number; bookings: number }>;
  unresolved: Array<{ bookingId: number; departure: string | null; guests: number }>;
  heldReservations: WristbandAssignment[];
  reservations: Array<{ bookingId: number; guests: number; departure: string | null; assignment: WristbandAssignment | null; needsReview: boolean }>;
};
export function useCounterEventRouting(counterId: number | null, enabled: boolean, userId:number|null, prepareOnLoad=true) {
  const client=useQueryClient(),[actionError,setActionError]=useState<string|null>(null);
  const key=['counter-event-routing',userId,counterId,prepareOnLoad?'prepare':'read'];
  const query=useQuery<CounterEventRouting|null>({queryKey:key,enabled:enabled&&counterId!==null&&userId!==null,queryFn:async()=> {
    if(prepareOnLoad)await axios.post(`/counters/${counterId}/event-routing/prepare`,{});
    return (await axios.get(`/counters/${counterId}/event-routing`)).data;
  },retry:false,staleTime:0,refetchInterval:false,refetchOnWindowFocus:false,refetchOnReconnect:false});
  const getReservedAssignment=useCallback((bookingId:number)=>query.data?.reservations.find(reservation=>reservation.bookingId===bookingId)?.assignment??undefined,[query.data]);
  const getReservedRevision=useCallback((bookingId:number)=>getReservedAssignment(bookingId)?.revision,[getReservedAssignment]);
  // Full/Partial only stage local attendance. Colours are already reserved when
  // entering this step; the exact revision is rechecked by the final save.
  const validateDraftAssignment=useCallback((bookingId:number,expectedRevision?:number):boolean=>{
    setActionError(null);
    if(counterId===null||userId===null||query.isFetching||query.error||query.data===undefined){setActionError('Wristbands are not ready. Refresh the reservations before check-in.');return false;}
    if(query.data===null)return true;
    const reservation=query.data.reservations.find(row=>row.bookingId===bookingId);
    if(!reservation?.assignment||reservation.needsReview){setActionError('This booking needs its wristband assignment reviewed before check-in.');return false;}
    if(expectedRevision!==undefined&&reservation.assignment.revision!==expectedRevision){setActionError('The wristband colour changed after this draft was started. Review the colour and reset the draft before checking in.');return false;}
    return true;
  },[counterId,userId,query.data,query.error,query.isFetching]);
  const refresh=useCallback(()=>{setActionError(null);return client.invalidateQueries({queryKey:['counter-event-routing',userId,counterId]});},[client,userId,counterId]);
  return {data:query.data,error:actionError??(query.error?'Unable to load wristband assignments. Refresh before check-in.':null),busy:query.isFetching,validateDraftAssignment,getReservedRevision,getReservedAssignment,refresh};
}
