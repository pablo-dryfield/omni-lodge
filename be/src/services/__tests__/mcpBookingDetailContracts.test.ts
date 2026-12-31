import {bookingDetailCapabilities} from '../mcp/bookingDetailCapabilities';
import {catalogReadCapabilities} from '../mcp/catalogReadCapabilities';
import {MANAGER_ROLES} from '../../routes/schedulingRoles';
jest.mock('../mcp/gateway',()=>({callMcpApi:jest.fn()}));
const find=(name:string)=>bookingDetailCapabilities.find(c=>c.name===name)!;

test('booking detail reads compile only fixed native paths and retain scope/action declarations',()=>{
  expect(bookingDetailCapabilities).toHaveLength(8);
  for(const c of bookingDetailCapabilities){expect(c.risk).toBe('read');expect(c.pageAnyOf).toEqual(['bookings','bookings-manifest']);expect(c.moduleAction).toEqual(['booking-management','view']);expect(c.preview).toBeUndefined();}
  const paths={
    'bookings.merge_history':'merge/history','bookings.amend_products':'amend-products','booking_payments.details':'payments',
    'bookings.partial_refund_preview':'partial-refund-preview','bookings.ecwid_refund_preview':'refund-preview','bookings.ecwid_amend_preview':'amend-ecwid-preview',
  };
  for(const [name,path]of Object.entries(paths)){
    expect(find(name).request!({bookingId:123})).toMatchObject({method:'GET',path:'/api/bookings/123/'+path,write:false});
    for(const input of [{bookingId:0},{bookingId:'123'},{bookingId:123,path:'/api/secret'},{bookingId:123,approved:true}])expect(find(name).input.safeParse(input).success).toBe(false);
  }
  expect(find('bookings.amend_products').moduleActions).toContainEqual(['booking-management','update']);
  expect(find('bookings.pending_external_refunds').roles).toEqual(MANAGER_ROLES);
});

test('queue pagination and payment event cursors are bounded and encoded without becoming URLs',()=>{
  const queue=find('bookings.pending_external_refunds');expect(queue.request!({limit:10,offset:20})).toMatchObject({path:'/api/bookings/pending-external-refunds?limit=10&offset=20',write:false});
  for(const input of [{limit:51},{offset:-1},{limit:0},{bookingId:123}])expect(queue.input.safeParse(input).success).toBe(false);
  const history=catalogReadCapabilities.find(c=>c.name==='booking_payments.history')!;
  expect(history.request!({bookingId:123,cursor:'opaque+/='})).toMatchObject({path:'/api/bookings/123/payments/events?cursor=opaque%2B%2F%3D',write:false});
  expect(history.request!({bookingId:123})).toMatchObject({path:'/api/bookings/123/payments/events'});
  for(const cursor of ['', 'a'.repeat(301), 5])expect(history.input.safeParse({bookingId:123,cursor}).success).toBe(false);
});
