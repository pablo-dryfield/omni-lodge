import {z} from 'zod';
import {read,query,positiveId as id,type Capability} from './contracts.js';
import {MANAGER_ROLES} from '../../routes/schedulingRoles.js';

const booking=z.strictObject({bookingId:id});
const common={module:'Bookings',pageAnyOf:['bookings','bookings-manifest'],moduleAction:['booking-management','view'] as [string,string],
  permission:'Existing booking-management view, exact booking/product scope and native role/provider/refund policies. Preview availability is not authorization to execute a change.'};
export const bookingDetailCapabilities:Capability[]=[
  read({...common,name:'bookings.origin_rules',description:'Read the saved Combined Origin rules used by the Origin Report and whether this account can manage them. Refreshes the native configuration cache only; does not change attribution rules or booking data.',
    backend:'GET /api/bookings/origin-rules',input:z.strictObject({}),path:()=>'/api/bookings/origin-rules'}),
  read({...common,name:'bookings.merge_history',description:'Read recorded source/principal booking merges involving the exact permitted booking, including reason and recorded time. Does not merge, change the principal, collect money or change reporting counts.',
    backend:'GET /api/bookings/:bookingId/merge/history',input:booking,path:p=>`/api/bookings/${p.bookingId}/merge/history`}),
  read({...common,name:'bookings.amend_products',moduleActions:[['booking-management','view'],['booking-management','update']],
    description:'Read active replacement experience choices for one permitted booking using its normal amendment policy. Requires native management/update access and retains allowed product-type scope. Does not amend the booking or supplier reservation.',
    backend:'GET /api/bookings/:bookingId/amend-products',input:booking,path:p=>`/api/bookings/${p.bookingId}/amend-products`}),
  read({...common,name:'bookings.pending_external_refunds',roles:MANAGER_ROLES,
    description:'Read the existing paginated queue of outstanding external refund work within the connected manager account product scope. Does not acknowledge, refund or reconcile a supplier payment.',
    backend:'GET /api/bookings/pending-external-refunds',input:z.strictObject({limit:z.number().int().min(1).max(50).default(8),offset:z.number().int().min(0).max(1000000).default(0)}),path:p=>query('/api/bookings/pending-external-refunds',p)}),
  read({...common,name:'booking_payments.details',
    description:'Read the normal booking payment panel: recorded amounts, linked provider charges/refunds/disputes, safe method details, native truncation/warnings and actual provider availability. May query the existing payment provider; does not charge, refund or refresh a payment into a new paid state. Credentials are excluded.',
    backend:'GET /api/bookings/:bookingId/payments',input:booking,path:p=>`/api/bookings/${p.bookingId}/payments`}),
  read({...common,name:'bookings.partial_refund_preview',
    description:'Read the native partial-refund preview for an eligible permitted booking, including people/add-on amounts and the provider remaining balance. Existing refund-specific access rules apply. This is a read of provider state, never a refund request or approval.',
    backend:'GET /api/bookings/:bookingId/partial-refund-preview',input:booking,path:p=>`/api/bookings/${p.bookingId}/partial-refund-preview`}),
  read({...common,name:'bookings.ecwid_refund_preview',
    description:'Read the existing Ecwid refund preview for the exact permitted Ecwid booking. Provider availability and missing transaction references remain explicit. Does not cancel a reservation, issue a refund or repair Ecwid data.',
    backend:'GET /api/bookings/:bookingId/refund-preview',input:booking,path:p=>`/api/bookings/${p.bookingId}/refund-preview`}),
  read({...common,name:'bookings.ecwid_amend_preview',
    description:'Read the native Ecwid amendment preview and current eligibility for the exact permitted booking. Native management/product rules and provider availability still apply. Does not change the supplier order, price, guests or booking.',
    backend:'GET /api/bookings/:bookingId/amend-ecwid-preview',input:booking,path:p=>`/api/bookings/${p.bookingId}/amend-ecwid-preview`}),
];
