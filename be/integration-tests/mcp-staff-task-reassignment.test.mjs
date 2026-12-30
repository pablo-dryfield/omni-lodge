import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';
import {up as taskUp} from '../src/migrations/202612030001-task-automation.ts';
import {up as dashboardUp} from '../src/migrations/202612030002-task-automation-dashboard.ts';

test('reviewed staff follow-up reassignment preserves evidence, source guards and atomic recovery without notifications',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_staff_move_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','RolePagePermission','RoleModulePermission','ConfigValue','Product','ProductType','Guest','Booking','ScheduleWeek','ShiftInstance','ShiftAssignment','AssistantManagerTaskTemplate','AssistantManagerTaskAssignment','AssistantManagerTaskLog','NightReport','AuditLog']){
      const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    const qi=sequelize.getQueryInterface();await up({context:qi});await receiptUp({context:qi});await taskUp({context:qi});await dashboardUp({context:qi});
    await sequelize.query('ALTER TABLE am_task_logs ADD CONSTRAINT synthetic_log_user_fk FOREIGN KEY(user_id) REFERENCES users(id), ADD CONSTRAINT synthetic_log_template_fk FOREIGN KEY(template_id) REFERENCES am_task_templates(id)');
    const {readConfigValueSnapshot}=await import('../src/services/configService.ts');
    await sequelize.transaction(async transaction=>{const fallback=await readConfigValueSnapshot('SCHED_TZ',transaction);assert.equal(fallback.source.stored,false);assert.equal(typeof fallback.value,'string');await assert.rejects(readConfigValueSnapshot('GOOGLE_REFRESH_TOKEN',transaction),error=>error.status===403);});
    for(const [id,slug]of [[1,'admin'],[2,'manager'],[3,'assistant-manager'],[4,'volunteer'],[5,'partner'],[6,'owner']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-staff-move-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-staff-move-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await models.User.create({id:7,username:'synthetic-arrival',firstName:'Synthetic',lastName:'Arrival',email:'synthetic-arrival@example.invalid',password:randomBytes(32).toString('base64url'),status:true,approved:true,approvedAt:new Date('2026-12-01T10:00:00Z'),arrivalDate:'2026-12-30',userTypeId:4});
    await models.StaffProfile.create({userId:7,staffType:'volunteer',active:true,livesInAccom:false});
    const page=await models.Page.create({name:'Task Planner',slug:'assistant-manager-tasks'}),module=await models.Module.create({name:'Task management',slug:'am-task-management',pageId:page.id});
    const view=await models.Action.create({name:'View',key:'view'}),update=await models.Action.create({name:'Update',key:'update'});
    for(const userTypeId of [1,2,3,4,5,6]){await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});for(const actionId of [view.id,update.id])await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId,allowed:true,status:true});}
    await models.UserTypeProductType.create({userTypeId:6,productTypeId:700});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()],['SCHED_TZ','Europe/Warsaw']])await models.ConfigValue.create({key,value});
    const templates=[];for(const name of ['Synthetic arrival follow-up','Synthetic second follow-up'])templates.push(await models.AssistantManagerTaskTemplate.create({name,scheduleConfig:{requireShift:false,points:3},createdBy:1}));
    const rule={id:'synthetic-arrival-rule',name:'Synthetic arrival tasks',enabled:true,kind:'staff_approval',startDate:'2026-12-01',platforms:[],productIds:[],staffTypes:['volunteer'],offsetDays:3,shiftTemplateIds:[99],shiftRoleSlugs:['manager'],instructions:'Synthetic internal follow-up',dateAnchor:'arrival',taskTemplates:templates.map(t=>({templateId:Number(t.id),titleSuffix:'Follow-up'}))};
    await models.ConfigValue.create({key:'TASK_AUTOMATION_RULES',value:JSON.stringify([rule])});
    await sequelize.query("UPDATE task_automation_approvals SET staff_type='volunteer' WHERE user_id=7");
    const [approval]=(await sequelize.query('SELECT * FROM task_automation_approvals WHERE user_id=7 ORDER BY approved_at DESC,id DESC LIMIT 1'))[0];assert.ok(approval);
    const tasks=[];for(const template of templates){const [rows]=await sequelize.query(`INSERT INTO task_automation_items(rule_id,kind,subject_key,subject_user_id,title,task_date,template_id,meta)
      VALUES(:rule,'staff_approval',:subject,7,:title,'2027-01-02',:template,CAST(:meta AS jsonb)) RETURNING *`,{replacements:{rule:rule.id,subject:`synthetic-7-${approval.id}-${template.id}`,template:template.id,title:`Synthetic Arrival — ${template.name}`,meta:JSON.stringify({approvalEventId:approval.id,sourceTemplateId:template.id,sourceTaskDate:'2027-01-02'})}});tasks.push(rows[0]);}
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic staff task writer',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-staff-task-writer'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId,scopes=['app:read','app:write']){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens=[];for(let i=1;i<=6;i++)tokens.push(await connect(i));const readOnly=await connect(1,['app:read']);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let loseResponse=false,raceProfile=false;
    app.use(async(req,res,next)=>{try{
      if(req.method==='PATCH'&&req.path.startsWith('/api/assistantManagerTasks/automations/tasks/')&&req.get('user-agent')==='OmniLodge-MCP/1'){
        if(raceProfile){raceProfile=false;await models.StaffProfile.update({livesInAccom:true},{where:{userId:7}});}
        if(loseResponse){const send=res.json.bind(res);res.json=data=>{if(res.statusCode!==200)return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after task commit'});};}
      }next();
    }catch(error){next(error);}});
    app.use('/api/assistantManagerTasks',(await import('../src/routes/assistantManagerTaskRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const cap='tasks.reassign_staff_followup',input={taskId:Number(tasks[0].id),userId:3,taskDate:'2027-01-03',reason:'Synthetic planned person and date change'};
    const count=async(table,where='')=>Number((await sequelize.query(`SELECT count(*)::int AS count FROM ${table}${where}`))[0][0].count);
    for(const token of [readOnly,...tokens.slice(2)])await assert.rejects(prepareMcpOperation(token,cap,input,randomUUID()),/scope|allow|role|authorize|permission/);
    await models.ConfigValue.destroy({where:{key:'SCHED_TZ'}});
    await assert.rejects(prepareMcpOperation(tokens[0],cap,input,'staff-task-missing-saved-timezone'),error=>error.status===409);assert.equal(await count('am_task_logs'),0);assert.equal(await count('mcp_business_receipts'),0);
    await models.ConfigValue.create({key:'SCHED_TZ',value:'Europe/Warsaw'});
    const prepared=await prepareMcpOperation(tokens[0],cap,input,'staff-task-first');assert.equal(await count('am_task_logs'),0);assert.equal(await count('mcp_business_receipts'),0);
    assert.equal(prepared.before.sourcePerson.name,'Synthetic Arrival');
    await assert.rejects(executeMcpOperation(tokens[0],prepared.id),/approv/i);await approveOwnMcpOperation(prepared.id,1,true,prepared.previewHash);
    const first=await executeMcpOperation(tokens[0],prepared.id);assert.equal(first.status,'succeeded',JSON.stringify(first));const logId=first.result.data.task.taskLogId;assert.ok(logId);assert.equal(first.result.data.task.dashboard.userId,3);assert.equal(first.result.data.task.dashboard.taskDate,'2027-01-03');
    assert.equal(await count('mcp_business_receipts'),1);assert.equal(await count('am_task_logs'),1);await executeMcpOperation(tokens[0],prepared.id);assert.equal(await count('am_task_logs'),1);
    await assert.rejects(prepareMcpOperation(tokens[0],cap,{...input,reason:'Synthetic duplicate responsibility'},'staff-task-semantic-noop'),error=>error.status===409);assert.equal(await count('mcp_business_receipts'),1);
    const log=await models.AssistantManagerTaskLog.findByPk(logId);const evidence={id:'synthetic-evidence',type:'image',fileName:'synthetic.jpg',storagePath:'private/synthetic.jpg'};await log.update({meta:{...log.meta,evidenceItems:[evidence],points:3}});
    const moved=await prepareMcpOperation(tokens[0],cap,{...input,userId:2,taskDate:'2027-01-04',reason:'Synthetic second responsibility change'},'staff-task-lost-response');
    assert.equal(moved.before.dashboard.evidenceCount,1);assert.equal(JSON.stringify(moved).includes('private/synthetic.jpg'),false);
    await approveOwnMcpOperation(moved.id,1,true,moved.previewHash);loseResponse=true;const uncertain=await executeMcpOperation(tokens[0],moved.id);loseResponse=false;assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));
    const recovered=await recoverMcpOperation(tokens[0],moved.id);assert.equal(recovered.status,'succeeded');assert.equal(recovered.result.data.task.dashboard.userId,2);assert.equal(recovered.result.data.task.taskLogId,logId);
    await log.reload();assert.deepEqual(log.meta.evidenceItems,[evidence]);assert.equal(log.meta.points,3);assert.equal(log.taskDate,'2027-01-04');await executeMcpOperation(tokens[0],moved.id);assert.equal(await count('mcp_business_receipts'),2);
    const auditCount=await count('audit_logs'," WHERE action='task-automation.reschedule'");assert.equal(auditCount,2);
    const stale=await prepareMcpOperation(tokens[0],cap,{...input,taskDate:'2027-01-05',reason:'Synthetic guarded change'},'staff-task-source-race');await approveOwnMcpOperation(stale.id,1,true,stale.previewHash);raceProfile=true;
    const conflict=await executeMcpOperation(tokens[0],stale.id);assert.equal(conflict.status,'failed',JSON.stringify(conflict));assert.equal(conflict.result.status,409);await log.reload();assert.equal(log.taskDate,'2027-01-04');assert.equal(await count('mcp_business_receipts'),2);assert.equal(await count('audit_logs'," WHERE action='task-automation.reschedule'"),auditCount);
    const revoked=await prepareMcpOperation(tokens[0],cap,{...input,taskDate:'2027-01-06',reason:'Synthetic current permission check'},'staff-task-permission-change');await approveOwnMcpOperation(revoked.id,1,true,revoked.previewHash);
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:module.id,actionId:update.id}});await assert.rejects(executeMcpOperation(tokens[0],revoked.id),/module permission/);await models.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:module.id,actionId:update.id}});
    await sequelize.query(`CREATE FUNCTION refuse_staff_task_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability='tasks.reassign_staff_followup' THEN RAISE EXCEPTION 'synthetic receipt persistence failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_staff_task_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_staff_task_receipt()`);
    const snapshot=async()=>JSON.stringify({task:(await sequelize.query('SELECT * FROM task_automation_items WHERE id=:id',{replacements:{id:tasks[1].id}}))[0],logs:await models.AssistantManagerTaskLog.findAll({order:[['id','ASC']],raw:true}),audit:await count('audit_logs'," WHERE action='task-automation.reschedule'")});const before=await snapshot();
    const rollback=await prepareMcpOperation(tokens[0],cap,{...input,taskId:Number(tasks[1].id),reason:'Synthetic receipt rollback check'},'staff-task-rollback');await approveOwnMcpOperation(rollback.id,1,true,rollback.previewHash);const failed=await executeMcpOperation(tokens[0],rollback.id);assert.equal(failed.status,'unknown',JSON.stringify(failed));assert.equal(await snapshot(),before);assert.equal(await count('mcp_business_receipts'),2);
    const unresolved=await recoverMcpOperation(tokens[0],rollback.id);assert.equal(unresolved.status,'unknown');assert.equal(await snapshot(),before);
    await sequelize.query('DROP TRIGGER refuse_staff_task_receipt ON mcp_business_receipts; DROP FUNCTION refuse_staff_task_receipt()');
    const fenced=await prepareMcpOperation(tokens[0],cap,{...input,taskDate:'2027-01-07',reason:'Synthetic source lock verification'},'staff-task-source-fences');await approveOwnMcpOperation(fenced.id,1,true,fenced.previewHash);
    const blocker=new pg.Client({...localPgOptions(),database}),probe=new pg.Client({...localPgOptions(),database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[0],fenced.id);
      const deadline=Date.now()+5000;let waiting=false;
      while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}
      assert.equal(waiting,true,'The API should reach its receipt while retaining source locks.');
      await probe.query("SET lock_timeout='200ms'");
      for(const sql of [
        'UPDATE users SET "lastName"=\'Blocked source change\' WHERE id=7',
        'UPDATE users SET "lastName"=\'Blocked target change\' WHERE id=3',
        'UPDATE staff_profiles SET active=false WHERE user_id=7',
        `UPDATE am_task_templates SET is_active=false WHERE id=${templates[0].id}`,
        `UPDATE task_automation_approvals SET staff_type='long_term' WHERE id=${approval.id}`,
        "UPDATE config_values SET value='[]' WHERE key='TASK_AUTOMATION_RULES'",
        "UPDATE config_values SET value='Europe/London' WHERE key='SCHED_TZ'",
        `UPDATE task_automation_items SET task_date='2027-01-08' WHERE id=${tasks[0].id}`,
        `UPDATE am_task_logs SET meta='{}' WHERE id=${logId}`,
      ])await assert.rejects(probe.query(sql),error=>error.code==='55P03');
      // Real FK checks must remain compatible with shared parent snapshots.
      await probe.query('BEGIN');await probe.query(`INSERT INTO am_task_logs(template_id,user_id,task_date,status,meta,created_at,updated_at) VALUES($1,3,'2027-01-08','pending','{"automationItemId":"synthetic-fk-probe"}',NOW(),NOW())`,[templates[0].id]);await probe.query('ROLLBACK');
      const started=Date.now(),during=await recoverMcpOperation(tokens[0],fenced.id);assert.ok(Date.now()-started<3000);assert.ok(['running','unknown'].includes(during.status));assert.equal(await count('mcp_business_receipts'),2);
      await blocker.query('COMMIT');const committed=await inFlight;assert.equal(committed.status,'succeeded',JSON.stringify(committed));assert.equal(committed.result.data.task.taskDate,'2027-01-07');assert.equal(await count('mcp_business_receipts'),3);
    }finally{await blocker.query('ROLLBACK');await probe.query('ROLLBACK');await blocker.end();await probe.end();if(inFlight)await inFlight.catch(()=>{});}
    await log.reload();await log.update({status:'completed',completedAt:new Date()});
    await assert.rejects(prepareMcpOperation(tokens[0],cap,{...input,userId:2,taskDate:'2027-01-08',reason:'Synthetic completed evidence refusal'},'staff-task-completed-refused'),error=>error.status===409);await log.update({status:'pending',completedAt:null});
    await sequelize.query("UPDATE task_automation_items SET kind='booking_review' WHERE id=:id",{replacements:{id:tasks[1].id}});
    await assert.rejects(prepareMcpOperation(tokens[0],cap,{...input,taskId:Number(tasks[1].id),reason:'Synthetic booking task refusal'},'staff-task-booking-refused'),error=>error.status===409);
    await sequelize.query("UPDATE task_automation_items SET kind='staff_approval' WHERE id=:id",{replacements:{id:tasks[1].id}});assert.equal(await count('mcp_business_receipts'),3);await log.reload();assert.deepEqual(log.meta.evidenceItems,[evidence]);assert.equal(log.meta.points,3);
    await sequelize.query("UPDATE task_automation_items SET meta=meta || '{\"sourceTaskDate\":\"2027-01-10\"}'::jsonb WHERE id=:id",{replacements:{id:tasks[1].id}});
    await assert.rejects(prepareMcpOperation(tokens[0],cap,{...input,taskId:Number(tasks[1].id),taskDate:'2027-01-02',reason:'Synthetic inconsistent date refusal'},'staff-task-source-date-refused'),error=>error.status===409);assert.equal(await count('mcp_business_receipts'),3);
    await log.update({status:'missed'});const ownerOnly=await prepareMcpOperation(tokens[0],cap,{...input,userId:2,taskDate:'2027-01-07',reason:'Synthetic owner-only missed-task change'},'staff-task-owner-only');
    assert.equal(ownerOnly.before.dashboard.status,'missed');assert.ok(ownerOnly.effects.some(effect=>effect.includes('keeps its existing source/manual policy')));await approveOwnMcpOperation(ownerOnly.id,1,true,ownerOnly.previewHash);
    const assigned=await executeMcpOperation(tokens[0],ownerOnly.id);assert.equal(assigned.status,'succeeded',JSON.stringify(assigned));assert.equal(assigned.result.data.task.dashboard.status,'missed');assert.equal(assigned.result.data.task.dashboard.userId,2);assert.equal(assigned.result.data.task.taskDate,'2027-01-07');assert.equal(await count('mcp_business_receipts'),4);await log.reload();assert.deepEqual(log.meta.evidenceItems,[evidence]);assert.equal(log.meta.points,3);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
