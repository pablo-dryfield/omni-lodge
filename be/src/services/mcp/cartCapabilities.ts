import {z} from 'zod';
import HttpError from '../../errors/HttpError.js';
import {callMcpApi} from './gateway.js';
import {read,noInput,positiveId as id,calendarDate as day,localTime as time,type Capability} from './contracts.js';

const amount=z.number().finite().min(0).max(1000000),text=z.string().max(255);
const addon=z.strictObject({addonId:id,quantity:z.number().int().min(0).max(999).optional(),value:text.nullable().optional(),variants:z.array(z.strictObject({value:text,quantity:z.number().int().min(0).max(999)})).max(100).optional()});
export const cartInput=z.strictObject({items:z.array(z.strictObject({productId:id,quantity:z.number().int().min(1).max(999),experienceDate:day.nullable().optional(),experienceTime:time.nullable().optional(),addons:z.array(addon).max(100).optional(),options:z.record(z.string().max(100),z.json()).optional()})).min(1).max(50),discountCode:z.string().max(200).nullable().optional(),discountCodes:z.array(z.string().max(200)).max(20).optional()});
const upgrade=z.strictObject({bookingId:id,principal:z.enum(['existing','new']),priorPaymentAmount:amount,priorCommissionAmount:amount,reason:z.string().trim().min(3).max(2000)});
const preparedInput=z.strictObject({cart:cartInput,amountBeforeDiscountOverride:amount.optional(),bookingUpgrade:upgrade.optional(),name:z.string().trim().min(1).max(160),
  customer:z.strictObject({fullName:text.optional(),email:z.email().optional(),phoneCountry:z.string().regex(/^[A-Z]{2}$/).optional(),phone:z.string().max(32).optional()}).optional(),
  expiresInDays:z.number().int().min(1).max(90).default(7)});
const quoteInput=preparedInput.pick({cart:true,amountBeforeDiscountOverride:true,bookingUpgrade:true});
async function quote(accessToken:string,input:unknown){
  const parsed=quoteInput.parse(input),outcome=await callMcpApi(accessToken,{capability:'payment_links.quote',method:'POST',path:'/api/storefront-saved-carts/preview',body:parsed,write:false});
  if(outcome.status>=400)throw new HttpError(outcome.status,'This prepared booking could not be quoted. Check product, departure, availability, discounts and any verified prior payment.');
  return outcome.data as {quote:Record<string,unknown>;cart:unknown;quoteFingerprint:string};
}
export const cartCapabilities:Capability[]=[
  read({name:'payment_links.list',module:'Prepared Payment Links',description:'Read existing prepared carts and payment links using derived expiry status, without running expiry updates, creating links, sending messages or collecting payment.',permission:'booking-management.view and existing product scope',moduleAction:['booking-management','view'],backend:'GET /api/storefront-saved-carts',input:noInput,path:()=>'/api/storefront-saved-carts?refreshExpiry=false'}),
  {name:'payment_links.quote',version:1,module:'Prepared Payment Links',description:'Quote an exact prepared cart, including manual amount before discounts and optional verified booking-upgrade credit. Does not create a link, booking or payment.',permission:'booking-management.create and existing product/upgrade scopes',moduleAction:['booking-management','create'],risk:'read',input:quoteInput,output:z.json(),backend:'POST /api/storefront-saved-carts/preview',request:raw=>({capability:'payment_links.quote',method:'POST',path:'/api/storefront-saved-carts/preview',body:quoteInput.parse(raw),write:false})},
  {name:'payment_links.create',version:1,module:'Prepared Payment Links',description:'Create an exact reviewed prepared payment link using the existing storefront logic. No charge, customer message or paid booking is created by preparing the link. Upgrade credit must be a verified prior gross customer payment, separate from commission.',permission:'booking-management.create and existing product/upgrade scopes',moduleAction:['booking-management','create'],risk:'high-impact',input:preparedInput,output:z.json(),backend:'POST /api/storefront-saved-carts',
    preview:async(accessToken,raw)=>{
      const p=preparedInput.parse(raw),q=await quote(accessToken,{cart:p.cart,amountBeforeDiscountOverride:p.amountBeforeDiscountOverride,bookingUpgrade:p.bookingUpgrade});
      if(!/^[a-f0-9]{64}$/.test(q.quoteFingerprint))throw new HttpError(503,'The quote revision is unavailable.');
      return {summary:`Create payment link: ${p.name}`,before:q,change:{customer:p.customer??null,quote:q.quote,expiresInDays:p.expiresInDays,bookingUpgrade:p.bookingUpgrade??null},
        effects:['The customer still needs to open the link and complete checkout.','No email or WhatsApp message is sent.','The price and cart contents are checked again before saving.',...(p.bookingUpgrade?['The existing principal/merge workflow runs only after the replacement is paid; existing reporting and payment-source safeguards remain in place.']:[])],
        guard:q,request:{capability:'payment_links.create',method:'POST',path:'/api/storefront-saved-carts',body:{...p,expectedQuoteFingerprint:q.quoteFingerprint},write:true}};
    }},
  read({name:'bank_transfer.catalog',module:'Bank Transfer Bookings',description:'Read bookable experiences and permitted bank-transfer finance accounts. Bank details are business payment instructions, never card credentials.',permission:'bank-transfer-booking-management.view and existing product scope',moduleAction:['bank-transfer-booking-management','view'],backend:'GET /api/storefront-bank-transfer-orders/catalog',input:noInput,path:()=>'/api/storefront-bank-transfer-orders/catalog'}),
  read({name:'bank_transfer.orders',module:'Bank Transfer Bookings',description:'Read awaiting and recorded bank-transfer orders; does not mark a payment received.',permission:'bank-transfer-booking-management.view and existing product scope',moduleAction:['bank-transfer-booking-management','view'],backend:'GET /api/storefront-bank-transfer-orders',input:z.strictObject({includeCancelled:z.boolean().default(false)}),path:p=>'/api/storefront-bank-transfer-orders?includeCancelled='+p.includeCancelled}),
];
