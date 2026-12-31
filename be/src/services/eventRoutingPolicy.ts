import type { EventRoutingRule, WristbandColour } from '../config/eventRoutingConfig.js';
import HttpError from '../errors/HttpError.js';
export type RoutingBooking = { id: number; guests: number; departure: string | null; attended: number };
export type RouteAssignment = { bookingId: number; routeKey: string; guests: number; departure: string; colour: WristbandColour; revision: number };

/** Hold places for a fixed, unsplit departure even if the later group starts
 * checking in first. Issued reservations remain counted separately. */
export function protectedDepartureGuests(rule:EventRoutingRule,bookings:RoutingBooking[],assignments:RouteAssignment[],exceptBookingId?:number,capacityDeparture?:string):Record<string,number>{
  const protectedGuests:Record<string,number>={};
  const departure=capacityDeparture??bookings.find(b=>b.id===exceptBookingId)?.departure;
  for(const booking of bookings){
    if(booking.id===exceptBookingId||!booking.departure)continue;
    if(rule.capacityScope==='departure'&&departure&&booking.departure!==departure)continue;
    const route=rule.departureRoutes?.[booking.departure];if(!route)continue;
    const saved=assignments.find(a=>a.bookingId===booking.id&&a.routeKey===route&&(rule.capacityScope!=='departure'||a.departure===booking.departure));
    protectedGuests[route]=(protectedGuests[route]??0)+Math.max(0,booking.guests-(saved?.guests??0));
  }
  return protectedGuests;
}

/** Capacity is shared across counters and products. Non-overlapping departures
 * may explicitly use separate pools; the default remains one event-wide pool. */
export function chooseReservationRoute(rule: EventRoutingRule, booking: RoutingBooking, assignments: RouteAssignment[], requestedRoute?: string,protectedGuests:Record<string,number>={}): { routeKey: string; guests: number; departure: string; colour: WristbandColour } {
  if (!Number.isSafeInteger(booking.guests) || booking.guests<1) throw new HttpError(409,'This reservation has no confirmed guest count.');
  if (!booking.departure || !rule.departures.includes(booking.departure)) throw new HttpError(409,'Resolve this booking’s departure before assigning wristbands.');
  const existing=assignments.find(a=>a.bookingId===booking.id);
  const fixed=rule.departureRoutes?.[booking.departure];
  if(fixed&&requestedRoute&&requestedRoute!==fixed)throw new HttpError(409,'This departure stays together on its configured route. Do not split its bookings between venues.');
  if(fixed&&existing&&existing.routeKey!==fixed&&!requestedRoute)throw new HttpError(409,'This departure has a fixed route. A manager must review the previous wristbands.');
  if(existing&&existing.departure!==booking.departure&&!requestedRoute)throw new HttpError(409,'This reservation changed departure. A manager must confirm its new wristband assignment.');
  const reservedOn=(key:string)=>assignments.filter(a=>a.routeKey===key&&a.bookingId!==booking.id&&(rule.capacityScope!=='departure'||a.departure===booking.departure)).reduce((sum,a)=>sum+a.guests,0)+(protectedGuests[key]??0);
  const route=rule.routes.find(r=>r.key===(requestedRoute??existing?.routeKey??fixed))??(!requestedRoute&&!existing&&!fixed?rule.routes.find(r=>r.capacity===null||reservedOn(r.key)+booking.guests<=r.capacity):undefined);
  if(!route)throw new HttpError(400,'Choose an available route.');
  if(existing&&booking.attended>0&&(existing.routeKey!==route.key||existing.departure!==booking.departure))throw new HttpError(409,'Checked-in guests still hold their wristbands. Collect the wristbands and resolve attendance before changing their route or departure.');
  const guests=existing?.routeKey===route.key?Math.max(existing.guests,booking.guests):booking.guests;
  const reserved=reservedOn(route.key);
  if(route.capacity!==null&&reserved+guests>route.capacity)throw new HttpError(409,fixed?`${route.name} cannot fit the entire fixed-departure group. A manager must resolve the shared capacity; this group cannot be split.`:`${route.name} cannot fit this entire reservation. Reassign the whole reservation to the overflow route.`);
  // Saved colours identify wristbands already handed out; a config edit must not silently recolour them.
  const colour=existing&&existing.routeKey===route.key&&existing.departure===booking.departure?existing.colour:route.colours[booking.departure];
  if(!colour)throw new HttpError(409,`Configure ${route.name}’s wristband colour for ${booking.departure} before check-in.`);
  return {routeKey:route.key,guests,departure:booking.departure,colour};
}

/** Report all pools explicitly so clients never compare combined, sequential
 * groups with the capacity of one group. Released bands are excluded by callers. */
export function eventRouteCapacity(rule:EventRoutingRule,bookings:RoutingBooking[],assignments:RouteAssignment[],routeKey:string){
  const capacityScope=rule.capacityScope??'event';
  const departures=capacityScope==='departure'?[...new Set([...rule.departures,...assignments.map(a=>a.departure)])].sort():[null];
  const pools=departures.map(departure=>({departure,reserved:assignments.filter(a=>a.routeKey===routeKey&&(departure===null||a.departure===departure)).reduce((sum,a)=>sum+a.guests,0)+(protectedDepartureGuests(rule,bookings,assignments,undefined,departure??undefined)[routeKey]??0)}));
  return {capacityScope,pools,reserved:pools.reduce((sum,pool)=>sum+pool.reserved,0)};
}
