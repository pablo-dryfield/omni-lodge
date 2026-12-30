export const EVENT_ROUTING_KEY = 'EVENT_ROUTING_RULES';
export type WristbandColour = { name: string; hex: string };
export type EventRoute = { key: string; name: string; capacity: number | null; colours: Record<string, WristbandColour> };
export type EventRoutingRule = { id: string; enabled: boolean; date: string; productIds: number[]; timeZone: string; departures: string[]; routes: EventRoute[];departureRoutes?:Record<string,string>;capacityScope?:'event'|'departure' };

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const identifier = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(value);
const text = (value: unknown, max = 80): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= max && !/[\x00-\x1f]/.test(value);
const time = (value: unknown): value is string => typeof value === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(value);
export function parseEventRoutingRules(value: unknown): EventRoutingRule[] {
  let input: unknown = value;
  if (typeof input === 'string') { try { input = JSON.parse(input); } catch { throw new Error('Event routing must be valid JSON.'); } }
  if (!Array.isArray(input) || input.length > 50) throw new Error('Configure up to 50 event routing rules.');
  const ids = new Set<string>(), scopes = new Set<string>();
  return input.map((raw): EventRoutingRule => {
    if (!object(raw) || !identifier(raw.id) || ids.has(raw.id) || typeof raw.enabled !== 'boolean') throw new Error('Each event needs a unique ID and enabled flag.');
    ids.add(raw.id);
    if (typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date) || new Date(raw.date+'T12:00:00Z').toISOString().slice(0,10) !== raw.date) throw new Error('Choose a valid event date.');
    if (!text(raw.timeZone,64)) throw new Error('Choose an event timezone.');
    try { new Intl.DateTimeFormat('en',{timeZone:raw.timeZone}).format(); } catch { throw new Error('Choose a valid event timezone.'); }
    if (!Array.isArray(raw.productIds) || !raw.productIds.length || raw.productIds.length>100 || raw.productIds.some(p=>!Number.isSafeInteger(p)||p<1) || new Set(raw.productIds).size!==raw.productIds.length) throw new Error('Choose unique event product IDs.');
    if (!Array.isArray(raw.departures) || !raw.departures.length || raw.departures.length>24 || raw.departures.some(d=>!time(d)) || new Set(raw.departures).size!==raw.departures.length) throw new Error('Choose unique event departure times.');
    const departures = raw.departures as string[];
    if(raw.capacityScope!==undefined&&raw.capacityScope!=='event'&&raw.capacityScope!=='departure')throw new Error('Capacity scope must be event or departure. Use departure only when groups do not overlap at the venue.');
    if (raw.enabled) for (const product of raw.productIds) { const scope=raw.date+':'+product; if(scopes.has(scope))throw new Error('An enabled event already covers this product and date.'); scopes.add(scope); }
    if (!Array.isArray(raw.routes) || raw.routes.length<2 || raw.routes.length>10) throw new Error('Configure two to ten routes in allocation order.');
    const rawRoutes=raw.routes;
    const routeIds=new Set<string>();
    const routes=rawRoutes.map((route,index): EventRoute=>{
      if(!object(route)||!identifier(route.key)||routeIds.has(route.key)||!text(route.name))throw new Error('Each route needs a unique ID and name.');
      routeIds.add(route.key);
      if(route.capacity!==null&&(!Number.isSafeInteger(route.capacity)||Number(route.capacity)<1||Number(route.capacity)>100000))throw new Error('Route capacity must be a positive whole number, or null for the overflow route.');
      if((index===rawRoutes.length-1)!==(route.capacity===null))throw new Error('Only the final overflow route must have unlimited capacity.');
      if(!object(route.colours))throw new Error('Configure wristband colours by departure.');
      const colours:Record<string,WristbandColour>={};
      for(const [departure,colour] of Object.entries(route.colours)){
        if(!departures.includes(departure)||!object(colour)||!text(colour.name,40)||typeof colour.hex!=='string'||!/^#[0-9a-f]{6}$/i.test(colour.hex))throw new Error('Each wristband colour needs a departure, readable name and six-digit hex colour.');
        colours[departure]={name:colour.name.trim(),hex:colour.hex.toUpperCase()};
      }
      return {key:route.key,name:route.name.trim(),capacity:route.capacity as number|null,colours};
    });
    const departureRoutes:Record<string,string>={};
    if(raw.departureRoutes!==undefined){
      if(!object(raw.departureRoutes))throw new Error('Fixed departure routes must map a departure to one configured route.');
      for(const [departure,route]of Object.entries(raw.departureRoutes)){
        if(!departures.includes(departure)||typeof route!=='string'||!routeIds.has(route))throw new Error('Choose a configured departure and route for each fixed group.');
        departureRoutes[departure]=route;
      }
    }
    return {id:raw.id,enabled:raw.enabled,date:raw.date,productIds:raw.productIds as number[],timeZone:raw.timeZone,departures,routes,...(raw.departureRoutes!==undefined?{departureRoutes}:{}),...(raw.capacityScope!==undefined?{capacityScope:raw.capacityScope}:{})};
  });
}
