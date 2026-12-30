import { parseEventRoutingRules, type EventRoutingRule } from '../../config/eventRoutingConfig.js';
import { chooseReservationRoute,protectedDepartureGuests,eventRouteCapacity,type RouteAssignment } from '../eventRoutingPolicy.js';
const rule:EventRoutingRule={id:'synthetic-nye',enabled:true,date:'2026-12-31',productIds:[32],timeZone:'Europe/Warsaw',departures:['17:00','19:30'],routes:[
  {key:'coco',name:'Coco',capacity:150,colours:{'17:00':{name:'Red',hex:'#FF0000'},'19:30':{name:'Green',hex:'#00FF00'}}},
  {key:'aura',name:'Aura',capacity:null,colours:{'17:00':{name:'Blue',hex:'#0000FF'},'19:30':{name:'Yellow',hex:'#FFFF00'}}},
]};
const assigned=(id:number,guests:number,departure='17:00'):RouteAssignment=>({bookingId:id,routeKey:'coco',guests,departure,colour:rule.routes[0].colours[departure],revision:1});
test('one shared Coco limit across both departures; whole reservations overflow together',()=>{
  const saved=[assigned(1,146)];
  expect(chooseReservationRoute(rule,{id:2,guests:4,departure:'19:30',attended:0},saved)).toMatchObject({routeKey:'coco',guests:4,colour:{name:'Green'}});
  expect(chooseReservationRoute(rule,{id:2,guests:5,departure:'19:30',attended:0},saved)).toMatchObject({routeKey:'aura',guests:5,colour:{name:'Yellow'}});
  expect(chooseReservationRoute(rule,{id:2,guests:151,departure:'17:00',attended:0},[])).toMatchObject({routeKey:'aura',guests:151});
});
test('retries preserve a reservation and its handed-out colour after configuration changes',()=>{
  const changed=structuredClone(rule);changed.routes[0].colours['17:00']={name:'Purple',hex:'#AA00AA'};
  expect(chooseReservationRoute(changed,{id:1,guests:150,departure:'17:00',attended:3},[assigned(1,150)])).toMatchObject({routeKey:'coco',colour:{name:'Red'},guests:150});
});
test('a larger existing reservation cannot silently exceed capacity or switch its wristbands',()=>{
  const saved=[assigned(1,10),assigned(2,140,'19:30')];
  expect(()=>chooseReservationRoute(rule,{id:1,guests:11,departure:'17:00',attended:2},saved)).toThrow('entire reservation');
  expect(()=>chooseReservationRoute(rule,{id:1,guests:11,departure:'17:00',attended:2},saved,'aura')).toThrow('Checked-in guests');
  expect(chooseReservationRoute(rule,{id:1,guests:11,departure:'17:00',attended:0},saved,'aura')).toMatchObject({routeKey:'aura',guests:11});
});
test('unknown times and unconfigured colours require an explicit fix instead of invented assignments',()=>{
  expect(()=>chooseReservationRoute(rule,{id:1,guests:1,departure:'21:00',attended:0},[])).toThrow('departure');
  expect(()=>chooseReservationRoute(rule,{id:1,guests:1,departure:null,attended:0},[])).toThrow('departure');
  const changed=structuredClone(rule);changed.routes[0].colours={};
  expect(()=>chooseReservationRoute(changed,{id:1,guests:1,departure:'17:00',attended:0},[])).toThrow('Configure');
});
test('configuration prevents overlapping active scopes and unsafe CSS colours',()=>{
  expect(parseEventRoutingRules(JSON.stringify([rule]))).toEqual([rule]);
  expect(()=>parseEventRoutingRules([rule,{...rule,id:'another'}])).toThrow('already covers');
  const changed=structuredClone(rule);changed.routes[0].colours['17:00'].hex='url(https://example.test)';
  expect(()=>parseEventRoutingRules([changed])).toThrow('hex colour');
  expect(()=>parseEventRoutingRules([{...rule,date:'2026-02-30'}])).toThrow('valid event date');
  expect(()=>parseEventRoutingRules([{...rule,routes:[{...rule.routes[0],capacity:null},rule.routes[1]]}])).toThrow('overflow');
});

