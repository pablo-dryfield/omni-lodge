import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';

test('bank-transfer MCP quotes and reviewed unpaid bookings use native pricing and atomic recovery without sends or paid-state changes',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_bank_quote_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ConfigValue','RolePagePermission','RoleModulePermission','Currency','Product','ProductType','ProductPrice','Addon','ProductAddon','Channel','PaymentMethod','Guest','Booking','BookingAddon','BookingEvent','AuditLog','StorefrontOrder','StorefrontOrderItem','StorefrontPromotion','StorefrontOrderResourceReservation']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    models.FinanceAccount=(await import('../src/finance/models/FinanceAccount.ts')).default;await models.FinanceAccount.sync({withoutForeignKeyConstraints:true});
    await sequelize.query('ALTER TABLE storefront_orders ADD CONSTRAINT synthetic_bank_account_fk FOREIGN KEY(bank_transfer_account_id) REFERENCES finance_accounts(id)');
    await up({context:sequelize.getQueryInterface()});
    await receiptUp({context:sequelize.getQueryInterface()});
    for(const [id,slug]of [[1,'admin'],[2,'volunteer'],[3,'assistant-manager'],[4,'partner']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-bank-quote-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-bank-quote-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({slug:'bookings',name:'Synthetic Bookings'}),module=await models.Module.create({slug:'bank-transfer-booking-management',name:'Synthetic bank orders',pageId:page.id});
    const view=await models.Action.create({key:'view',name:'View'}),create=await models.Action.create({key:'create',name:'Create'});
    for(const userTypeId of [1,2,3,4]){await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});for(const actionId of [view.id,create.id])await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId,allowed:true,status:true});}
    await models.UserTypeProductType.create({userTypeId:3,productTypeId:700});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()]])await models.ConfigValue.create({key,value});
    for(const [code,exchangeRateToPln]of [['PLN',1],['EUR',4.5]])await models.Currency.create({code,name:'Synthetic '+code,exchangeRateToPln,isActive:true});
    const accounts=[];for(const currency of ['PLN','EUR'])accounts.push(await models.FinanceAccount.create({name:'Synthetic receiving '+currency,type:'bank',currency,accountHolderName:'Synthetic Company',accountNumber:'PL00112233445566778899001122',isActive:true}));
    await models.ProductType.create({id:700,name:'Synthetic Main Product',createdBy:1});const product=await models.Product.create({name:'Synthetic Pub Crawl',price:120,productTypeId:700,createdBy:1,storefrontConfig:{}});
    await models.StorefrontPromotion.create({code:'SYNTHETIC10',name:'Synthetic ten percent',type:'percentage',value:10});
    const business=['StorefrontOrder','StorefrontOrderItem','StorefrontOrderResourceReservation','StorefrontPromotion','Guest','Booking','BookingAddon','BookingEvent','AuditLog'];
    const snapshot=async()=>JSON.stringify(await Promise.all(business.map(name=>models[name].findAll({order:[['id','ASC']],raw:true}))));const before=await snapshot();
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic bank quote client',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-bank-quote'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId,scopes=['app:read']){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens=[];for(let i=1;i<=4;i++)tokens.push(await connect(i));
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let loseResponse=false,racePrice=false,raceAccount=false;
    app.use(async(req,res,next)=>{try{
      if(req.method==='POST'&&req.path==='/api/storefront-bank-transfer-orders'&&req.get('user-agent')==='OmniLodge-MCP/1'){
        if(racePrice){racePrice=false;await product.update({price:130});}
        if(raceAccount){raceAccount=false;await accounts[0].update({accountNumber:'PL99887766554433221100009988'});}
        if(loseResponse){loseResponse=false;const send=res.json.bind(res);res.json=data=>{if(res.statusCode!==201)return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after order commit'});};}
      }next();
    }catch(error){next(error);}});
    app.use('/api/storefront-bank-transfer-orders',(await import('../src/routes/storefrontBankTransferOrderRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');const input={cart:{items:[{productId:product.id,quantity:2,experienceDate:'2030-12-31',experienceTime:'19:30'}],discountCode:'SYNTHETIC10'},bankTransferAccountId:accounts[0].id};
    const quote=await readCapability(tokens[1],'bank_transfer.quote',input);assert.equal(quote.data.quote.total,216);assert.equal(quote.data.quote.discountTotal,24);assert.equal(quote.data.bankTransferAccount.financeAccountId,accounts[0].id);assert.equal(quote.data.cart.items[0].quantity,2);
    const manual=await readCapability(tokens[0],'bank_transfer.quote',{...input,amountBeforeDiscountOverride:200});assert.equal(manual.data.quote.total,180);assert.equal(manual.data.quote.discountTotal,20);
    const euro=await readCapability(tokens[0],'bank_transfer.quote',{...input,currencyCode:'EUR',bankTransferAccountId:accounts[1].id,cart:{items:input.cart.items}});assert.equal(euro.data.quote.currency,'EUR');assert.equal(euro.data.quote.total,53.34);
    await assert.rejects(readCapability(tokens[0],'bank_transfer.quote',{...input,currencyCode:'EUR'}),error=>error.status===400);
    await accounts[0].update({isActive:false});await assert.rejects(readCapability(tokens[0],'bank_transfer.quote',input),error=>error.status===400);await accounts[0].update({isActive:true});
    for(const token of tokens.slice(2))await assert.rejects(readCapability(token,'bank_transfer.quote',input),/authorize|permission/);
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:module.id,actionId:create.id}});await assert.rejects(readCapability(tokens[1],'bank_transfer.quote',input),/module permission/);await models.RoleModulePermission.update({allowed:true},{where:{userTypeId:2,moduleId:module.id,actionId:create.id}});
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:2,pageId:page.id}});await assert.rejects(readCapability(tokens[1],'bank_transfer.quote',input),/page permission/);
    assert.equal(await snapshot(),before);assert.equal(Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_operations'))[0][0].count),0);
    await models.RolePagePermission.update({canView:true},{where:{userTypeId:2,pageId:page.id}});
    await models.ConfigValue.update({value:'true'},{where:{key:'MCP_WRITES_ENABLED'}});
    const writer=await connect(1,['app:read','app:write']);
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const cap='bank_transfer.create',customer={fullName:'Synthetic Bank Customer',email:'synthetic-bank@example.invalid'},notifications={customerConfirmation:false,internalConfirmation:false};
    const bookingInput={...input,customer,notifications,reason:'Synthetic unpaid bank-transfer reservation'};
    const count=async table=>Number((await sequelize.query(`SELECT count(*)::int AS count FROM ${table}`))[0][0].count);
    await assert.rejects(prepareMcpOperation(tokens[0],cap,bookingInput,'bank-read-only-refused'),/scope|permit|allow/i);
    const prepared=await prepareMcpOperation(writer,cap,bookingInput,'bank-create-first');assert.equal(await snapshot(),before);assert.equal(prepared.change.quote.total,216);
    await assert.rejects(executeMcpOperation(writer,prepared.id),/approv/i);await assert.rejects(approveOwnMcpOperation(prepared.id,2,true,prepared.previewHash),/not found/i);
    await approveOwnMcpOperation(prepared.id,1,true,prepared.previewHash);
    const created=await executeMcpOperation(writer,prepared.id);assert.equal(created.status,'succeeded',JSON.stringify(created));
    const saved=created.result.data.data;assert.equal(saved.paymentStatus,'unpaid');assert.equal(saved.status,'awaiting_transfer');assert.equal(saved.total,216);assert.equal(saved.paymentDueAt,null);assert.ok(saved.items[0].bookingId);
    assert.equal(await count('storefront_orders'),1);assert.equal(await count('bookings'),1);assert.equal(await count('mcp_business_receipts'),1);
    const row=await models.Booking.findByPk(saved.items[0].bookingId);assert.equal(row.status,'pending');assert.equal(row.paymentStatus,'unpaid');assert.equal(row.partySizeTotal,2);
    const repeat=await executeMcpOperation(writer,prepared.id);assert.equal(repeat.result.data.data.publicId,saved.publicId);assert.equal(await count('storefront_orders'),1);
    const secondConnection=await connect(1,['app:read','app:write']);
    await assert.rejects(prepareMcpOperation(secondConnection,cap,{...bookingInput,reason:'Synthetic duplicate through another connection',notifications:{customerConfirmation:true,internalConfirmation:true}},'bank-cross-connection-duplicate'),error=>error.status===409);assert.equal(await count('storefront_orders'),1);
    const lost=await prepareMcpOperation(writer,cap,{...bookingInput,customer:{...customer,email:'synthetic-bank-lost@example.invalid'},reason:'Synthetic lost-response reservation'},'bank-create-lost');await approveOwnMcpOperation(lost.id,1,true,lost.previewHash);loseResponse=true;
    const uncertain=await executeMcpOperation(writer,lost.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));assert.equal(await count('storefront_orders'),2);
    const recovered=await recoverMcpOperation(writer,lost.id);assert.equal(recovered.status,'succeeded');assert.equal(recovered.result.recovery.repeatedBusinessAction,false);assert.equal(await count('storefront_orders'),2);
    const committed=await snapshot();
    for(const kind of ['price','account']){
      const stale=await prepareMcpOperation(writer,cap,{...bookingInput,customer:{...customer,email:`synthetic-${kind}-race@example.invalid`},reason:'Synthetic '+kind+' source race'},'bank-race-'+kind);await approveOwnMcpOperation(stale.id,1,true,stale.previewHash);
      if(kind==='price')racePrice=true;else raceAccount=true;
      const refused=await executeMcpOperation(writer,stale.id);assert.equal(refused.status,'failed',JSON.stringify(refused));assert.equal(refused.result.status,409);assert.equal(await snapshot(),committed);assert.equal(await count('mcp_business_receipts'),2);
      await product.update({price:120});await accounts[0].update({accountNumber:'PL00112233445566778899001122'});
    }
    const revoked=await prepareMcpOperation(writer,cap,{...bookingInput,customer:{...customer,email:'synthetic-revoked@example.invalid'},reason:'Synthetic permission revocation'},'bank-permission-revoked');await approveOwnMcpOperation(revoked.id,1,true,revoked.previewHash);
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:module.id,actionId:create.id}});await assert.rejects(executeMcpOperation(writer,revoked.id),/module permission/);await models.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:module.id,actionId:create.id}});
    const rollback=await prepareMcpOperation(writer,cap,{...bookingInput,customer:{...customer,email:'synthetic-rollback@example.invalid'},reason:'Synthetic receipt rollback'},'bank-receipt-rollback');await approveOwnMcpOperation(rollback.id,1,true,rollback.previewHash);
    await sequelize.query(`CREATE FUNCTION refuse_bank_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability='bank_transfer.create' THEN RAISE EXCEPTION 'synthetic bank receipt persistence failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_bank_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_bank_receipt()`);
    const rolledBack=await executeMcpOperation(writer,rollback.id);assert.equal(rolledBack.status,'unknown',JSON.stringify(rolledBack));assert.equal(await snapshot(),committed);assert.equal(await count('mcp_business_receipts'),2);
    const unresolved=await recoverMcpOperation(writer,rollback.id);assert.equal(unresolved.status,'unknown');assert.equal(unresolved.recovery.state,'no-verified-receipt');await executeMcpOperation(writer,rollback.id);assert.equal(await snapshot(),committed);
    await sequelize.query('DROP TRIGGER refuse_bank_receipt ON mcp_business_receipts; DROP FUNCTION refuse_bank_receipt()');
    const fenced=await prepareMcpOperation(writer,cap,{...bookingInput,customer:{...customer,email:'synthetic-account-fence@example.invalid'},reason:'Synthetic receiving account lock'},'bank-account-fence');await approveOwnMcpOperation(fenced.id,1,true,fenced.previewHash);
    const blocker=new pg.Client({...localPgOptions(),database}),probe=new pg.Client({...localPgOptions(),database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(writer,fenced.id);
      const deadline=Date.now()+5000;let waiting=false;while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(waiting,true);
      await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query('UPDATE finance_accounts SET account_number=$1 WHERE id=$2',['PL99887766554433221100009988',accounts[0].id]),error=>error.code==='55P03');
      const started=Date.now(),during=await recoverMcpOperation(writer,fenced.id);assert.ok(Date.now()-started<3000);assert.ok(['running','unknown'].includes(during.status));
      await blocker.query('COMMIT');const result=await inFlight;assert.equal(result.status,'succeeded',JSON.stringify(result));assert.equal(await count('storefront_orders'),3);assert.equal(await count('mcp_business_receipts'),3);
    }finally{await blocker.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    const limited=await models.StorefrontPromotion.create({code:'SYNTHETIC-LAST-USE',name:'Synthetic final use',type:'fixed',value:10,maxRedemptions:1});
    const limitedInput={...bookingInput,cart:{items:input.cart.items,discountCode:limited.code},reason:'Synthetic last promotion use'};
    const lastUse=[];for(const suffix of ['a','b']){const operation=await prepareMcpOperation(writer,cap,{...limitedInput,customer:{...customer,email:`synthetic-last-${suffix}@example.invalid`}},'bank-promotion-'+suffix);await approveOwnMcpOperation(operation.id,1,true,operation.previewHash);lastUse.push(operation);}
    const competing=await Promise.allSettled(lastUse.map(operation=>executeMcpOperation(writer,operation.id)));
    assert.equal(competing.filter(result=>result.status==='fulfilled'&&result.value.status==='succeeded').length,1,JSON.stringify(competing));
    assert.equal(await count('storefront_orders'),4);assert.equal(await count('mcp_business_receipts'),4);
    assert.equal(await models.StorefrontOrderResourceReservation.count({where:{promotionId:limited.id,status:'held'}}),1);
    await limited.reload();assert.equal(limited.redemptionCount,0,'Unpaid orders reserve, rather than redeem, their promotion.');
    for(const order of await models.StorefrontOrder.findAll()){assert.equal(order.paymentStatus,'unpaid');assert.equal(order.paidAt,null);assert.equal(order.customerEmailSentAt,null);assert.equal(order.internalEmailSentAt,null);assert.equal(order.bankTransferEmailSentAt,null);}
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
