/** Isolated loopback PostgreSQL and fake Stripe transports. Never charges or reads customers. */
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { before, after, test } from 'node:test';
import { randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import dotenv from 'dotenv';
import pg from 'pg';
import { up, down } from '../src/migrations/202612110003-booking-balance-payments.ts';

const local = { ...(fs.existsSync(process.env.BALANCE_TEST_ENV_FILE || '.env.dev') ? dotenv.parse(fs.readFileSync(process.env.BALANCE_TEST_ENV_FILE || '.env.dev')) : {}), ...process.env };
const supplied = process.env.WORKSPACE_TEST_ADMIN_URL ? new URL(process.env.WORKSPACE_TEST_ADMIN_URL) : null;
const connection = supplied ? {host:supplied.hostname,port:Number(supplied.port||5432),user:decodeURIComponent(supplied.username),password:decodeURIComponent(supplied.password)}
  : {host:local.DB_HOST==='localhost'?'127.0.0.1':local.DB_HOST,port:Number(local.DB_PORT||5432),user:local.DB_USER,password:local.DB_PASSWORD};
const name='omni_balance_test_'+randomBytes(8).toString('hex');
let admin,db,service,merge,Booking,Counter,Order,Item,metrics,channel,fixture,created=false;
const sessions=new Map(), intents=new Map(), requests=new Map();
let failCreate=false, creates=0;
before(async()=>{
  assert.ok(['127.0.0.1','localhost','::1'].includes(connection.host),'Loopback test PostgreSQL only');
  admin=new pg.Client({...connection,database:'postgres',ssl:false});await admin.connect();
  await admin.query(`CREATE DATABASE "${name}"`);created=true;
  Object.assign(process.env,{DB_HOST:connection.host,DB_PORT:String(connection.port),DB_USER:connection.user,DB_PASSWORD:connection.password,DB_NAME:name,
    NODE_ENV:'development',OMNILODGE_WORKSPACE_WORKER:'true',DISABLE_OUTBOUND_EMAIL:'true',DISABLE_OUTBOUND_MESSAGES:'true',DISABLE_BACKGROUND_JOBS:'true',
    CONFIG_ENCRYPTION_KEY:'synthetic-balance-encryption',STRIPE_TEST_SECRET_KEY:'sk_test_synthetic_never_network'});
  db=(await import('../src/config/database.ts')).default;await db.authenticate();
  (await import('../src/models/defineAssociations.ts')).defineAssociations();
  // Real model column names/types, without unrelated FK dependencies. The new migration's financial FKs remain real.
  const wanted=['User','UserType','AuditLog','ConfigKey','ConfigValue','ConfigHistory','ConfigSeedRun','Booking','BookingEvent','Counter','StorefrontOrder','StorefrontOrderItem',
    'PaymentMethod','Product','ProductType','Channel','Addon','ChannelProductPrice','ProductAddon','CounterChannelMetric','CounterProduct','CounterUser',
    'UserShiftRole','ShiftRole','StaffFreeEntry'];
  const selected=new Map();
  for(const key of wanted){const model=(await import(`../src/models/${key}.ts`)).default;selected.set(key,model);
    const attrs=Object.fromEntries(Object.entries(model.getAttributes()).filter(([,a])=>a.type.key!=='VIRTUAL').map(([k,a])=>[a.field||k,{...a,references:undefined,onDelete:undefined,onUpdate:undefined}]));
    await db.getQueryInterface().createTable(model.getTableName(),attrs);
  }
  fixture=async(model,overrides={})=>{
    const data={};
    for(const[k,a]of Object.entries(model.getAttributes())){
      if(a.autoIncrement||a.allowNull!==false||a.defaultValue!==undefined||a.type.key==='VIRTUAL')continue;
      const t=a.type.key;data[k]=t==='ENUM'?a.values[0]:/INT|DECIMAL|FLOAT|DOUBLE/.test(t)?0:t==='BOOLEAN'?false:t==='DATE'||t==='DATEONLY'?new Date():t==='JSONB'||t==='JSON'?{}:'synthetic';
    }
    return model.create({...data,...overrides},{validate:false});
  };
  await fixture(selected.get('UserType'),{id:1,name:'Administrator',slug:'admin'});
  await fixture(selected.get('User'),{id:1,email:'operator@example.test',username:'synthetic-operator',userTypeId:1,status:true,approved:true});
  await fixture(selected.get('ProductType'),{id:1,name:'Main Product'});
  await fixture(selected.get('Product'),{id:28,name:'Synthetic pub crawl',productTypeId:1,price:120,status:true,storefrontConfig:{timeZone:'Europe/Warsaw'}});
  await fixture(selected.get('PaymentMethod'),{id:1,name:'Online'});
  channel=await fixture(selected.get('Channel'),{id:1,name:'XperiencePoland',paymentMethodId:1});
  await fixture(selected.get('Channel'),{id:2,name:'OmniLodge',paymentMethodId:1});
  const config=await import('../src/services/configService.ts');await config.initializeConfigRegistry();
  await up({context:db.getQueryInterface()});
  ({default:Booking}=await import('../src/models/Booking.ts'));({default:Counter}=await import('../src/models/Counter.ts'));
  ({default:Order}=await import('../src/models/StorefrontOrder.ts'));({default:Item}=await import('../src/models/StorefrontOrderItem.ts'));
  ({default:metrics}=await import('../src/models/CounterChannelMetric.ts'));
  service=await import('../src/services/bookings/bookingBalanceService.ts');merge=await import('../src/services/bookings/bookingMergeService.ts');
  const stripe=(await import('../src/finance/services/stripeClient.ts')).getStorefrontStripeClient();
  stripe.checkout.sessions.create=async(params,options)=>{
    const prior=requests.get(options.idempotencyKey);
    if(prior)assert.deepEqual(params,prior.params,'Stripe retry parameters must remain identical');
    else {creates++;const id='cs_test_'+creates,total=params.line_items.reduce((n,x)=>n+x.price_data.unit_amount*x.quantity,0);
      const session={id,url:`https://checkout.stripe.com/c/pay/${id}`,metadata:params.metadata,client_reference_id:params.client_reference_id,
        livemode:false,mode:'payment',amount_total:total,currency:'pln',status:'open',payment_status:'unpaid',payment_intent:null};
      requests.set(options.idempotencyKey,{params:structuredClone(params),id});sessions.set(id,session);
    }
    if(failCreate){failCreate=false;throw new Error('Synthetic connection lost after acceptance');}
    return sessions.get(requests.get(options.idempotencyKey).id);
  };
  stripe.checkout.sessions.retrieve=async id=>{assert.ok(sessions.has(id));return structuredClone(sessions.get(id));};
  stripe.checkout.sessions.expire=async id=>{const s=sessions.get(id);if(s.payment_status==='paid')throw new Error('Already paid');s.status='expired';return structuredClone(s);};
  stripe.paymentIntents.retrieve=async id=>{assert.ok(intents.has(id));return structuredClone(intents.get(id));};
  stripe.paymentIntents.cancel=async id=>{const i=intents.get(id);i.status='canceled';return structuredClone(i);};
});
after(async()=>{if(db)await db.close();if(created){assert.match(name,/^omni_balance_test_[a-f0-9]{16}$/);await admin.query(`DROP DATABASE "${name}"`);}if(admin)await admin.end();});
let serial=100;
async function booking(patch={}){return fixture(Booking,{id:++serial,platform:'xperiencepoland',platformBookingId:`XP-${serial}`,platformOrderId:null,
  status:'confirmed',paymentStatus:'unpaid',paymentMethod:'Cash on arrival',currency:'PLN',baseAmount:'90.00',priceNet:'90.00',priceGross:'120.00',partySizeTotal:3,
  productId:28,experienceDate:'2027-01-15',experienceStartAt:new Date('2027-01-15T20:00:00Z'),attendedTotal:0,
  guestEmail:'guest@example.test',guestFirstName:'Synthetic',guestLastName:'Customer',...patch});}
async function counter(patch={}){return fixture(Counter,{id:++serial,productId:28,date:'2027-01-15',notes:'',...patch});}
function pay(sessionId){const s=sessions.get(sessionId),n=creates+100;
  const charge={id:`ch_Test${n}`,payment_intent:`pi_Test${n}`,paid:true,captured:true,amount:s.amount_total,amount_captured:s.amount_total,amount_refunded:0,currency:'pln',livemode:false,
    created:Math.floor(Date.now()/1000),payment_method_details:{card:{brand:'visa',last4:'4242'}},balance_transaction:{fee:100,currency:'pln'}};
  const intent={id:charge.payment_intent,livemode:false,status:'succeeded',amount:s.amount_total,amount_received:s.amount_total,currency:'pln',metadata:s.metadata,latest_charge:charge};
  intents.set(intent.id,intent);s.payment_status='paid';s.status='complete';s.payment_intent=intent;return intent;
}
test('only arriving guests are quoted; uncertain creation retries reuse the original Stripe request; verified payment gates attendance',async()=>{
  const b=await booking(), c=await counter(), input={counterId:Number(c.id),targetGuests:1,requestId:randomUUID()};
  const q=await service.bookingBalanceQuote(Number(b.id),input);assert.equal(q.card.total,30);
  failCreate=true;await assert.rejects(service.createBookingCardPayment(Number(b.id),{...input,quoteHash:q.quoteHash},1),/could not be confirmed/);
  const retried=await service.createBookingCardPayment(Number(b.id),{...input,quoteHash:q.quoteHash},1);
  assert.equal(creates,1);assert.equal(retried.active.total,30);
  await assert.rejects(service.assertBookingBalanceAttendance(b,1),/Verify the outstanding/);
  const row=(await service.balanceRows(Number(b.id)))[0];pay(row.checkout_session_id);
  const settled=await service.refreshBookingBalance(Number(b.id),input);assert.equal(settled.canCheckIn,true);assert.equal(settled.paymentStatus,'partial');
  assert.equal(settled.history[0].receipt.last4,'4242');assert.equal(await service.assertBookingBalanceAttendance(await Booking.findByPk(b.id),1),'partial');
  await assert.rejects(service.assertBookingBalanceAttendance(await Booking.findByPk(b.id),2),/Verify the outstanding/);
  const next=await service.bookingBalanceQuote(Number(b.id),{...input,targetGuests:3});assert.equal(next.cash.amount,60);
  const cash=await service.collectBookingCash(Number(b.id),{...input,targetGuests:3,requestId:randomUUID(),quoteHash:next.quoteHash},1);
  assert.equal(cash.paymentStatus,'paid');assert.equal(cash.cashCollected.amount,60);assert.equal(cash.cashCollected.guests,2);
  await assert.rejects(down({context:db.getQueryInterface()}),/must be retained/);
});
test('provider amount mismatch blocks check-in; a card must be cancelled before cash; reused request cannot change its guest target',async()=>{
  const b=await booking(), c=await counter(), input={counterId:Number(c.id),targetGuests:1,requestId:randomUUID()};
  let q=await service.bookingBalanceQuote(Number(b.id),input);await service.createBookingCardPayment(Number(b.id),{...input,quoteHash:q.quoteHash},1);
  const differentTarget=await service.bookingBalanceQuote(Number(b.id),{...input,targetGuests:2});assert.match(differentTarget.blockedReason,/changing the check-in quantity/);assert.equal(differentTarget.active.checkoutUrl,null);
  await assert.rejects(service.createBookingCardPayment(Number(b.id),{...input,targetGuests:2,quoteHash:q.quoteHash},1),/different details/);
  await assert.rejects(service.collectBookingCash(Number(b.id),{...input,requestId:randomUUID(),quoteHash:q.quoteHash},1),/pending card/);
  const row=(await service.balanceRows(Number(b.id)))[0],session=sessions.get(row.checkout_session_id);session.amount_total++;
  await assert.rejects(service.refreshBookingBalance(Number(b.id),input),/does not match/);session.amount_total--;
  await service.cancelBookingBalanceCard(Number(b.id),input);q=await service.bookingBalanceQuote(Number(b.id),input);
  assert.equal(q.active,null);const cash=await service.collectBookingCash(Number(b.id),{...input,requestId:randomUUID(),quoteHash:q.quoteHash},1);assert.equal(cash.canCheckIn,true);
});
test('changed booking suppresses a stale QR and a refunded receipt blocks additional check-ins',async()=>{
  const b=await booking(),c=await counter(),input={counterId:Number(c.id),targetGuests:1,requestId:randomUUID()};
  const q=await service.bookingBalanceQuote(Number(b.id),input);await service.createBookingCardPayment(Number(b.id),{...input,quoteHash:q.quoteHash},1);
  await b.update({baseAmount:'120.00'});let state=await service.bookingBalanceQuote(Number(b.id),input);assert.ok(state.blockedReason);assert.equal(state.active.checkoutUrl,null);
  await b.update({baseAmount:'90.00'});const row=(await service.balanceRows(Number(b.id)))[0];const pi=pay(row.checkout_session_id);
  await service.refreshBookingBalance(Number(b.id),input);pi.latest_charge.amount_refunded=100;sessions.get(row.checkout_session_id).payment_intent=pi;
  state=await service.refreshBookingBalance(Number(b.id),input);assert.equal(state.canCheckIn,false);assert.ok(state.blockedReason);
});
test('verified replacement merge preserves the primary channel, one guest group, receipts and exact counter totals',async()=>{
  // Separate date isolates this merge from the preceding fixtures.
  const primary=await booking({priceGross:'90.00',commissionAmount:'30.00',partySizeTotal:1,experienceDate:'2027-02-15',experienceStartAt:new Date('2027-02-15T20:00:00Z')});
  await fixture((await import('../src/models/BookingEvent.ts')).default,{bookingId:primary.id,platform:'xperiencepoland',eventType:'created',eventPayload:{xperienceEmailKind:'resale_booking',depositAmount:30,cashToCollectAmount:90,fullValueAmount:120}});
  const c=await counter({date:'2027-02-15'});const order=await fixture(Order,{publicId:randomUUID(),total:90,currency:'PLN',stripePaymentIntentId:'pi_Replacement',metadata:{stripeMode:'test'}});
  await fixture(Item,{orderId:order.id,productId:28,quantity:1,addonTotal:0,addons:[],total:90});
  const source=await booking({platform:'omnilodge',platformOrderId:order.publicId,partySizeTotal:1,priceNet:'90.00',baseAmount:'90.00',attendedTotal:1,
    experienceDate:primary.experienceDate,experienceStartAt:primary.experienceStartAt});
  intents.set('pi_Replacement',{id:'pi_Replacement',status:'succeeded',livemode:false,amount:9000,amount_received:9000,currency:'pln',latest_charge:{id:'ch_Replacement',payment_intent:'pi_Replacement',paid:true,captured:true,livemode:false,amount:9000,amount_captured:9000,amount_refunded:0,currency:'pln',created:Math.floor(Date.now()/1000)}});
  await c.update({notes:'-- CASH-SNAPSHOT START --'+JSON.stringify({channels:{xp:{tickets:[{key:`booking-cash:xperiencepoland:${primary.id}`,currencies:[{currency:'PLN',people:1,cash:90}]}]}}})+'-- CASH-SNAPSHOT END --'});
  await assert.rejects(merge.previewBookingMerge(Number(primary.id),Number(source.id)),/already records cash/);
  await c.update({notes:''});
  await primary.update({paymentStatus:'paid'});
  await assert.rejects(merge.previewBookingMerge(Number(primary.id),Number(source.id)),/already records a settled payment/);
  await primary.update({paymentStatus:'unpaid'});
  const preview=await merge.previewBookingMerge(Number(primary.id),Number(source.id));assert.equal(preview.receipt.amount,90);assert.equal(preview.resultingGuests,1);assert.equal(preview.bookingTotal,120);assert.equal(preview.recordedCustomerPayments,120);
  await merge.mergeBookings(Number(primary.id),Number(source.id),preview.fingerprint,'Replacement balance payment',false,1);
  const saved=await Booking.findByPk(primary.id);assert.equal(saved.platform,'xperiencepoland');assert.equal(saved.paymentStatus,'paid');assert.equal(saved.attendedTotal,1);
  const {excludeMergedBookings}=await import('../src/services/bookings/canonicalBookingScope.ts');
  assert.equal(await Booking.count({where:excludeMergedBookings({experienceDate:primary.experienceDate})}),1);
  const counts=await metrics.findAll({where:{counterId:c.id,kind:'people'}});assert.equal(counts.filter(m=>m.tallyType==='attended').reduce((n,m)=>n+m.qty,0),1);
  const history=await service.bookingBalanceHistory(Number(primary.id));assert.equal(history.collections[0].amount,90);assert.equal(history.paymentSummary.externalDeposit,30);assert.equal(history.paymentSummary.receivedHere,90);assert.equal(history.paymentSummary.recordedCustomerPayments,120);assert.equal(Number(saved.priceGross),90);
  await assert.rejects(merge.previewBookingMerge(Number(primary.id),Number(source.id)),/already part of a merge/);
  await assert.rejects(service.assertBookingBalanceAttendance(source,1),/merged booking/);
  const row=(await service.balanceRows(Number(primary.id)))[0];intents.get('pi_Replacement').latest_charge.amount_refunded=9000;
  await merge.verifyLinkedBookingPayment(row);assert.equal((await service.bookingBalanceHistory(Number(primary.id))).collections[0].status,'refunded');
});
test('a live fee change affects new quotes but never changes a pending Stripe link',async()=>{
  const config=await import('../src/services/configService.ts');
  await config.updateConfigValue({key:'BOOKING_BALANCE_CARD_FEE_PERCENT',value:5,actorId:1,reason:'Synthetic fee test'});
  await config.updateConfigValue({key:'BOOKING_BALANCE_CARD_FEE_FIXED_PLN',value:2,actorId:1,reason:'Synthetic fee test'});
  const b=await booking(),c=await counter(),input={counterId:Number(c.id),targetGuests:1,requestId:randomUUID()};
  const q=await service.bookingBalanceQuote(Number(b.id),input);assert.equal(q.card.total,33.5);assert.equal(q.cash.total,30);
  await service.createBookingCardPayment(Number(b.id),{...input,quoteHash:q.quoteHash},1);
  await config.updateConfigValue({key:'BOOKING_BALANCE_CARD_FEE_PERCENT',value:0,actorId:1,reason:'Restore synthetic test default'});
  await config.updateConfigValue({key:'BOOKING_BALANCE_CARD_FEE_FIXED_PLN',value:0,actorId:1,reason:'Restore synthetic test default'});
  const next=await service.bookingBalanceQuote(Number(b.id),input);assert.equal(next.card.total,30);assert.equal(next.active.total,33.5);
  const row=(await service.balanceRows(Number(b.id)))[0];pay(row.checkout_session_id);
  const paid=await service.refreshBookingBalance(Number(b.id),input);assert.equal(paid.history[0].fee,3.5);assert.equal(paid.canCheckIn,true);
});
test('a processing intent blocks switching to cash until Stripe confirms cancellation',async()=>{
  const b=await booking(),c=await counter(),input={counterId:Number(c.id),targetGuests:1,requestId:randomUUID()};
  const q=await service.bookingBalanceQuote(Number(b.id),input);await service.createBookingCardPayment(Number(b.id),{...input,quoteHash:q.quoteHash},1);
  const row=(await service.balanceRows(Number(b.id)))[0],session=sessions.get(row.checkout_session_id);
  session.payment_intent='pi_Processing';intents.set('pi_Processing',{id:'pi_Processing',status:'processing'});
  await assert.rejects(service.cancelBookingBalanceCard(Number(b.id),input,1),/not confirmed cancellation/);
  await assert.rejects(service.collectBookingCash(Number(b.id),{...input,requestId:randomUUID(),quoteHash:q.quoteHash},1),/pending card/);
  intents.get('pi_Processing').status='requires_payment_method';
  assert.equal((await service.cancelBookingBalanceCard(Number(b.id),input,1)).active,null);
  const [audit]=await db.query("SELECT count(*)::integer n FROM audit_logs WHERE action='booking.balance.card.cancelled' AND entity_id=:id",{replacements:{id:String(b.id)}});
  assert.equal(audit[0].n,1);
});
test('the bounded background query runs on PostgreSQL and disabled jobs do not verify receipts',async()=>{
  assert.deepEqual(await service.reconcileBookingBalancePayments(),{checked:0,errors:0});
  await db.query("UPDATE booking_balance_collections SET last_verified_at=now()-interval '2 days' WHERE kind='card' AND status='paid'");
  process.env.DISABLE_BACKGROUND_JOBS='false';
  try {
    const result=await service.reconcileBookingBalancePayments();
    assert.equal(result.errors,0);assert.equal(result.checked,2);
  }finally{process.env.DISABLE_BACKGROUND_JOBS='true';}
});