test('the early departure remains one route and its places are protected before it checks in',()=>{
  const fixed={...rule,departureRoutes:{'17:00':'coco'}};
  const bookings=[{id:1,guests:14,departure:'17:00',attended:0},{id:2,guests:140,departure:'19:30',attended:0}];
  const held=protectedDepartureGuests(fixed,bookings,[],2);expect(held).toEqual({coco:14});
  expect(chooseReservationRoute(fixed,bookings[1],[],undefined,held).routeKey).toBe('aura');
  expect(chooseReservationRoute(fixed,bookings[0],[],undefined,protectedDepartureGuests(fixed,bookings,[],1)).routeKey).toBe('coco');
  expect(()=>chooseReservationRoute(fixed,bookings[0],[],'aura')).toThrow('stays together');
  expect(()=>chooseReservationRoute(fixed,{...bookings[0],guests:151},[])).toThrow('cannot be split');
});

test('protected places do not double count issued bands and still protect later guest-count growth',()=>{
  const fixed={...rule,departureRoutes:{'17:00':'coco'}},saved=[assigned(1,10)];
  expect(protectedDepartureGuests(fixed,[{id:1,guests:14,departure:'17:00',attended:0}],saved)).toEqual({coco:4});
  expect(()=>parseEventRoutingRules([{...fixed,departureRoutes:{'18:00':'coco'}}])).toThrow('configured departure');
  expect(()=>parseEventRoutingRules([{...fixed,departureRoutes:{'17:00':'missing'}}])).toThrow('configured departure');
});

test('non-overlapping departures each use their own capacity while every booking stays together',()=>{
  const separate:EventRoutingRule={...rule,capacityScope:'departure',departureRoutes:{'17:00':'coco'}};
  const early={id:1,guests:146,departure:'17:00',attended:0},late={id:2,guests:150,departure:'19:30',attended:0};
  expect(protectedDepartureGuests(separate,[early,late],[],late.id)).toEqual({});
  expect(chooseReservationRoute(separate,late,[assigned(early.id,146)],undefined,protectedDepartureGuests(separate,[early,late],[],late.id)).routeKey).toBe('coco');
  expect(chooseReservationRoute(separate,{id:3,guests:1,departure:'19:30',attended:0},[assigned(1,146),assigned(2,150,'19:30')]).routeKey).toBe('aura');
  expect(()=>chooseReservationRoute(separate,{id:3,guests:5,departure:'17:00',attended:0},[assigned(1,146),assigned(2,150,'19:30')])).toThrow('cannot be split');
  expect(eventRouteCapacity(separate,[early,late],[assigned(1,146),assigned(2,150,'19:30')],'coco')).toEqual({capacityScope:'departure',reserved:296,pools:[{departure:'17:00',reserved:146},{departure:'19:30',reserved:150}]});
});

test('fixed-departure protection is scoped to its pool and accounts for moved and held wristbands',()=>{
  const separate:EventRoutingRule={...rule,capacityScope:'departure',departureRoutes:{'17:00':'coco'}};
  const moved={id:1,guests:10,departure:'17:00',attended:0},saved=[assigned(1,10,'19:30'),assigned(2,130,'19:30')];
  expect(protectedDepartureGuests(separate,[moved],saved,undefined,'17:00')).toEqual({coco:10});
  expect(protectedDepartureGuests(separate,[moved],saved,undefined,'19:30')).toEqual({});
  expect(eventRouteCapacity(separate,[moved],saved,'coco')).toEqual({capacityScope:'departure',reserved:150,pools:[{departure:'17:00',reserved:10},{departure:'19:30',reserved:140}]});
  expect(()=>parseEventRoutingRules([{...separate,capacityScope:'counter'}])).toThrow('Capacity scope');
  expect(parseEventRoutingRules([{...separate,capacityScope:'event'}])[0].capacityScope).toBe('event');
});
