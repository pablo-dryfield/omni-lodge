import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import pg from 'pg';
import {up,down} from '../src/migrations/202612300001-event-routing.ts';
import {localPgOptions} from './local-pg.mjs';

test('real PostgreSQL serializes the shared capacity, retries and audit rollback across departures',async()=>{
  const options=localPgOptions();
  const admin=new pg.Client(options);await admin.connect();
  const database='codex_event_routes_'+randomBytes(6).toString('hex');
  let sequelize;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);
    process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';
    const setup=new pg.Client({...options,database});await setup.connect();
    try{await setup.query(`CREATE TABLE users(id integer PRIMARY KEY);INSERT INTO users VALUES(1);
      CREATE TABLE bookings(id bigint PRIMARY KEY,product_id integer,experience_date date,experience_start_at timestamptz,
        party_size_total integer,party_size_adults integer,party_size_children integer,attended_total integer,status text,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now(),
        pickup_location text DEFAULT 'Synthetic meeting point',pickup_location_source text,updated_by integer);
      CREATE TABLE counters(id integer PRIMARY KEY,date date,departure_time varchar(5),departure_time_zone varchar(64),"userId" integer,product_id integer,status text,notes text,"createdAt" timestamptz DEFAULT now(),"updatedAt" timestamptz DEFAULT now(),"createdBy" integer,"updatedBy" integer);
      INSERT INTO counters(id,date,departure_time,departure_time_zone,"userId",product_id,status,"createdBy") VALUES(1,'2026-12-31','17:00','Europe/Warsaw',1,32,'reservations',1);
      CREATE TABLE config_values(key varchar(128) PRIMARY KEY,value text,encrypted_value text,encryption_iv text,encryption_tag text,updated_by integer,created_at timestamptz DEFAULT now(),updated_at timestamptz DEFAULT now());
      CREATE TABLE booking_merges(source_booking_id bigint PRIMARY KEY);
      CREATE TABLE products(id integer PRIMARY KEY,storefront_config jsonb);INSERT INTO products VALUES(32,'{}');
      INSERT INTO bookings(id,product_id,experience_date,experience_start_at,party_size_total,status) VALUES
        (1,32,'2026-12-31','2026-12-31T16:00:00Z',146,'confirmed'),
        (2,32,'2026-12-31','2026-12-31T18:30:00Z',4,'confirmed'),
        (3,32,'2026-12-31','2026-12-31T18:30:00Z',4,'confirmed'),
        (4,32,'2026-12-31','2026-12-31T20:00:00Z',2,'confirmed'),
        (5,32,'2026-12-31','2026-12-31T16:00:00Z',2,'confirmed'),
        (6,32,'2026-12-31','2026-12-31T16:00:00Z',0,'confirmed'),
        (7,32,'2026-12-31','2026-12-31T16:00:00Z',2,'rebooked');
      UPDATE bookings SET party_size_adults=2 WHERE id=6;
      INSERT INTO booking_merges VALUES(5);`);}finally{await setup.end();}
    sequelize=(await import('../src/config/database.ts')).default;
    sequelize.options.logging=false;
    await up({context:sequelize.getQueryInterface()});
    const {reserveEventRoute,releaseCounterEventRoute,saveBookingAttendanceWithRoute,getEventOverview}=await import('../src/services/eventRoutingService.ts');
    const colours={'17:00':{name:'Synthetic red',hex:'#FF0000'},'19:30':{name:'Synthetic green',hex:'#00FF00'}};
    const rule={id:'synthetic-nye',enabled:true,date:'2026-12-31',productIds:[32],timeZone:'Europe/Warsaw',departures:['17:00','19:30'],routes:[
      {key:'coco',name:'Coco',capacity:150,colours},{key:'aura',name:'Aura',capacity:null,colours},
    ]};
    await sequelize.query('INSERT INTO config_values(key,value) VALUES(:key,:value)',{replacements:{key:'EVENT_ROUTING_RULES',value:JSON.stringify([rule])}});
    let authorizedProducts;
    const overview=await getEventOverview('2026-12-31',32,async ids=>{authorizedProducts=ids;});assert.deepEqual(authorizedProducts,[32]);
    assert.equal(overview.bookings,4);assert.equal(overview.guests,156);assert.deepEqual(overview.departures.map(d=>[d.time,d.guests]),[['17:00',146],['19:30',8],['21:00',2]]);
    assert.deepEqual(overview.routes.find(route=>route.key==='coco').colours,colours);assert.deepEqual(overview.departureRoutes,{});
    assert.deepEqual(overview.unresolved,[{bookingId:4,departure:'21:00',guests:2}]);
    await assert.rejects(getEventOverview('2026-12-31',32,async()=>{throw new Error('Synthetic scope denied');}),/scope denied/);
    await assert.rejects(reserveEventRoute(rule,1,1,{expectedGuests:145,expectedDeparture:'17:00'}),/guests or departure changed/);
    await reserveEventRoute(rule,1,1);
    const pair=await Promise.all([reserveEventRoute(rule,2,1),reserveEventRoute(rule,3,1)]);
    assert.deepEqual(pair.map(a=>a.routeKey).sort(),['aura','coco']);
    const [sum]=await sequelize.query("SELECT sum(guests)::int AS guests FROM event_route_assignments WHERE route_key='coco'");
    assert.equal(sum[0].guests,150);
    const retry=await reserveEventRoute(rule,1,1);assert.equal(retry.revision,1);
    const [history]=await sequelize.query('SELECT count(*)::int AS count FROM event_route_assignment_history');assert.equal(history[0].count,3);
    await assert.rejects(reserveEventRoute(rule,4,1),/departure/);
    await assert.rejects(reserveEventRoute(rule,5,1),/cancelled, merged/);
    await assert.rejects(reserveEventRoute(rule,6,1),/no guests/);
    await assert.rejects(reserveEventRoute(rule,7,1),/cancelled, merged/);
    await sequelize.query('UPDATE bookings SET party_size_total=147 WHERE id=1');
    await assert.rejects(reserveEventRoute(rule,1,1),/entire reservation/);
    // Cancellation does not recycle possibly handed-out wristbands.
    await sequelize.query("UPDATE bookings SET status='cancelled' WHERE id=2 OR id=3");
    await assert.rejects(reserveEventRoute(rule,1,1),/entire reservation/);
    const [before]=await sequelize.query('SELECT * FROM event_route_assignments WHERE booking_id=1');
    await sequelize.query(`CREATE FUNCTION reject_route_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'synthetic audit failure'; END $$;
      CREATE TRIGGER reject_route_history BEFORE INSERT ON event_route_assignment_history FOR EACH ROW EXECUTE FUNCTION reject_route_history()`);
    await assert.rejects(reserveEventRoute(rule,1,1,{routeKey:'aura',expectedRevision:1,reason:'Synthetic relocation verification'}),/no wristbands remain/);
    await assert.rejects(reserveEventRoute(rule,1,1,{routeKey:'aura',expectedRevision:1,reason:'Synthetic relocation verification',confirmedNoWristbandsIssued:true}),/synthetic audit failure/);
    const [after]=await sequelize.query('SELECT * FROM event_route_assignments WHERE booking_id=1');assert.deepEqual(after,before);
    await sequelize.query('DROP TRIGGER reject_route_history ON event_route_assignment_history; DROP FUNCTION reject_route_history()');
    const coco=pair.find(a=>a.routeKey==='coco');await releaseCounterEventRoute(1,coco.bookingId,1,1,'No wristbands were issued; synthetic release');
    await sequelize.query("UPDATE bookings SET status='confirmed' WHERE id=:id",{replacements:{id:coco.bookingId}});
    const reallocated=await reserveEventRoute(rule,coco.bookingId,1);assert.equal(reallocated.revision,3);
    await assert.rejects(reserveEventRoute(rule,coco.bookingId,1,{routeKey:'aura',expectedRevision:1,reason:'Stale synthetic revision'}),/assignment changed/);
    await sequelize.query('UPDATE bookings SET party_size_total=146 WHERE id=1');
    const Booking=(await import('../src/models/Booking.ts')).default;
    const attributes=['id','status','productId','experienceDate','experienceStartAt','partySizeTotal','partySizeAdults','partySizeChildren','attendedTotal','updatedAt','pickupLocation'];
    let booking=await Booking.findByPk(1,{attributes});booking.attendedTotal=1;
    await assert.rejects(saveBookingAttendanceWithRoute(booking,1,undefined),/wristband assignment/);
    booking=await Booking.findByPk(1,{attributes});booking.attendedTotal=1;
    const race=await Promise.allSettled([saveBookingAttendanceWithRoute(booking,1,1),releaseCounterEventRoute(1,1,1,1,'Synthetic concurrent release; no bands held')]);
    assert.equal(race.filter(r=>r.status==='fulfilled').length,1);
    const [state]=await sequelize.query('SELECT b.attended_total,a.released_at FROM bookings b JOIN event_route_assignments a ON a.booking_id=b.id WHERE b.id=1');
    assert.ok(!(Number(state[0].attended_total)>0&&state[0].released_at),'A checked-in booking cannot lose its reserved capacity');
    // The later departure cannot consume places held for the one-route early
    // group, even when no early wristbands have been assigned yet.
    await sequelize.query(`INSERT INTO products VALUES(33,'{}');INSERT INTO bookings(id,product_id,experience_date,experience_start_at,party_size_total,status) VALUES
      (100,33,'2026-12-31','2026-12-31T16:00:00Z',14,'confirmed'),
      (101,33,'2026-12-31','2026-12-31T18:30:00Z',136,'confirmed'),
      (102,33,'2026-12-31','2026-12-31T18:30:00Z',1,'confirmed');`);
    const fixedRule={...rule,id:'synthetic-fixed',productIds:[33],departureRoutes:{'17:00':'coco'},routes:[
      {key:'coco',name:'Coco',capacity:150,colours:{'17:00':{name:'Neon Blue',hex:'#00BFFF'},'19:30':{name:'Yellow',hex:'#FFEB00'}}},
      {key:'aura',name:'Aura',capacity:null,colours:{'19:30':{name:'Pink',hex:'#FF4FA3'}}},
    ]};
    await sequelize.query('UPDATE config_values SET value=:value WHERE key=:key',{replacements:{key:'EVENT_ROUTING_RULES',value:JSON.stringify([rule,fixedRule])}});
    assert.equal((await reserveEventRoute(fixedRule,101,1)).routeKey,'coco');
    assert.equal((await reserveEventRoute(fixedRule,102,1)).routeKey,'aura');
    assert.equal((await reserveEventRoute(fixedRule,100,1)).colour.name,'Neon Blue');
    await assert.rejects(reserveEventRoute(fixedRule,100,1,{routeKey:'aura',expectedRevision:1,reason:'Synthetic forbidden early group split'}),/stays together/);
    const fixedOverview=await getEventOverview('2026-12-31',33);assert.equal(fixedOverview.routes.find(r=>r.key==='coco').reserved,150);
    await sequelize.query('UPDATE bookings SET attended_total=1 WHERE id=101');
    await assert.rejects(reserveEventRoute(fixedRule,101,1,{routeKey:'aura',expectedRevision:1,reason:'Synthetic attempted checked-in reassignment',confirmedNoWristbandsIssued:true}),/Checked-in guests/);
    const [retained]=await sequelize.query('SELECT route_key,revision FROM event_route_assignments WHERE event_id=:event AND booking_id=101',{replacements:{event:fixedRule.id}});
    assert.equal(retained[0].route_key,'coco');assert.equal(retained[0].revision,1);
    // Sequential venue visits use independent departure pools. Early issued
    // bands and protected early places cannot reduce the later group's limit.
    await sequelize.query(`INSERT INTO products VALUES(34,'{}');INSERT INTO bookings(id,product_id,experience_date,experience_start_at,party_size_total,status) VALUES
      (200,34,'2026-12-31','2026-12-31T16:00:00Z',146,'confirmed'),
      (201,34,'2026-12-31','2026-12-31T18:30:00Z',150,'confirmed'),
      (202,34,'2026-12-31','2026-12-31T18:30:00Z',1,'confirmed'),
      (203,34,'2026-12-31','2026-12-31T16:00:00Z',5,'confirmed');`);
    const separateRule={...fixedRule,id:'synthetic-separate',productIds:[34],capacityScope:'departure'};
    // Cancel the excess fixed early booking until testing its own capacity.
    await sequelize.query("UPDATE bookings SET status='cancelled' WHERE id=203");
    await sequelize.query('UPDATE config_values SET value=:value WHERE key=:key',{replacements:{key:'EVENT_ROUTING_RULES',value:JSON.stringify([rule,fixedRule,separateRule])}});
    assert.equal((await reserveEventRoute(separateRule,201,1)).routeKey,'coco');
    assert.equal((await reserveEventRoute(separateRule,200,1)).colour.name,'Neon Blue');
    assert.equal((await reserveEventRoute(separateRule,202,1)).colour.name,'Pink');
    let separateOverview=await getEventOverview('2026-12-31',34);
    assert.deepEqual(separateOverview.routes.find(r=>r.key==='coco').pools,[{departure:'17:00',reserved:146},{departure:'19:30',reserved:150}]);
    await sequelize.query("UPDATE bookings SET status='confirmed' WHERE id=203");
    await assert.rejects(reserveEventRoute(separateRule,203,1),/cannot be split/);
    await sequelize.query("UPDATE bookings SET status='cancelled' WHERE id=201 OR id=203");
    separateOverview=await getEventOverview('2026-12-31',34);
    assert.equal(separateOverview.routes.find(r=>r.key==='coco').pools.find(p=>p.departure==='19:30').reserved,150,'Cancellation retains issued capacity within its departure pool');
    await sequelize.query("INSERT INTO counters(id,date,departure_time,departure_time_zone,\"userId\",product_id,status,\"createdBy\") VALUES(3,'2026-12-31','19:30','Europe/Warsaw',1,34,'reservations',1)");
    await releaseCounterEventRoute(3,201,1,1,'Synthetic release of unissued late wristbands');
    await sequelize.query(`INSERT INTO bookings(id,product_id,experience_date,experience_start_at,party_size_total,status) VALUES
      (204,34,'2026-12-31','2026-12-31T18:30:00Z',149,'confirmed'),
      (205,34,'2026-12-31','2026-12-31T18:30:00Z',2,'confirmed');`);
    const sequential=await Promise.all([reserveEventRoute(separateRule,204,1),reserveEventRoute(separateRule,205,1)]);
    assert.deepEqual(sequential.map(a=>a.routeKey).sort(),['aura','coco']);
    await assert.rejects(down({context:sequelize.getQueryInterface()}),/Preserve event wristband/);
  }finally{
    if(sequelize)await sequelize.close();
    if(!/^codex_event_routes_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
