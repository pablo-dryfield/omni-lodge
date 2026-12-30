import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';

test('real scheduling API binds own availability to the connected person and lookup never creates a week',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_scheduling_'+randomBytes(6).toString('hex');let sequelize,server;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','RolePagePermission','RoleModulePermission','ConfigValue','ScheduleWeek','Availability']){
      models[name]=(await import(`../src/models/${name}.ts`)).default;await models[name].sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});
    for(const [id,slug]of [[1,'admin'],[2,'volunteer']]){
      await models.UserType.create({id,slug,name:slug,status:true});
      await models.User.create({id,username:'synthetic-schedule-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-schedule-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    const page=await models.Page.create({slug:'scheduling',name:'Synthetic scheduling'}),action=await models.Action.create({key:'view',name:'View'});
    for(const userTypeId of [1,2])await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    for(const slug of ['scheduling-builder','scheduling-availability','scheduling-swaps','scheduling-history']){
      const module=await models.Module.create({pageId:page.id,slug,name:slug,status:true});
      for(const userTypeId of [1,2])await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:action.id,allowed:true,status:true});
    }
    const week=await models.ScheduleWeek.create({year:2026,isoWeek:53,tz:'Europe/Warsaw',state:'collecting'});
    await models.Availability.bulkCreate([{userId:1,scheduleWeekId:week.id,day:'2026-12-31',notes:'Manager-only availability'},
      {userId:2,scheduleWeekId:week.id,day:'2026-12-31',notes:'Own volunteer availability'}]);
    for(const [key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()]])await models.ConfigValue.create({key,value});
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic scheduling API',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-schedule'],token_endpoint_auth_method:'none'});
    const resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId){
      const verifier=randomBytes(32).toString('base64url');let redirect;
      await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:['app:read']},{setHeader(){},redirect(url){redirect=url;}});
      const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);
      return (await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;
    }
    const manager=await connect(1),volunteer=await connect(2);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');
    const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use('/api/schedules',(await import('../src/routes/schedules.ts')).default);
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const {readCapability,getCapability,parseCapabilityInput}=await import('../src/services/mcp/capabilities.ts');
    const own=await readCapability(volunteer,'schedules.my_availability',{weekId:week.id});
    assert.equal(own.data.length,1);assert.equal(own.data[0].userId,2);assert.equal(own.data[0].notes,'Own volunteer availability');
    assert.throws(()=>parseCapabilityInput(getCapability('schedules.my_availability'),{weekId:week.id,userId:1}),/Invalid capability input/);
    await assert.rejects(readCapability(volunteer,'schedules.availability',{weekId:week.id}),/current role/);
    assert.equal((await readCapability(manager,'schedules.availability',{weekId:week.id})).data.length,2);
    const found=await readCapability(manager,'schedules.lookup_week',{week:'2026-W53'});assert.equal(found.data.week.id,week.id);assert.equal(found.data.created,false);
    await assert.rejects(readCapability(manager,'schedules.lookup_week',{week:'2027-W01'}),error=>error.status===404);
    assert.equal(await models.ScheduleWeek.count(),1);assert.equal(await models.Availability.count(),2);
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2}});
    await assert.rejects(readCapability(volunteer,'schedules.my_availability',{weekId:week.id}),/module permission/);
    const [operations]=await sequelize.query('SELECT count(*)::int AS count FROM mcp_operations');assert.equal(operations[0].count,0);
  }finally{
    if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_scheduling_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
