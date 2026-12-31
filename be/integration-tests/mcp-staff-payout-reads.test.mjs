import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {InvalidTokenError} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('staff payout previews calculate native All/Self earnings without ledger writes and receipt reads retain manager boundaries',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_staff_pay_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    let remoteFetches=0;originalFetch=globalThis.fetch;globalThis.fetch=async(input,...args)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
      if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return originalFetch(input,...args);
      remoteFetches++;throw new Error('No external provider is allowed in a payroll read fixture');
    };
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    // The payroll calculation spans many modules. Use their real mapped model
    // tables rather than mocking the computation, reconciliation or providers.
    const allModels=[...new Set(Object.values(sequelize.models))];
    for(const model of allModels){model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});}
    await up({context:sequelize.getQueryInterface()});
    await sequelize.query('CREATE TABLE booking_merges(source_booking_id bigint PRIMARY KEY,primary_booking_id bigint,reason text,created_at timestamptz NOT NULL DEFAULT now())');
    const m={};for(const name of ['User','UserType','StaffProfile','Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ConfigValue','Counter','CounterUser','CounterChannelMetric','Channel','PaymentMethod','Product','ProductType','Booking','NightReport','StaffPayoutLedger','StaffPayoutReceipt','StaffPayoutReceiptItem','UserTypeProductType'])m[name]=(await import(`../src/models/${name}.ts`)).default;
    for(const[id,slug]of [[1,'admin'],[2,'guide'],[3,'manager'],[4,'partner'],[5,'volunteer']]){
      await m.UserType.create({id,slug,name:'Synthetic '+id,status:true});await m.User.create({id,username:'synthetic-payroll-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-payroll-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
      await m.StaffProfile.create({userId:id,staffType:'long_term',active:true,livesInAccom:false});
    }
    const page=await m.Page.create({name:'Staff Payment',slug:'pays'}),view=await m.Action.create({key:'view',name:'View'}),modules={};
    for(const slug of ['staff-payouts-all','staff-payouts-self']){const module=await m.Module.create({name:slug,slug,pageId:page.id});modules[slug]=module;await m.ModuleAction.create({moduleId:module.id,actionId:view.id,enabled:true});}
    for(const userTypeId of [1,2,3,4,5]){
      await m.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
      for(const[slug,module]of Object.entries(modules))await m.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:view.id,allowed:slug==='staff-payouts-all'?[1,3,4].includes(userTypeId):userTypeId===2,status:true});
    }
    const bookingsPage=await m.Page.create({name:'Bookings',slug:'bookings'}),bookingModule=await m.Module.create({name:'Booking management',slug:'booking-management',pageId:bookingsPage.id});
    await m.RolePagePermission.create({userTypeId:1,pageId:bookingsPage.id,canView:true,status:true});await m.ModuleAction.create({moduleId:bookingModule.id,actionId:view.id,enabled:true});await m.RoleModulePermission.create({userTypeId:1,moduleId:bookingModule.id,actionId:view.id,allowed:true,status:true});
    for(const[key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()],['MCP_REPORT_MAX_MONTHS','12']])await m.ConfigValue.create({key,value});
    await m.ProductType.create({id:1,name:'Synthetic Activity',createdBy:1});await m.Product.create({id:1,name:'Synthetic Pub Crawl',productTypeId:1,price:120,status:true,createdBy:1});
    await m.PaymentMethod.create({id:1,name:'Synthetic cash'});await m.Channel.create({id:1,name:'Synthetic Direct',description:'Synthetic',apiKey:'',apiSecret:'',paymentMethodId:1,createdBy:1});
    await m.Booking.create({platform:'viator',platformBookingId:'BR-SYNTHETIC-PAYROLL',productId:1,productName:'Synthetic Pub Crawl',guestFirstName:'Synthetic',guestLastName:'Customer',guestEmail:'synthetic@example.invalid',status:'confirmed',paymentStatus:'paid',paymentMethod:'platform',priceGross:'300.00',currency:'PLN',experienceDate:'2026-12-15',partySizeTotal:2});
    const counter=await m.Counter.create({date:'2026-12-15',userId:1,productId:1,departureTime:'21:00',departureTimeZone:'Europe/Warsaw',status:'final',createdBy:1});
    const nightReport=await m.NightReport.create({counterId:counter.id,leaderId:1,activityDate:'2026-12-15',status:'submitted',createdBy:1});
    for(const userId of [1,2])await m.CounterUser.create({counterId:counter.id,userId,role:'guide',createdBy:1});
    for(const tallyType of ['booked','attended'])await m.CounterChannelMetric.create({counterId:counter.id,channelId:1,kind:'people',tallyType,qty:4});
    await m.StaffPayoutLedger.create({staffUserId:2,rangeStart:'2026-12-01',rangeEnd:'2026-12-31',currencyCode:'PLN',openingBalanceMinor:0,dueAmountMinor:12345,paidAmountMinor:0,closingBalanceMinor:12345});
    const receipts=[];
    for(const[i,status]of ['cancelled','completed','pending'].entries()){
      const row=await m.StaffPayoutReceipt.create({staffUserId:2,payoutBatchKey:'SYNTHETIC-BATCH',status,rangeStart:'2026-12-01',rangeEnd:'2026-12-31',paidDate:'2027-01-03',paidByName:'Synthetic Manager',acceptanceText:'Synthetic retained receipt text',acceptanceVersion:'v1',createdBy:1,photoFileId:i===1?101:null,signatureFileId:i===1?102:null,confirmedAt:i===1?new Date('2027-01-03T12:00:00Z'):null,createdAt:new Date(`2027-01-0${i+1}T12:00:00Z`)});receipts.push(row);
      await m.StaffPayoutReceiptItem.create({receiptId:row.id,collectionLogId:null,collectionLogIdSnapshot:100+i,financeTransactionId:null,financeTransactionIdSnapshot:200+i,label:'Synthetic commission '+i,amountMinor:2000+i,currencyCode:'PLN'});
      if(i===1)await m.StaffPayoutReceiptItem.create({receiptId:row.id,collectionLogIdSnapshot:300,financeTransactionIdSnapshot:400,label:'Synthetic EUR source',amountMinor:1000,currencyCode:'EUR'});
    }
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic staff payroll reads',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-payroll-reads'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens={};for(const id of [1,2,3,4,5])tokens[id]=await connect(id);
    const app=express();app.use(express.json());app.use(cookieParser());const {runInRequestContext}=await import('../src/services/requestContextService.ts');app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/reports',(await import('../src/routes/reportRoutes.ts')).default);app.use('/api/bookings',(await import('../src/routes/bookingRoutes.ts')).default);app.use('/api/nightReports',(await import('../src/routes/nightReportRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability,getCapability,describeCapability}=await import('../src/services/mcp/capabilities.ts');
    const previewInput={startDate:'2026-12-01',endDate:'2026-12-31'},previewName='staff_payouts.calculation_preview';
    const tables=[...new Set(allModels.map(model=>model.getTableName()).filter(name=>typeof name==='string'))].sort();
    async function snapshot(){const result={};for(const table of tables){assert.match(table,/^[A-Za-z0-9_]+$/);const rows=(await sequelize.query(`SELECT COALESCE(jsonb_agg(to_jsonb(t) ORDER BY to_jsonb(t)::text),'[]'::jsonb) AS data FROM "${table}" t`))[0][0].data;result[table]=createHash('sha256').update(JSON.stringify(rows)).digest('hex');}return result;}
    const before=await snapshot(),full=await readCapability(tokens[1],previewName,previewInput);assert.equal(full.status,200);assert.equal(full.data[0].previewOnly,true);assert.equal(full.data[0].persistedLedgers,false);assert.equal(full.data[0].accessScope,'all');
    assert.deepEqual(full.data[0].data.map(row=>row.userId).sort(),[1,2]);assert.equal((await m.StaffPayoutLedger.findOne({where:{staffUserId:2}})).dueAmountMinor,12345);
    const own=await readCapability(tokens[2],previewName,previewInput);assert.equal(own.data[0].accessScope,'self');assert.deepEqual(own.data[0].data.map(row=>row.userId),[2]);
    for(const source of own.data[0].data[0].settlementSources)assert.equal(source.settlementIntent,null);
    const narrowed=await readCapability(tokens[1],previewName,{...previewInput,onlySelf:true});assert.equal(narrowed.data[0].accessScope,'self');assert.deepEqual(narrowed.data[0].data.map(row=>row.userId),[1]);
    const history=await readCapability(tokens[3],'staff_payouts.receipt_history',{mode:'batch',batchKey:'SYNTHETIC-BATCH'});assert.deepEqual(history.data.receipts.map(row=>row.id),receipts.map(row=>row.id).reverse());assert.equal(history.data.hasMore,false);assert.equal(history.data.receipts[0].isCurrent,true);assert.equal(history.data.receipts[1].hasPhoto,true);
    const period=await readCapability(tokens[1],'staff_payouts.receipt_history',{mode:'period',staffUserId:2,...previewInput});assert.equal(period.data.receipts.length,3);
    const paidInJanuary=await readCapability(tokens[1],'staff_payouts.receipt_history',{mode:'period',staffUserId:2,startDate:'2027-01-01',endDate:'2027-01-31'});assert.deepEqual(paidInJanuary.data.receipts,[],'Coverage follows the commission period, not the later payment date');
    const otherStaff=await readCapability(tokens[1],'staff_payouts.receipt_history',{mode:'batch',batchKey:'SYNTHETIC-BATCH',staffUserId:1});assert.deepEqual(otherStaff.data.receipts,[]);
    const detail=await readCapability(tokens[1],'staff_payouts.receipt',{receiptId:receipts[1].id});assert.equal(detail.data.status,'completed');assert.equal(detail.data.hasPhoto,true);assert.equal(detail.data.hasSignature,true);assert.equal(detail.data.items.length,2);assert.equal(detail.data.items[0].collectionLogId,101);assert.equal(detail.data.items[0].financeTransactionId,201);
    assert.ok(!JSON.stringify(detail.data).includes('photoFileId'));assert.ok(!JSON.stringify(detail.data).includes('confirmationIp'));
    const summary=await readCapability(tokens[1],'bookings.summary',{pickupFrom:'2026-12-01',pickupTo:'2026-12-31',includeCostInsights:true});assert.equal(summary.status,200);assert.ok(summary.data.summaryInsights.staffPayments);assert.ok(summary.data.summaryInsights.venueSummary);
    const jwt=(await import('jsonwebtoken')).default,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600});
    const reportResponse=await fetch('http://127.0.0.1:'+process.env.PORT+'/api/nightReports/'+nightReport.id,{headers:{cookie:'token='+session}});const reportPayload=await reportResponse.json();assert.equal(reportResponse.status,200,JSON.stringify(reportPayload));assert.equal(typeof reportPayload[0].financeSummary.staffPayoutAmount,'number');
    assert.deepEqual(await snapshot(),before,'Pure calculations and receipt reads must not refresh ledgers or other business records');assert.equal(remoteFetches,0);
    assert.deepEqual(describeCapability(getCapability(previewName)).moduleActionsAnyOf,[['staff-payouts-all','view'],['staff-payouts-self','view']]);
    for(const id of [4,5])await assert.rejects(readCapability(tokens[id],previewName,previewInput),error=>error.status===403);
    for(const id of [2,4,5])for(const[name,input]of [['staff_payouts.receipt_history',{mode:'batch',batchKey:'SYNTHETIC-BATCH'}],['staff_payouts.receipt',{receiptId:receipts[1].id}]])await assert.rejects(readCapability(tokens[id],name,input),error=>error.status===403);
    await m.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:modules['staff-payouts-self'].id}});
    try{await assert.rejects(readCapability(tokens[2],previewName,previewInput),error=>error.status===403);}finally{await m.RoleModulePermission.update({allowed:true},{where:{userTypeId:2,moduleId:modules['staff-payouts-self'].id}});}
    await m.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:modules['staff-payouts-all'].id}});await m.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:modules['staff-payouts-self'].id}});
    try{
      const reduced=await readCapability(tokens[1],previewName,previewInput);assert.equal(reduced.data[0].accessScope,'self');assert.deepEqual(reduced.data[0].data.map(row=>row.userId),[1]);
      await assert.rejects(readCapability(tokens[1],'staff_payouts.receipt',{receiptId:receipts[1].id}),error=>error.status===403);
    }finally{await m.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:modules['staff-payouts-all'].id}});await m.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:modules['staff-payouts-self'].id}});}
    await m.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});
    try{await assert.rejects(readCapability(tokens[1],'staff_payouts.receipt',{receiptId:receipts[1].id}),error=>error.status===403);}finally{await m.RolePagePermission.update({canView:true},{where:{userTypeId:1,pageId:page.id}});}
    await m.User.update({status:false},{where:{id:2}});try{await assert.rejects(readCapability(tokens[2],previewName,previewInput),error=>error instanceof InvalidTokenError);}finally{await m.User.update({status:true},{where:{id:2}});}
    await assert.rejects(readCapability(tokens[1],'staff_payouts.receipt',{receiptId:99999}),error=>error.status===404);
    const empty=await readCapability(tokens[1],'staff_payouts.receipt_history',{mode:'batch',batchKey:'NOT-FOUND'});assert.deepEqual(empty.data.receipts,[]);
    const beforeNative=await snapshot();
    const native=await fetch('http://127.0.0.1:'+process.env.PORT+'/api/reports/getCommissionByDateRange?startDate=2026-12-01&endDate=2026-12-31',{headers:{cookie:'token='+session}});assert.equal(native.status,200);const original=await native.json();assert.equal(original[0].previewOnly,undefined);
    const money=rows=>rows.map(row=>({userId:row.userId,totalCommission:row.totalCommission,dueAmount:row.dueAmount,payouts:row.payouts})).sort((a,b)=>a.userId-b.userId);
    assert.deepEqual(money(original[0].data),money(full.data[0].data),'Calculation-only mode must preserve the native monetary results');
    assert.notDeepEqual(await snapshot(),beforeNative,'The original native UI report must retain its existing ledger refresh');assert.ok(await m.StaffPayoutLedger.count()>1);assert.equal(remoteFetches,0);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_staff_pay_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
