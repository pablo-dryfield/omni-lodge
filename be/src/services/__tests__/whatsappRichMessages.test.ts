import {normalizeWhatsAppMessage,normalizeWhatsAppLocation,whatsappPublicUrl} from '../messageCenter/whatsappMessagePolicy.js';
import {parseWhatsAppGroups,bookingWhatsAppGroup} from '../messageCenter/whatsappGroupPolicy.js';
import {bookingQrValue,parseBookingQrRules,DEFAULT_BOOKING_QR_RULES} from '../messageCenter/bookingQrPolicy.js';
import {defaultBookingPickup} from '../bookings/bookingPickupPolicy.js';

const asset='1202a2a3-4f4b-4bfc-98be-4336608a87a1';
it.each(['image','video','audio','document','sticker'])('accepts persistent %s assets, without accepting ambiguous media sources',type=>{
 expect(normalizeWhatsAppMessage({type,content:{assetId:asset}})).toMatchObject({type,content:{assetId:asset}});
 expect(()=>normalizeWhatsAppMessage({type,content:{assetId:asset,link:'https://example.com/media'}})).toThrow();
});
it('keeps recipient and reply control out of provider content',()=>{
 expect(()=>normalizeWhatsAppMessage({type:'text',content:{body:'Hello'},to:'+48123456789'})).toThrow();
 expect(()=>normalizeWhatsAppMessage({type:'audio',content:{id:'42',caption:'Unsupported'}})).toThrow();
 expect(()=>normalizeWhatsAppMessage({type:'video',content:{bookingQr:true}})).toThrow();
 expect(normalizeWhatsAppMessage({type:'image',content:{bookingQr:true,caption:'Ticket'}})).toMatchObject({content:{bookingQr:true}});
});
it.each(['http://example.com/a','https://localhost/a','https://127.0.0.1/a','https://2130706433/a','https://10.1.1.1/a','https://user:password@example.com/a','https://[::1]/a'])('rejects unsafe media URL %s',url=>expect(()=>whatsappPublicUrl(url)).toThrow());
it.each([true,null,'',Infinity,91])('rejects invalid latitude %s',latitude=>expect(()=>normalizeWhatsAppLocation({latitude,longitude:19})).toThrow());
it('validates contact arrays and interactive uniqueness before queueing',()=>{
 expect(()=>normalizeWhatsAppMessage({type:'contacts',content:[{name:{formatted_name:'Alex',first_name:'Alex'},phones:{phone:'123'}}]})).toThrow();
 expect(normalizeWhatsAppMessage({type:'contacts',content:[{name:{formatted_name:'Alex',first_name:'Alex'},phones:[{phone:'+48123456789'}]}]}).type).toBe('contacts');
 expect(()=>normalizeWhatsAppMessage({type:'interactive',content:{type:'button',body:{text:'Choose'},action:{buttons:[{reply:{id:'a',title:'One'}},{reply:{id:'a',title:'Two'}}]}}})).toThrow();
 expect(()=>normalizeWhatsAppMessage({type:'interactive',content:{type:'product_list',action:{catalog_id:'123',sections:[{product_items:[]}]}}})).toThrow();
});
it.each([
 {type:'location',content:{latitude:50.06,longitude:19.93,name:'Meeting point'}},
 {type:'reaction',content:{message_id:'wamid.test',emoji:''}},
 {type:'interactive',content:{type:'cta_url',body:{text:'Directions'},action:{name:'cta_url',parameters:{display_text:'Map',url:'https://maps.google.com/?q=50,19'}}}},
 {type:'interactive',content:{type:'catalog_message',action:{name:'catalog_message',parameters:{}}}},
 {type:'interactive',content:{type:'flow',action:{name:'flow',parameters:{flow_id:'123',flow_cta:'Continue'}}}},
 {type:'interactive',content:{type:'location_request_message',action:{name:'send_location'}}},
 {type:'interactive',content:{type:'voice_call',action:{name:'voice_call'}}},
 {type:'interactive',content:{type:'address_message',action:{name:'address_message',parameters:{country:'IN'}}}},
])('accepts configured $type payload',draft=>expect(normalizeWhatsAppMessage(draft)).toMatchObject({type:draft.type}));
const config=()=>parseWhatsAppGroups({groups:[{id:'monday',name:'Monday crawl',url:'https://chat.whatsapp.com/abcdefghijklmnop'},{id:'sunday',name:'Sunday crawl',url:'https://chat.whatsapp.com/qrstuvwxyz123456'}],weekdays:{},products:{28:{monday:'monday',sunday:'sunday'}}});
it('selects the booked experience day and product, never the sending day',()=>{
 expect(bookingWhatsAppGroup(config(),{productId:28,experienceDate:'2026-12-14',experienceStartAt:'2026-12-13T23:30:00Z'})).toMatchObject({id:'monday',weekday:'monday',code:'abcdefghijklmnop'});
 expect(bookingWhatsAppGroup(config(),{productId:28,experienceStartAt:'2026-12-13T23:30:00Z'})).toMatchObject({id:'monday'});
 expect(bookingWhatsAppGroup(config(),{productId:29,experienceDate:'2026-12-14'})).toBeNull();
 expect(bookingWhatsAppGroup(config(),{productId:28,experienceDate:'2026-12-15'})).toBeNull();
});
it('rejects unknown groups, non-invite links and duplicate identifiers',()=>{
 expect(()=>parseWhatsAppGroups({groups:[],weekdays:{monday:'missing'}})).toThrow();
 expect(()=>parseWhatsAppGroups({groups:[{id:'a',name:'a',url:'https://example.com/invite'}]})).toThrow();
});
it('uses configurable platform references with an explicit internal-ID fallback',()=>{
 expect(bookingQrValue({id:42,platform:'viator',platformBookingId:'BR-1234567890'},DEFAULT_BOOKING_QR_RULES)).toMatchObject({value:'BR-1234567890',field:'platform_booking_id'});
 expect(bookingQrValue({id:42,platform:'omnilodge',platformBookingId:'OTHER'},DEFAULT_BOOKING_QR_RULES)).toMatchObject({value:'42',field:'id'});
 expect(bookingQrValue({id:42,platform:'airbnb'},DEFAULT_BOOKING_QR_RULES)).toMatchObject({value:'42',field:'id'});
 expect(()=>bookingQrValue({id:42,platform:'airbnb'},parseBookingQrRules({...DEFAULT_BOOKING_QR_RULES,fallbackToId:false}))).toThrow();
 expect(()=>bookingQrValue({id:42,platform:'viator',platformBookingId:'https://evil.example/42'},DEFAULT_BOOKING_QR_RULES)).toThrow();
});
it('only derives pickup from an actual configured meeting point',()=>{
 expect(defaultBookingPickup({content:{meetingPoint:{name:'Monument',address:'Main square'}}})).toBe('Monument — Main square');
 expect(defaultBookingPickup({})).toBeNull();
 expect(defaultBookingPickup({content:{meetingPoint:{instructions:'Ask the guide'}}})).toBeNull();
});

it('retains a full booking-variable media URL for server-side resolution',()=>{expect(normalizeWhatsAppMessage({type:'image',content:{link:'{{meeting_point_photo_url}}'}})).toMatchObject({content:{link:'{{meeting_point_photo_url}}'}});});
