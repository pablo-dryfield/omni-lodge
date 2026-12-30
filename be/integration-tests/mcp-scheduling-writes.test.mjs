import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('reviewed staff assignments use real API permissions, exact snapshots and atomic batch/audit rollback',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_staff_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','RolePagePermission','RoleModulePermission','ConfigValue','ScheduleWeek','Availability','ShiftType','ShiftTemplate','ShiftInstance','ShiftAssignment','AuditLog']){
      models[name]=(await import(`../src/models/${name}.ts`)).default;await models[name].sync({withoutForeignKeyConstraints:true});
    }
    // Actual parent FK locks fence inserts absent from an earlier preview.
    const qi=sequelize.getQueryInterface();
    for(const [table,column,target]of [['availabilities','user_id','users'],['availabilities','schedule_week_id','schedule_weeks'],['shift_assignments','shift_instance_id','shift_instances'],['shift_assignments','user_id','users'],['user_shift_roles','user_id','users'],['staff_profiles','user_id','users']]){
      await qi.addConstraint(table,{fields:[column],type:'foreign key',name:`synthetic_${table}_${column}`,references:{table:target,field:'id'}});
    }
    await up({context:qi});
    await (await import('../src/migrations/202612300003-mcp-business-receipts.ts')).up({context:qi});
    for(const [id,slug]of [[1,'admin'],[2,'volunteer']])await models.UserType.create({id,slug,name:slug,status:true});
    for(const id of [1,2,3,4]){
      await models.User.create({id,username:'synthetic-staff-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-staff-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id===1?1:2});
      await models.StaffProfile.create({userId:id,active:id!==4,staffType:'long_term',livesInAccom:true});
    }
    const role=await models.ShiftRole.create({name:'Guide',slug:'guide'});
    for(const userId of [1,2,3,4])await models.UserShiftRole.create({userId,shiftRoleId:role.id});
    const page=await models.Page.create({slug:'scheduling',name:'Synthetic scheduling'});
    const module=await models.Module.create({pageId:page.id,slug:'scheduling-builder',name:'Scheduling builder'});
    for(const userTypeId of [1,2]){
      await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
      for(const key of ['view','create']){
        const [action]=await models.Action.findOrCreate({where:{key},defaults:{name:key}});
        await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:action.id,allowed:true,status:true});
      }
    }
    const week=await models.ScheduleWeek.create({year:2026,isoWeek:53,tz:'Europe/Warsaw',state:'collecting'});
    const type=await models.ShiftType.create({key:'SYNTHETIC',name:'Synthetic shift'});
    const requirement=[{shiftRoleId:role.id,role:'Guide',required:2}];
    const template=await models.ShiftTemplate.create({shiftTypeId:type.id,name:'Synthetic two-guide shift',defaultRoles:requirement});
    const shift=await models.ShiftInstance.create({scheduleWeekId:week.id,shiftTypeId:type.id,shiftTemplateId:template.id,date:'2026-12-31',timeStart:'17:00',timeEnd:'19:00',requiredRoles:requirement});
    const later=await models.ShiftInstance.create({scheduleWeekId:week.id,shiftTypeId:type.id,shiftTemplateId:template.id,date:'2027-01-01',timeStart:'17:00',timeEnd:'19:00',requiredRoles:requirement});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()]])await models.ConfigValue.create({key,value});
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic staff write API',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-staff'],token_endpoint_auth_method:'none'});
    const resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){
      const verifier=randomBytes(32).toString('base64url');let redirect;
      await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read','app:write']},{setHeader(){},redirect(url){redirect=url;}});
      const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);
      return (await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;
    }
    const access=await connect(1),volunteer=await connect(2);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let pause=null,loseNextResponse=false,rejectBeforeMutation=false;
    app.use(async(req,_res,next)=>{if(pause&&req.method==='POST'&&req.path==='/api/schedules/shift-assignments/bulk'&&req.get('user-agent')==='OmniLodge-MCP/1'){pause.enter();await pause.wait;}next();});
    app.use((req,res,next)=>{
      if(req.method==='POST'&&req.path==='/api/schedules/shift-assignments/bulk'&&req.get('user-agent')==='OmniLodge-MCP/1'){
        if(rejectBeforeMutation){rejectBeforeMutation=false;res.status(500).json({error:'Synthetic request failed before business mutation'});return;}
        if(loseNextResponse){loseNextResponse=false;const send=res.json.bind(res);res.json=()=>send.call(res.status(500),{error:'Synthetic lost response after business commit'});}
      }
      next();
    });
    app.use('/api/schedules',(await import('../src/routes/schedules.ts')).default);
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const base='http://127.0.0.1:'+process.env.PORT,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:300});
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const {previewShiftAssignments,assignmentReviewSource}=await import('../src/services/shiftAssignmentReviewService.ts');
    const {createShiftAssignmentsBulk}=await import('../src/services/scheduleService.ts');
    const proposal=(shiftInstanceId,userId)=>({shiftInstanceId,userId,roleInShift:'Guide',shiftRoleId:role.id});
    const approve=async(assignments,key)=>{const p=await prepareMcpOperation(access,'schedules.assign_staff',{assignments,reason:'Synthetic isolated staff assignment'},key);await approveOwnMcpOperation(p.id,1,true,p.previewHash);return p;};
    const batch=[proposal(shift.id,2),proposal(shift.id,3)];
    await assert.rejects(prepareMcpOperation(volunteer,'schedules.assign_staff',{assignments:batch,reason:'Must remain manager only'},'staff-role-refusal'),/current role/);
    const reviewed=await approve(batch,'staff-two-slots');
    assert.equal(await models.ShiftAssignment.count(),0);assert.equal(await models.AuditLog.count(),0);
    const done=await executeMcpOperation(access,reviewed.id);assert.equal(done.status,'succeeded',JSON.stringify(done));
    assert.equal(await models.ShiftAssignment.count(),2);await executeMcpOperation(access,reviewed.id);assert.equal(await models.ShiftAssignment.count(),2);
    // A failed second row must roll back both the first assignment and its
    // availability-override audit record, rather than leave a phantom credit.
    const beforeAudit=await models.AuditLog.count();
    await models.StaffProfile.update({livesInAccom:false},{where:{userId:2}});
    const partial=[{...proposal(later.id,2),overrideReason:'Synthetic explicit availability override'},proposal(later.id,4)];
    const failing=await approve(partial,'staff-rollback');
    const refused=await executeMcpOperation(access,failing.id);assert.equal(refused.status,'failed');assert.equal(refused.result.status,400);
    assert.equal(await models.ShiftAssignment.count(),2);assert.equal(await models.AuditLog.count(),beforeAudit);
    await models.StaffProfile.update({livesInAccom:true},{where:{userId:2}});
    const conflict=await approve([proposal(later.id,2)],'staff-ui-race');
    let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={enter,wait};
    const executing=executeMcpOperation(access,conflict.id);await entered;
    // A normal API edit after refreshed preview but before the mutation wins.
    const other=await fetch(base+'/api/schedules/shift-assignments/bulk',{method:'POST',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({assignments:[proposal(later.id,3)]})});
    assert.equal(other.status,200,await other.text());pause=null;release();
    const stale=await executing;assert.equal(stale.status,'failed');assert.equal(stale.result.status,409);assert.equal(await models.ShiftAssignment.count(),3);
    // A new availability row cannot slip between a reviewed source check and
    // commit: the parent FK insert waits for the reviewed user lock.
    let locked,unlock;const hasLock=new Promise(resolve=>{locked=resolve;}),hold=new Promise(resolve=>{unlock=resolve;});
    const holding=sequelize.transaction(async transaction=>{await assignmentReviewSource([proposal(later.id,2)],transaction,true);locked();await hold;});
    await hasLock;let inserted=false;
    const inserting=models.Availability.create({userId:2,scheduleWeekId:week.id,day:'2027-01-01',status:'available'}).then(()=>{inserted=true;});
    await new Promise(resolve=>setTimeout(resolve,100));assert.equal(inserted,false);unlock();await holding;await inserting;
    const snapshot=await previewShiftAssignments([proposal(later.id,2)]);
    assert.equal(snapshot.week.timeZone,'Europe/Warsaw');
    await week.update({state:'published'});
    await assert.rejects(createShiftAssignmentsBulk([proposal(later.id,2)],1,snapshot.expectedSnapshot),error=>error.status===409);
    assert.equal(await models.ShiftAssignment.count(),3);
    await week.update({state:'collecting'});
    const createAction=await models.Action.findOne({where:{key:'create'}});
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:module.id,actionId:createAction.id}});
    await assert.rejects(prepareMcpOperation(access,'schedules.assign_staff',{assignments:[proposal(later.id,2)],reason:'Revoked manager action'},'staff-revoked'),/module permission/);
    assert.equal(await models.ShiftAssignment.count(),3);
    await models.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:module.id,actionId:createAction.id}});
    const recoveryShift=await models.ShiftInstance.create({scheduleWeekId:week.id,shiftTypeId:type.id,date:'2031-02-01',timeStart:'17:00',timeEnd:'19:00',requiredRoles:requirement});
    const recoveryInput=[proposal(recoveryShift.id,2)],beforeRecovery=await models.ShiftAssignment.count();
    const lost=await approve(recoveryInput,'recovery-lost-response');
    loseNextResponse=true;
    const uncertain=await executeMcpOperation(access,lost.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));
    assert.equal(await models.ShiftAssignment.count(),beforeRecovery+1);
    const [receiptRows]=await sequelize.query('SELECT * FROM mcp_business_receipts WHERE operation_id=:id',{replacements:{id:lost.id}});
    assert.equal(receiptRows.length,1);assert.equal(receiptRows[0].capability,'schedules.assign_staff');
    assert.equal(JSON.stringify(receiptRows[0].outcome_encrypted).includes('shiftInstanceId'),false);
    await executeMcpOperation(access,lost.id);assert.equal(await models.ShiftAssignment.count(),beforeRecovery+1);
    const alternate=await connect(1);
    await assert.rejects(recoverMcpOperation(alternate,lost.id),error=>error.status===404);
    const hash=receiptRows[0].request_hash;
    await sequelize.query('UPDATE mcp_business_receipts SET request_hash=:hash WHERE operation_id=:id',{replacements:{id:lost.id,hash:'0'.repeat(64)}});
    await assert.rejects(recoverMcpOperation(access,lost.id),error=>error.status===409);
    await sequelize.query('UPDATE mcp_business_receipts SET request_hash=:hash WHERE operation_id=:id',{replacements:{id:lost.id,hash}});
    const recovered=await recoverMcpOperation(access,lost.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));
    assert.equal(recovered.recovery.state,'committed-result-verified');assert.equal(recovered.result.recovery.businessCommitVerified,true);
    assert.equal(recovered.result.data.length,1);assert.equal(recovered.result.data[0].shiftInstanceId,recoveryShift.id);
    await recoverMcpOperation(access,lost.id);await executeMcpOperation(access,lost.id);
    assert.equal(await models.ShiftAssignment.count(),beforeRecovery+1);
    const noEvidence=await approve([proposal(recoveryShift.id,3)],'recovery-no-evidence');rejectBeforeMutation=true;
    const notAttempted=await executeMcpOperation(access,noEvidence.id);assert.equal(notAttempted.status,'unknown');
    const stillUncertain=await recoverMcpOperation(access,noEvidence.id);assert.equal(stillUncertain.status,'unknown');
    assert.equal(stillUncertain.recovery.state,'no-verified-receipt');assert.equal(await models.ShiftAssignment.count(),beforeRecovery+1);
    // Recovering while the actual business transaction holds the operation row
    // returns immediately as in-flight and cannot race ahead of that commit.
    let inBusiness,finishBusiness;
    const businessEntered=new Promise(resolve=>{inBusiness=resolve;}),businessHold=new Promise(resolve=>{finishBusiness=resolve;});
    models.ShiftAssignment.addHook('afterCreate','synthetic-hold-business',async()=>{inBusiness();await businessHold;});
    const inFlight=await approve([proposal(later.id,2)],'recovery-in-flight');
    const realAttempt=executeMcpOperation(access,inFlight.id);await businessEntered;
    const busy=await recoverMcpOperation(access,inFlight.id);assert.equal(busy.status,'running');assert.equal(busy.recovery.state,'business-transaction-in-flight');
    finishBusiness();const finished=await realAttempt;models.ShiftAssignment.removeHook('afterCreate','synthetic-hold-business');
    assert.equal(finished.status,'succeeded',JSON.stringify(finished));
    await assert.rejects(createShiftAssignmentsBulk([proposal(recoveryShift.id,3)],1,'a'.repeat(64),{
      operationId:noEvidence.id,grantId:randomUUID(),userId:1,companyId:randomUUID(),capability:'schedules.assign_staff',requestHash:'a'.repeat(64),
    }),error=>error.status===403);
    const [failedReceipts]=await sequelize.query('SELECT operation_id FROM mcp_business_receipts WHERE operation_id=:id',{replacements:{id:failing.id}});
    assert.equal(failedReceipts.length,0);
    // Exhaust every pool slot except one. Both refreshed preview and the actual
    // business transaction must finish without waiting for a second connection.
    const oneConnectionShift=await models.ShiftInstance.create({scheduleWeekId:week.id,shiftTypeId:type.id,date:'2031-02-02',timeStart:'17:00',timeEnd:'19:00',requiredRoles:requirement});
    const pooled=await approve([proposal(oneConnectionShift.id,2)],'recovery-one-pool-slot');
    const held=[];let pending,timer,timedOut=false;
    try{
      const pool=sequelize.connectionManager.pool;
      for(let index=0;index<pool.maxSize-1;index++)held.push(await sequelize.connectionManager.getConnection({type:'WRITE'}));
      pending=executeMcpOperation(access,pooled.id);
      await Promise.race([pending,new Promise(resolve=>{timer=setTimeout(()=>{timedOut=true;resolve();},5000);})]);
    }finally{
      clearTimeout(timer);for(const connection of held)await sequelize.connectionManager.releaseConnection(connection);
    }
    const pooledResult=await pending;assert.equal(timedOut,false,'Reviewed actions must not request a second connection inside their business transaction');
    assert.equal(pooledResult.status,'succeeded',JSON.stringify(pooledResult));
    await assert.rejects((await import('../src/migrations/202612300003-mcp-business-receipts.ts')).down({context:qi}),/Preserve this history/);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_staff_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
