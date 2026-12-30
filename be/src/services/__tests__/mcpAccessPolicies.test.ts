import {withCapabilityAccess} from '../mcp/accessPolicies';
import type {Capability} from '../mcp/contracts';
const capability=(name:string,overrides:Partial<Capability>={})=>({name,...overrides}) as Capability;
test('a new adapter cannot silently enter the registry without its UI access policy',()=>{
  expect(()=>withCapabilityAccess(capability('unknown.action'))).toThrow('Declare the page/module policy');
  expect(()=>withCapabilityAccess(capability('catalog.unknown'))).toThrow();
  expect(withCapabilityAccess(capability('catalog.channel_prices'))).toMatchObject({pageAnyOf:['settings-channel-product-prices'],moduleAction:['channel-product-price-management','view']});
});
test('exact explicit permissions and non-read module actions are retained',()=>{
  const explicit=capability('catalog.custom',{pageAnyOf:['settings-custom'],moduleActions:[['custom','create']]});
  expect(withCapabilityAccess(explicit)).toBe(explicit);
  expect(withCapabilityAccess(capability('bookings.local_amend',{moduleAction:['booking-management','update']}))).toMatchObject({pageAnyOf:['bookings','bookings-manifest'],moduleAction:['booking-management','update']});
  expect(withCapabilityAccess(capability('counters.event_overview'))).toMatchObject({pageAnyOf:['counters']});
});
