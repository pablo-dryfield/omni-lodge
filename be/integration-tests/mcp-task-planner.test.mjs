import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as taskUp} from '../src/migrations/202612030001-task-automation.ts';
import {up as dashboardUp} from '../src/migrations/202612030002-task-automation-dashboard.ts';

test('Task Planner MCP reads preserve stationary pagination, audience, reassignment permissions and business history',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_tasks_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    const names=['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','RolePagePermission','RoleModulePermission','ConfigValue','Product','ProductType','Guest','Booking','ScheduleWeek','ShiftInstance','ShiftAssignment','AssistantManagerTaskTemplate','AssistantManagerTaskAssignment','AssistantManagerTaskLog','NightReport'];
    for(const name of names){const model=(await import(`../src/models/${name}.ts`)).default;models[name]=model;
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    const qi=sequelize.getQueryInterface();await up({context:qi});await taskUp({context:qi});await dashboardUp({context:qi});
    for(const [id,slug]of [[1,'admin'],[2,'manager'],[3,'assistant-manager'],[4,'volunteer'],[5,'partner'],[6,'owner']]){
      await models.UserType.create({id,slug,name:slug,status:true});await models.User.create({id,username:'synthetic-task-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-task-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({name:'Task Planner',slug:'assistant-manager-tasks'}),module=await models.Module.create({name:'Task management',slug:'am-task-management',pageId:page.id});
    const view=await models.Action.create({name:'View',key:'view'}),update=await models.Action.create({name:'Update',key:'update'});
    for(const userTypeId of [1,2,3,4,5,6]){await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:view.id,allowed:true,status:true});if(userTypeId!==2)await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:update.id,allowed:true,status:true});}
    await models.UserTypeProductType.create({userTypeId:6,productTypeId:700});
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()],['TASK_AUTOMATION_RULES','[]']])await models.ConfigValue.create({key,value});
    const product=await models.Product.create({name:'Synthetic crawl',price:120,productTypeId:700,createdBy:1});
    const booking=await models.Booking.create({platform:'getyourguide',platformBookingId:'SYN-TASK-BOOKING',guestFirstName:'Synthetic',guestLastName:'Customer',guestEmail:'synthetic-customer@example.invalid',guestPhone:'+48100000000',productId:product.id,experienceDate:'2026-12-30',partySizeTotal:2,status:'confirmed',paymentStatus:'paid'});
    const template=await models.AssistantManagerTaskTemplate.create({name:'Synthetic saved template',scheduleConfig:{requireShift:false},createdBy:1});
    for(const [userId,isActive]of [[2,true],[3,false]])await models.AssistantManagerTaskAssignment.create({templateId:template.id,targetScope:'user',userId,isActive,createdBy:1});
    await sequelize.query(`INSERT INTO task_automation_items(rule_id,kind,subject_key,booking_id,title,task_date,product_id,template_id,status,owner_id,meta)
      SELECT 'retained-rule','booking_review','synthetic-'||n,:booking,'Synthetic follow-up '||n,'2026-12-31',:product,:template,
      CASE WHEN n%5=0 THEN 'completed' ELSE 'pending' END,CASE WHEN n%3=0 THEN 3 WHEN n%3=1 THEN NULL ELSE 2 END,
      CASE WHEN n=0 THEN '{"managerOwnerId":3,"managerTaskDate":"2026-12-31","sourceTaskDate":"2026-12-30"}'::jsonb ELSE '{}'::jsonb END
      FROM generate_series(0,54) AS n`,{replacements:{booking:booking.id,product:product.id,template:template.id}});
    await sequelize.query(`INSERT INTO task_automation_items(rule_id,kind,subject_key,title,task_date,owner_id,meta) VALUES('retained-rule','staff_followup','outside-range','Outside selected range','2026-11-01',2,'{}')`);
    const snapshot=async()=>JSON.stringify({tasks:(await sequelize.query('SELECT * FROM task_automation_items ORDER BY id'))[0],queue:(await sequelize.query('SELECT * FROM task_automation_queue ORDER BY kind,entity_id'))[0],assignments:await models.AssistantManagerTaskAssignment.findAll({order:[['id','ASC']],raw:true}),logs:await models.AssistantManagerTaskLog.findAll({order:[['id','ASC']],raw:true})});const before=await snapshot();
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic task reader',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-task-reader'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens=[];for(let i=1;i<=6;i++)tokens.push(await connect(i));
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/assistantManagerTasks',(await import('../src/routes/assistantManagerTaskRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const range={from:'2026-12-31',to:'2026-12-31'};
    const all=await readCapability(tokens[0],'tasks.stationary',range);assert.equal(all.data.tasks.length,50);assert.equal(all.data.pageSize,50);assert.equal(all.data.configuration.length,0);assert.equal(all.data.counts.reduce((sum,c)=>sum+Number(c.count),0),55);
    const next=await readCapability(tokens[0],'tasks.stationary',{...range,page:1});assert.equal(next.data.tasks.length,5);assert.equal(next.data.counts.reduce((sum,c)=>sum+Number(c.count),0),55);assert.equal(next.data.page,1);
    const managed=await readCapability(tokens[1],'tasks.stationary',range);assert.equal(managed.data.configuration,null);assert.equal(managed.data.canManage,true);
    const assistant=await readCapability(tokens[2],'tasks.stationary',range);assert.equal(assistant.data.tasks.length,37);assert.equal(assistant.data.counts.reduce((sum,c)=>sum+Number(c.count),0),37);assert.equal(assistant.data.canManage,false);assert.equal(assistant.data.configuration,null);assert.equal(assistant.data.diagnostics.length,0);assert.ok(assistant.data.tasks.every(t=>t.owner_id===3||t.owner_id===null));
    const assignments=await readCapability(tokens[1],'tasks.assignments',{templateId:Number(template.id)});assert.equal(assignments.data[0].data.length,2);assert.deepEqual(assignments.data[0].data.map(a=>a.isActive),[true,false]);
    await assert.rejects(readCapability(tokens[2],'tasks.assignments',{templateId:Number(template.id)}),/role|permission/);
    await assert.rejects(readCapability(tokens[1],'tasks.stationary_reassignment_options',{taskId:1}),/module permission/);
    await models.RoleModulePermission.create({userTypeId:2,moduleId:module.id,actionId:update.id,allowed:true,status:true});
    const options=await readCapability(tokens[1],'tasks.stationary_reassignment_options',{taskId:1});assert.equal(options.data.ownerMode,'person');assert.equal(options.data.userId,3);assert.equal(options.data.taskDate,'2026-12-31');assert.equal(options.data.sourceDate,'2026-12-30');assert.ok(options.data.users.some(u=>u.value==='3'));assert.ok(options.data.expectedUpdatedAt);
    for(const token of tokens.slice(3))await assert.rejects(readCapability(token,'tasks.stationary',range),/role|authorize|permission/);
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:2,pageId:page.id}});await assert.rejects(readCapability(tokens[1],'tasks.stationary',range),/page permission/);
    await models.RolePagePermission.update({canView:true},{where:{userTypeId:2,pageId:page.id}});await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:module.id,actionId:view.id}});await assert.rejects(readCapability(tokens[1],'tasks.stationary',range),/module permission/);
    assert.equal(await snapshot(),before);assert.equal(Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_operations'))[0][0].count),0);
  }finally{
    if(server)await new Promise(resolve=>server.close(resolve));if(sequelize)await sequelize.close();await admin.query('SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname=$1 AND pid<>pg_backend_pid()',[database]);await admin.query(`DROP DATABASE IF EXISTS "${database}"`);await admin.end();
  }
});
