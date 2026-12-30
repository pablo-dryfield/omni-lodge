import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('shift request lifecycle preserves participant consent, reviewed sources, atomic audits and roster identities',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();
  const database='codex_mcp_staff_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','RolePagePermission','RoleModulePermission','ConfigValue','ScheduleWeek','Availability','ShiftType','ShiftTemplate','ShiftInstance','ShiftAssignment','AuditLog','SwapRequest','Notification','RequiredAction','Booking','Product','AssistantManagerTaskTemplate','AssistantManagerTaskLog','Counter','NightReport']){
      models[name]=(await import(`../src/models/${name}.ts`)).default;await models[name].sync({withoutForeignKeyConstraints:true});
    }
    // Actual parent FK locks fence inserts absent from an earlier preview.
    const qi=sequelize.getQueryInterface();
    for(const [table,column,target]of [['availabilities','user_id','users'],['availabilities','schedule_week_id','schedule_weeks'],['shift_assignments','shift_instance_id','shift_instances'],['shift_assignments','user_id','users'],['user_shift_roles','user_id','users'],['staff_profiles','user_id','users']]){
      await qi.addConstraint(table,{fields:[column],type:'foreign key',name:`synthetic_${table}_${column}`,references:{table:target,field:'id'}});
    }
    await up({context:qi});
    await (await import('../src/migrations/202612030001-task-automation.ts')).up({context:qi});
    await (await import('../src/migrations/202612030002-task-automation-dashboard.ts')).up({context:qi});
    for(const [id,slug]of [[1,'admin'],[2,'volunteer']])await models.UserType.create({id,slug,name:slug,status:true});
    for(const id of [1,2,3,4]){
      await models.User.create({id,username:'synthetic-staff-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-staff-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id===1?1:2});
      await models.StaffProfile.create({userId:id,active:id!==4,staffType:'long_term',livesInAccom:true});
    }
    const role=await models.ShiftRole.create({name:'Guide',slug:'guide'});
    for(const userId of [1,2,3,4])await models.UserShiftRole.create({userId,shiftRoleId:role.id});
    const page=await models.Page.create({slug:'scheduling',name:'Synthetic scheduling'});
    const module=await models.Module.create({pageId:page.id,slug:'scheduling-swaps',name:'Scheduling swaps'});
    for(const userTypeId of [1,2]){
      await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
      for(const key of ['view','create','update']){
        const [action]=await models.Action.findOrCreate({where:{key},defaults:{name:key}});
        await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:action.id,allowed:true,status:true});
      }
    }
    const week=await models.ScheduleWeek.create({year:2026,isoWeek:53,tz:'Europe/Warsaw',state:'collecting'});
    const type=await models.ShiftType.create({key:'SYNTHETIC',name:'Synthetic shift'});
    const requirement=[{shiftRoleId:role.id,role:'Guide',required:2}];
    const template=await models.ShiftTemplate.create({shiftTypeId:type.id,name:'Synthetic two-guide shift',defaultRoles:requirement});
    const shift=await models.ShiftInstance.create({scheduleWeekId:week.id,shiftTypeId:type.id,shiftTemplateId:template.id,date:'2031-01-01',timeStart:'17:00',timeEnd:'19:00',requiredRoles:requirement});
    const later=await models.ShiftInstance.create({scheduleWeekId:week.id,shiftTypeId:type.id,shiftTemplateId:template.id,date:'2031-01-02',timeStart:'17:00',timeEnd:'19:00',requiredRoles:requirement});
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
    const access=await connect(1),volunteer=await connect(2),partner=await connect(3);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let pause=null;
    app.use(async(req,_res,next)=>{if(pause&&req.method==='POST'&&req.path==='/api/schedules/shift-change-requests'&&req.get('user-agent')==='OmniLodge-MCP/1'){pause.enter();await pause.wait;}next();});
    app.use('/api/schedules',(await import('../src/routes/schedules.ts')).default);
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const base='http://127.0.0.1:'+process.env.PORT,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:300});
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation}=await import('../src/services/mcp/operations.ts');
    const service=await import('../src/services/shiftRequestService.ts');
    const first=await models.ShiftAssignment.create({shiftInstanceId:shift.id,userId:2,roleInShift:'Guide',shiftRoleId:role.id});
    const second=await models.ShiftAssignment.create({shiftInstanceId:later.id,userId:3,roleInShift:'Guide',shiftRoleId:role.id});
    async function prepared(token,user,name,input,key){
      const p=await prepareMcpOperation(token,name,input,key);await approveOwnMcpOperation(p.id,user,true,p.previewHash);return p;
    }
    const create={type:'swap',fromAssignmentId:first.id,toAssignmentId:second.id,requestNote:'Synthetic coverage exchange'};
    const injected=await fetch(base+'/api/schedules/shift-change-requests/review',{method:'POST',headers:{authorization:'Bearer '+session,'content-type':'application/json'},body:JSON.stringify({action:'create',change:create,actorId:2})});
    assert.equal(injected.status,400);assert.equal(await models.SwapRequest.count(),0);
    const beforeCount=await models.AuditLog.count();
    const plan=await service.previewParticipantShiftRequest({action:'create',change:create},2);
    assert.equal(await models.SwapRequest.count(),0);assert.equal(await models.AuditLog.count(),beforeCount);
    assert.equal(await models.Notification.count(),0);assert.equal(plan.change.requesterId,2);
    await assert.rejects(service.previewParticipantShiftRequest({action:'create',change:create},3),error=>error.status===403);
    const p=await prepared(volunteer,2,'schedules.create_change_request',create,'workflow-create-swap');
    const created=await executeMcpOperation(volunteer,p.id);assert.equal(created.status,'succeeded',JSON.stringify(created));
    const requestId=created.result.data.id;assert.equal(created.result.data.status,'pending_partner');
    await executeMcpOperation(volunteer,p.id);assert.equal(await models.SwapRequest.count(),1);
    assert.equal((await first.reload()).userId,2);assert.equal((await second.reload()).userId,3);
    await assert.rejects(prepareMcpOperation(volunteer,'schedules.respond_change_request',{requestId,accept:true},'wrong-participant-response'),error=>error.status===403);
    await assert.rejects(prepareMcpOperation(partner,'schedules.decide_change_request',{requestId,approve:true},'non-manager-decision'),/current role/);
    const response=await prepared(partner,3,'schedules.respond_change_request',{requestId,accept:true,note:'I can cover it'},'workflow-partner-accept');
    const accepted=await executeMcpOperation(partner,response.id);assert.equal(accepted.status,'succeeded',JSON.stringify(accepted));
    assert.equal(accepted.result.data.status,'pending_manager');assert.equal((await first.reload()).userId,2);
    await assert.rejects(service.previewManagerShiftRequest(requestId,2,true),error=>error.status===403);
    const decision=await prepared(access,1,'schedules.decide_change_request',{requestId,approve:true,reason:'Coverage confirmed'},'workflow-manager-approve');
    assert.equal((await first.reload()).userId,2);assert.equal(await models.RequiredAction.count(),0);
    const approved=await executeMcpOperation(access,decision.id);assert.equal(approved.status,'succeeded',JSON.stringify(approved));
    assert.equal((await first.reload()).userId,3);assert.equal((await second.reload()).userId,2);
    assert.equal(first.id,create.fromAssignmentId);assert.equal(await models.ShiftAssignment.count(),2);
    assert.equal(approved.result.data.status,'approved');assert.equal(await models.RequiredAction.count(),1);
    // A changed departure is rejected even when the change happens after refreshed
    // MCP preview but before the fixed normal business endpoint receives it.
    const drop={type:'drop',assignmentId:second.id,requestNote:'Synthetic drop'};
    const stale=await prepared(volunteer,2,'schedules.create_change_request',drop,'workflow-create-stale');
    let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={enter,wait};
    const executing=executeMcpOperation(volunteer,stale.id);await entered;await later.update({timeStart:'18:00'});pause=null;release();
    const refused=await executing;assert.equal(refused.status,'failed');assert.equal(refused.result.status,409);
    assert.equal(await models.SwapRequest.count(),1);
    // A failed transactional audit rolls the reviewed request back, with no
    // in-app notifications dispatched for an uncommitted request.
    const review=await service.previewParticipantShiftRequest({action:'create',change:drop},2);
    const notifications=await models.Notification.count();
    models.AuditLog.addHook('beforeCreate','synthetic-review-audit-failure',()=>{throw new Error('Synthetic audit failure');});
    await assert.rejects(service.createShiftChangeRequest({...drop,requestType:drop.type,requesterId:2},review.expectedSnapshot),/Synthetic audit failure/);
    models.AuditLog.removeHook('beforeCreate','synthetic-review-audit-failure');
    assert.equal(await models.SwapRequest.count(),1);assert.equal(await models.Notification.count(),notifications);
    const newDrop=await prepared(volunteer,2,'schedules.create_change_request',drop,'workflow-drop-create');
    const dropResult=await executeMcpOperation(volunteer,newDrop.id);assert.equal(dropResult.status,'succeeded',JSON.stringify(dropResult));
    const dropId=dropResult.result.data.id;assert.equal(dropResult.result.data.status,'pending_manager');
    const cancel=await prepared(volunteer,2,'schedules.cancel_change_request',{requestId:dropId,note:'Keep my shift'},'workflow-drop-cancel');
    const canceled=await executeMcpOperation(volunteer,cancel.id);assert.equal(canceled.status,'succeeded',JSON.stringify(canceled));
    assert.equal(canceled.result.data.status,'canceled');assert.equal((await second.reload()).userId,2);
    // Takeovers keep the current owner as participant; they never accept for them.
    const takeover=await prepared(partner,3,'schedules.create_change_request',{type:'takeover',assignmentId:second.id},'workflow-takeover-create');
    const takeoverResult=await executeMcpOperation(partner,takeover.id);assert.equal(takeoverResult.status,'succeeded',JSON.stringify(takeoverResult));
    assert.equal(takeoverResult.result.data.partnerId,2);assert.equal(takeoverResult.result.data.status,'pending_partner');
    const decline=await prepared(volunteer,2,'schedules.respond_change_request',{requestId:takeoverResult.result.data.id,accept:false},'workflow-takeover-decline');
    const declined=await executeMcpOperation(volunteer,decline.id);assert.equal(declined.status,'succeeded',JSON.stringify(declined));
    assert.equal(declined.result.data.status,'denied');assert.equal((await second.reload()).userId,2);
    const pending=await service.createShiftChangeRequest({requesterId:2,requestType:'drop',assignmentId:second.id});
    const managerReview=await service.previewManagerShiftRequest(pending.id,1,true);
    await models.StaffProfile.update({active:false},{where:{userId:2}});
    await assert.rejects(service.decideShiftChangeRequest(pending.id,1,true,undefined,managerReview.expectedSnapshot),error=>error.status===409);
    assert.equal((await pending.reload()).status,'pending_manager');
    const deny=await prepared(access,1,'schedules.decide_change_request',{requestId:pending.id,approve:false,reason:'Keep existing coverage'},'workflow-manager-deny');
    const denied=await executeMcpOperation(access,deny.id);assert.equal(denied.status,'succeeded',JSON.stringify(denied));
    assert.equal(denied.result.data.status,'denied');assert.equal((await second.reload()).userId,2);
    await models.StaffProfile.update({active:true},{where:{userId:2}});
    // Complete a takeover and then an approved drop, keeping existing IDs until
    // the explicit drop decision removes exactly that assignment.
    const taking=await service.createShiftChangeRequest({requesterId:3,requestType:'takeover',assignmentId:second.id});
    const takingReview=await service.previewParticipantShiftRequest({action:'respond',requestId:taking.id,accept:true},2);
    await service.respondToShiftChangeRequest(taking.id,2,true,undefined,takingReview.expectedSnapshot);
    const takingDecision=await service.previewManagerShiftRequest(taking.id,1,true);
    await service.decideShiftChangeRequest(taking.id,1,true,undefined,takingDecision.expectedSnapshot);
    assert.equal((await second.reload()).userId,3);
    const dropping=await service.createShiftChangeRequest({requesterId:3,requestType:'drop',assignmentId:second.id});
    const droppingDecision=await service.previewManagerShiftRequest(dropping.id,1,true);
    await service.decideShiftChangeRequest(dropping.id,1,true,undefined,droppingDecision.expectedSnapshot);
    assert.equal(await models.ShiftAssignment.findByPk(second.id),null);assert.equal(await models.ShiftAssignment.count(),1);
    // Full manager/leader/guide handovers move task ownership on the original
    // date. Previewing that decision must not move any assignments or tasks.
    const managerRole=await models.ShiftRole.create({name:'Manager',slug:'manager'});
    const leaderRole=await models.ShiftRole.create({name:'Leader',slug:'leader'});
    for(const userId of [2,3])for(const shiftRoleId of [managerRole.id,leaderRole.id])await models.UserShiftRole.create({userId,shiftRoleId});
    const shiftA=await models.ShiftInstance.create({scheduleWeekId:week.id,shiftTypeId:type.id,date:'2031-02-01',timeStart:'21:00',timeEnd:'02:00'});
    const shiftB=await models.ShiftInstance.create({scheduleWeekId:week.id,shiftTypeId:type.id,date:'2031-02-02',timeStart:'21:00',timeEnd:'02:00'});
    const bundleA=[],bundleB=[];
    for(const [roleInShift,shiftRoleId]of [['Manager',managerRole.id],['Leader',leaderRole.id],['Guide',role.id]]){
      bundleA.push(await models.ShiftAssignment.create({shiftInstanceId:shiftA.id,userId:2,roleInShift,shiftRoleId}));
      bundleB.push(await models.ShiftAssignment.create({shiftInstanceId:shiftB.id,userId:3,roleInShift,shiftRoleId}));
    }
    const taskTemplate=await models.AssistantManagerTaskTemplate.create({name:'Synthetic original-date task'});
    const task=await models.AssistantManagerTaskLog.create({templateId:taskTemplate.id,userId:2,taskDate:shiftA.date,status:'pending',meta:{shiftAssignmentId:bundleA[0].id,shiftInstanceId:shiftA.id}});
    const bundled={type:'swap',fromAssignmentId:bundleA[0].id,toAssignmentId:bundleB[0].id,roles:['manager','leader','guide']};
    const bundleReview=await service.previewParticipantShiftRequest({action:'create',change:bundled},2);
    assert.equal(bundleReview.change.assignmentSnapshot.roleBundle.taskPolicy,'reassign_to_new_manager');
    assert.equal(bundleReview.change.assignmentSnapshot.roleBundle.salaryPolicy,'no_split');
    const bundle=await service.createShiftChangeRequest({...bundled,requestType:'swap',requesterId:2},bundleReview.expectedSnapshot);
    await service.respondToShiftChangeRequest(bundle.id,3,true);
    const reviewDecision=await service.previewManagerShiftRequest(bundle.id,1,true);
    assert.equal((await task.reload()).userId,2);assert.equal((await bundleA[0].reload()).userId,2);
    await service.decideShiftChangeRequest(bundle.id,1,true,undefined,reviewDecision.expectedSnapshot);
    for(const assignment of bundleA)assert.equal((await assignment.reload()).userId,3);
    for(const assignment of bundleB)assert.equal((await assignment.reload()).userId,2);
    assert.equal((await task.reload()).userId,3);assert.equal(task.taskDate,'2031-02-01');
    assert.equal(task.meta.scheduleSwapReassignment.requestId,bundle.id);
    // Stale status and invalid manager bundles cannot change a different request.
    const cancelable=await service.createShiftChangeRequest({requesterId:2,requestType:'drop',assignmentId:bundleB[0].id});
    const cancelReview=await service.previewParticipantShiftRequest({action:'cancel',requestId:cancelable.id},2);
    await service.decideShiftChangeRequest(cancelable.id,1,false);
    await assert.rejects(service.cancelShiftChangeRequest(cancelable.id,2,undefined,cancelReview.expectedSnapshot));
    assert.equal((await cancelable.reload()).status,'denied');
    await assert.rejects(service.previewParticipantShiftRequest({action:'create',change:{...bundled,fromAssignmentId:bundleB[0].id,toAssignmentId:bundleA[0].id,roles:['manager','guide']}},2),error=>error.status===400);
    const updateAction=await models.Action.findOne({where:{key:'update'}});
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:module.id,actionId:updateAction.id}});
    await assert.rejects(prepareMcpOperation(volunteer,'schedules.cancel_change_request',{requestId:pending.id},'workflow-revoked-module'),/module permission/);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_staff_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
