import type {Capability} from './contracts.js';

type Access={pages:readonly string[];module?:string};
const catalogs:Record<string,Access>={
  channels:{pages:['settings-channels'],module:'channel-console'},
  channel_commissions:{pages:['settings-channel-commissions'],module:'channel-commission-management'},
  channel_prices:{pages:['settings-channel-product-prices'],module:'channel-product-price-management'},
  product_prices:{pages:['settings-product-prices'],module:'product-price-management'},
  product_addons:{pages:['settings-product-addons'],module:'product-addon-management'},
  currencies:{pages:['settings-product-prices']},
  venue_terms:{pages:['settings-venues'],module:'venue-directory'},venue_rates:{pages:['settings-venues'],module:'venue-directory'},
  review_platforms:{pages:['settings-review-platforms'],module:'review-platform-management'},
  staff_types:{pages:['settings-user-types'],module:'settings-user-types-admin'},
  shift_roles:{pages:['settings-shift-roles'],module:'shift-role-directory'},
};
const families:Record<string,Access>={
  bookings:{pages:['bookings','bookings-manifest'],module:'booking-management'},
  booking_payments:{pages:['bookings','bookings-manifest'],module:'booking-management'},
  payment_links:{pages:['bookings'],module:'booking-management'},bank_transfer:{pages:['bookings'],module:'bank-transfer-booking-management'},
  counters:{pages:['counters']},products:{pages:['settings-products'],module:'product-catalog'},
  staff:{pages:['users','settings-users'],module:'user-directory'},
  schedules:{pages:['scheduling']},tasks:{pages:['assistant-manager-tasks'],module:'am-task-management'},
  inventory:{pages:['finance']},marketing:{pages:['marketing'],module:'marketing-overview'},
  competitors:{pages:['competitors'],module:'competitor-reviews'},messages:{pages:['message-center'],module:'message-center-conversations'},
};
/** These are the current UI access surfaces, not new role grants. A compiled
 * adapter must declare its page and module policy before entering the registry.
 * Existing API authentication and object/role boundaries still run afterward. */
export function withCapabilityAccess(capability:Capability):Capability{
  if(capability.pageAnyOf?.length)return capability;
  const [family,entry]=capability.name.split('.'),policy=family==='catalog'?catalogs[entry]:families[family];
  if(!policy)throw new Error('Declare the page/module policy for '+capability.name);
  return {...capability,pageAnyOf:policy.pages,...(!capability.moduleAction&&!capability.moduleActions?.length&&policy.module?{moduleAction:[policy.module,'view'] as [string,string]}:{})};
}
