import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import {localPgOptions} from './local-pg.mjs';
import {InvalidTokenError} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptsUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';
import {up as attemptsUp,down as attemptsDown} from '../src/migrations/202612310001-mcp-provider-attempts.ts';

test('native Meta execution binds one approved attempt and recovers sealed business outcomes without repeating the provider effect',async()=>{
  const admin=new pg.Client(localPgOptions());await admin.connect();const database='codex_mcp_meta_actions_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models={};async function sync(name,model){model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});models[name]=model;}
    for(const name of ['User','UserType','ShiftRole','UserShiftRole','StaffProfile','UserTypeProductType','Page','Module','Action','ModuleAction','RolePagePermission','RoleModulePermission','ConfigValue','AuditLog'])await sync(name,(await import(`../src/models/${name}.ts`)).default);
    const metaModels=await import('../src/models/MetaApi.ts');for(const model of metaModels.metaApiModels)await sync(model.name,model);
    await up({context:sequelize.getQueryInterface()});await receiptsUp({context:sequelize.getQueryInterface()});await attemptsUp({context:sequelize.getQueryInterface()});
    for(const[id,slug]of [[1,'admin'],[2,'owner'],[3,'manager'],[4,'partner'],[5,'administrator']]){
      await models.UserType.create({id,slug,name:'Synthetic '+id,status:true});await models.User.create({id,username:'synthetic-meta-action-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-meta-action-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await sequelize.query('ALTER TABLE user_type_product_types ADD CONSTRAINT fixture_meta_scope_fk FOREIGN KEY(user_type_id) REFERENCES "userTypes"(id) ON DELETE RESTRICT');
    await sequelize.query('ALTER TABLE audit_logs ADD CONSTRAINT fixture_meta_audit_actor_fk FOREIGN KEY(actor_id) REFERENCES users(id) ON DELETE RESTRICT');
    const page=await models.Page.create({name:'Social Media',slug:'social-media'}),module=await models.Module.create({name:'Meta API control',slug:'meta-api-control',pageId:page.id});
    const actions=[];for(const key of ['view','create','update']){const action=await models.Action.create({name:key,key});actions.push(action);await models.ModuleAction.create({moduleId:module.id,actionId:action.id,enabled:true});}
    for(const userTypeId of [1,2,3,4,5]){await models.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});for(const action of actions)await models.RoleModulePermission.create({userTypeId,moduleId:module.id,actionId:action.id,allowed:true,status:true});}
    const root='11111',secret='SYNTHETIC-PRIVATE-META-TOKEN-0123456789',appSecret='0123456789abcdef0123456789abcdef';
    for(const[key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()],['META_API_WRITES_ENABLED','true'],['META_API_APP_ID','33333'],['META_API_PAGE_ID',root],['META_API_ALLOWED_ASSETS',JSON.stringify([root])]])await models.ConfigValue.create({key,value});
    const {encryptSecret}=await import('../src/services/configEncryptionService.ts');
    for(const[key,value]of [['META_API_PAGE_ACCESS_TOKEN',secret],['META_API_APP_SECRET',appSecret]]){const encrypted=encryptSecret(value);await models.ConfigValue.create({key,value:null,encryptedValue:encrypted.encryptedValue,encryptionIv:encrypted.iv,encryptionTag:encrypted.tag});}
    await models.MetaApiState.create({id:'credential:page',data:{valid:true,fingerprint:createHash('sha256').update(secret).digest('hex'),scopes:['pages_read_engagement','pages_manage_posts'],permissionsVerified:true,expiresAt:new Date(Date.now()+86400000).toISOString()}});
    const config=await import('../src/services/configService.ts'),native=await import('../src/services/metaApiControlService.ts');
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic Meta actions',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-meta-actions'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId,scopes=['app:read','app:write']){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens={};for(const id of [1,2,3,4,5])tokens[id]=await connect(id);const readOnly=await connect(1,['app:read']);
    const {runInRequestContext}=await import('../src/services/requestContextService.ts');const app=express();app.use(express.json());app.use(cookieParser());app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    let loseResponse=false,race,providerFetches=0,mode='success',beforeProviderReply;
    app.use(async(req,res,next)=>{try{if(req.method==='POST'&&['/execute','/prepare'].some(s=>req.path.endsWith(s))&&req.get('user-agent')==='OmniLodge-MCP/1'){
      if(race){const change=race;race=undefined;await change(req);}
      if(loseResponse){const send=res.json.bind(res);res.json=data=>{if(![200,201].includes(res.statusCode))return send(data);res.status(500);return send({message:'Synthetic acknowledgement lost after native Meta completion'});};}
    }next();}catch(error){next(error);}});
    app.use('/api/meta-api',(await import('../src/routes/metaApiRoutes.ts')).metaApiRoutes);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    originalFetch=globalThis.fetch;globalThis.fetch=async(input,...args)=>{const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
      if(['127.0.0.1','localhost','[::1]'].includes(url.hostname))return originalFetch(input,...args);
      assert.equal(url.hostname,'graph.facebook.com');assert.equal(url.pathname.endsWith('/'+root+'/feed'),true);providerFetches++;
      if(beforeProviderReply){const run=beforeProviderReply;beforeProviderReply=undefined;await run();}
      if(mode==='throw')throw new Error('Synthetic provider transport interruption');
      if(mode==='reject')return new Response(JSON.stringify({error:{code:100,message:'Synthetic provider rejection'}}),{status:400});
      if(mode==='uncertain')return new Response(JSON.stringify({error:{code:2,message:'Synthetic provider uncertainty'}}),{status:503});
      return new Response(JSON.stringify({id:root+'_'+String(70000+providerFetches),message:'Synthetic result '+secret,access_token:secret,stream_key:'PRIVATE-STREAM'}),{status:200});
    };
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,getMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const name='meta.execute_operation',reason='Synthetic explicitly reviewed native action';
    const request=()=>({feature:'pages',credential:'page',method:'POST',path:root+'/feed',assetId:root,query:{},body:{message:'Synthetic isolated operation '+randomUUID()},reason,presetId:'publish-post'});
    const preparedNative=async(userId=1)=>native.prepareMetaOperation(request(),userId);
    const prepare=async(saved,token=tokens[1],key=randomUUID())=>prepareMcpOperation(token,name,{operationId:saved.id,digest:saved.digest,reason},key);
    async function approved(saved,token=tokens[1],userId=1){const op=await prepare(saved,token);await approveOwnMcpOperation(op.id,userId,true,op.previewHash);return op;}
    const count=async table=>Number((await sequelize.query(`SELECT count(*)::int AS n FROM ${table}`))[0][0].n);
    // Both native preparation paths are pure until their separate application
    // approval commits one stable draft, native audit and recovery receipt.
    for(const workflow of [false,true]){
      const requestData=request(),data=workflow?{workflow:{feature:'pages',workflowId:'publish-post',assetId:root,values:{message:requestData.body.message},reason}}:{request:requestData};
      const input={draftId:randomUUID(),...data},cap=workflow?'meta.prepare_workflow':'meta.prepare_operation',read=workflow?'meta.workflow_preview':'meta.preparation_preview';
      const rows=await models.MetaApiOperation.count(),audits=await models.AuditLog.count(),receipts=await count('mcp_business_receipts');
      const preview=await readCapability(tokens[1],read,input);assert.equal(preview.status,200);assert.equal(preview.data.draftId,input.draftId);
      assert.equal(preview.data.request.body.message,requestData.body.message);assert.equal(await models.MetaApiOperation.count(),rows);assert.equal(await models.AuditLog.count(),audits);assert.equal(providerFetches,0);
      for(const token of [tokens[3],tokens[4],readOnly])await assert.rejects(prepareMcpOperation(token,cap,{...input,reason},randomUUID()),error=>error.status===403);
      const op=await prepareMcpOperation(tokens[1],cap,{...input,reason},randomUUID());await assert.rejects(executeMcpOperation(tokens[1],op.id),/approv/i);
      await approveOwnMcpOperation(op.id,1,true,op.previewHash);loseResponse=true;
      try{assert.equal((await executeMcpOperation(tokens[1],op.id)).status,'unknown');}finally{loseResponse=false;}
      const recovered=await recoverMcpOperation(tokens[1],op.id);assert.equal(recovered.status,'succeeded');assert.equal(recovered.result.data.id,input.draftId);
      assert.equal(recovered.result.data.status,'prepared');assert.equal(await models.MetaApiOperation.count(),rows+1);assert.equal(await count('mcp_business_receipts'),receipts+1);assert.equal(providerFetches,0);
      assert.equal((await models.MetaApiOperation.findByPk(input.draftId)).actorId,1);assert.equal((await executeMcpOperation(tokens[1],op.id)).status,'succeeded');
      await assert.rejects(readCapability(tokens[1],read,input),error=>error.status===409);
      await assert.rejects(prepareMcpOperation(tokens[1],cap,{...input,draftId:randomUUID(),reason:'Different explanation'},randomUUID()),error=>error.status===409);
      // Changing a credential after the application preview but before the
      // native save refuses the write without a partial draft or receipt.
      const changedInput={draftId:randomUUID(),...(workflow?{workflow:{...data.workflow,values:{message:'Changed preparation '+randomUUID()}}}:{request:request()})};
      const changed=await prepareMcpOperation(tokens[1],cap,{...changedInput,reason},randomUUID());await approveOwnMcpOperation(changed.id,1,true,changed.previewHash);
      const tokenRow=await models.ConfigValue.findByPk('META_API_PAGE_ACCESS_TOKEN'),original=tokenRow.toJSON();
      race=async()=>{const e=encryptSecret('SYNTHETIC-ROTATED-PREPARATION-TOKEN-0123456789');await tokenRow.update({encryptedValue:e.encryptedValue,encryptionIv:e.iv,encryptionTag:e.tag});};
      try{assert.equal((await executeMcpOperation(tokens[1],changed.id)).status,'failed');}finally{await tokenRow.update({encryptedValue:original.encryptedValue,encryptionIv:original.encryptionIv,encryptionTag:original.encryptionTag});}
      assert.equal(await models.MetaApiOperation.findByPk(changedInput.draftId),null);assert.equal(await count('mcp_business_receipts'),receipts+1);assert.equal(providerFetches,0);
    }
    await assert.rejects(readCapability(tokens[1],'meta.preparation_preview',{draftId:randomUUID(),request:{...request(),path:'https://evil.invalid'}}),error=>error.status===400);
    await assert.rejects(readCapability(tokens[1],'meta.preparation_preview',{draftId:randomUUID(),request:{...request(),assetId:'99999',path:'99999/feed'}}),error=>error.status===403);
    await assert.rejects(readCapability(tokens[1],'meta.preparation_preview',{draftId:randomUUID(),request:{...request(),path:'99999/comments'}}),error=>error.status===403);
    await assert.rejects(readCapability(tokens[1],'meta.preparation_preview',{draftId:randomUUID(),request:{...request(),body:{recipient:{id:'99999'},message:'Foreign reference'}}}),error=>error.status===403);
    await assert.rejects(readCapability(tokens[1],'meta.workflow_preview',{draftId:randomUUID(),workflow:{feature:'pages',workflowId:'publish-post',assetId:root,values:{unknown:'bad'},reason}}),error=>error.status===400);
    await assert.rejects(readCapability(tokens[1],'meta.preparation_preview',{draftId:randomUUID(),request:{...request(),body:{message:'EAA'+'x'.repeat(30)}}}),error=>error.status===400);
    await models.UserTypeProductType.create({userTypeId:1,productTypeId:700});
    try{
      await assert.rejects(readCapability(tokens[1],'meta.preparation_preview',{draftId:randomUUID(),request:request()}),error=>error.status===403);
      await assert.rejects(prepareMcpOperation(tokens[1],'meta.prepare_operation',{draftId:randomUUID(),request:request(),reason},randomUUID()),error=>error.status===403);
    }finally{await models.UserTypeProductType.destroy({where:{userTypeId:1}});}
    const createAction=actions.find(a=>a.key==='create');
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:1,moduleId:module.id,actionId:createAction.id}});
    try{await assert.rejects(readCapability(tokens[1],'meta.preparation_preview',{draftId:randomUUID(),request:request()}),error=>error.status===403);}finally{await models.RoleModulePermission.update({allowed:true},{where:{userTypeId:1,moduleId:module.id,actionId:createAction.id}});}
    await models.RolePagePermission.update({canView:false},{where:{userTypeId:1,pageId:page.id}});
    try{await assert.rejects(readCapability(tokens[1],'meta.workflow_preview',{draftId:randomUUID(),workflow:{feature:'pages',workflowId:'publish-post',assetId:root,values:{message:'Revoked page'},reason}}),error=>error.status===403);}finally{await models.RolePagePermission.update({canView:true},{where:{userTypeId:1,pageId:page.id}});}
    const auditInput={draftId:randomUUID(),request:request(),reason},auditOp=await prepareMcpOperation(tokens[1],'meta.prepare_operation',auditInput,randomUUID());
    await approveOwnMcpOperation(auditOp.id,1,true,auditOp.previewHash);const receiptsBeforeAudit=await count('mcp_business_receipts');
    models.AuditLog.addHook('beforeCreate','fixture_meta_preparation_audit_refusal',row=>{if(row.action==='meta-api.prepared')throw new Error('Synthetic native preparation audit refusal');});
    try{assert.equal((await executeMcpOperation(tokens[1],auditOp.id)).status,'unknown');}finally{models.AuditLog.removeHook('beforeCreate','fixture_meta_preparation_audit_refusal');}
    assert.equal(await models.MetaApiOperation.findByPk(auditInput.draftId),null);assert.equal(await count('mcp_business_receipts'),receiptsBeforeAudit);
    assert.equal((await recoverMcpOperation(tokens[1],auditOp.id)).recovery.state,'no-verified-receipt');assert.equal(providerFetches,0);
    const first=await preparedNative(),nativeCount=await models.MetaApiOperation.count(),auditCount=await models.AuditLog.count();
    const preview=await readCapability(tokens[1],'meta.execution_preview',{operationId:first.id,digest:first.digest});assert.equal(preview.status,200);assert.equal(preview.data.operation.id,first.id);
    assert.equal(await models.MetaApiOperation.count(),nativeCount);assert.equal(await models.AuditLog.count(),auditCount);assert.equal(providerFetches,0);assert.equal(await count('mcp_provider_attempts'),0);
    for(const id of [2,3,4])await assert.rejects(prepare(first,tokens[id]),error=>[403,404].includes(error.status));
    await assert.rejects(prepare(first,readOnly),error=>error.status===403);
    const firstOp=await prepare(first);await assert.rejects(executeMcpOperation(tokens[1],firstOp.id),/approv/i);assert.equal(providerFetches,0);
    await approveOwnMcpOperation(firstOp.id,1,true,firstOp.previewHash);loseResponse=true;let lost;try{lost=await executeMcpOperation(tokens[1],firstOp.id);}finally{loseResponse=false;}
    assert.equal(lost.status,'unknown');assert.equal(providerFetches,1);assert.equal(await count('mcp_provider_attempts'),1);
    const recovered=await recoverMcpOperation(tokens[1],firstOp.id);assert.equal(recovered.status,'succeeded');assert.equal(recovered.recovery.state,'native-provider-outcome-verified');assert.equal(recovered.result.recovery.repeatedProviderAction,false);
    const safe=JSON.stringify(recovered);for(const hidden of [secret,appSecret,'PRIVATE-STREAM'])assert.ok(!safe.includes(hidden));
    assert.equal((await executeMcpOperation(tokens[1],firstOp.id)).status,'succeeded');assert.equal(providerFetches,1);
    await assert.rejects(native.executeMetaOperation(first.id,first.digest,1),error=>error.status===409);assert.equal(providerFetches,1);
    await assert.rejects(prepare(first),error=>error.status===409);
    await assert.rejects(attemptsDown({context:sequelize.getQueryInterface()}),/provider attempts exist/i);assert.equal(await count('mcp_provider_attempts'),1);
    mode='reject';const rejected=await approved(await preparedNative()),rejectedResult=await executeMcpOperation(tokens[1],rejected.id);
    assert.equal(rejectedResult.status,'failed');assert.equal(rejectedResult.result.status,200);assert.equal(rejectedResult.result.data.status,'failed');assert.equal(providerFetches,2);
    for(const nextMode of ['uncertain','throw']){mode=nextMode;const uncertainNative=await preparedNative(),op=await approved(uncertainNative),before=providerFetches;
      const result=await executeMcpOperation(tokens[1],op.id);assert.equal(result.status,'unknown');assert.equal(result.result.data.status,'uncertain');assert.equal(providerFetches,before+1);
      const recovered=await recoverMcpOperation(tokens[1],op.id);assert.equal(recovered.status,'unknown');assert.equal(recovered.recovery.state,'provider-outcome-uncertain');assert.equal(providerFetches,before+1);
      await assert.rejects(prepare(uncertainNative),error=>error.status===409);assert.equal(providerFetches,before+1);
    }
    mode='success';const interrupted=await approved(await preparedNative());const beforeInterrupted=providerFetches;
    await sequelize.query("ALTER TABLE mcp_operations ADD CONSTRAINT fixture_meta_result_refusal CHECK(capability <> 'meta.execute_operation' OR status <> 'succeeded') NOT VALID");
    try{assert.equal((await executeMcpOperation(tokens[1],interrupted.id)).status,'unknown');}finally{await sequelize.query('ALTER TABLE mcp_operations DROP CONSTRAINT fixture_meta_result_refusal');}
    assert.equal(providerFetches,beforeInterrupted+1);assert.equal((await recoverMcpOperation(tokens[1],interrupted.id)).status,'succeeded');assert.equal(providerFetches,beforeInterrupted+1);
    // Recording a known native outcome continues after the emergency write
    // switch is disabled; it never creates another provider request.
    const suspended=await approved(await preparedNative()),beforeSuspended=providerFetches;
    beforeProviderReply=async()=>{await models.ConfigValue.update({value:'false'},{where:{key:'MCP_WRITES_ENABLED'}});await config.refreshConfigCacheKeys(['MCP_WRITES_ENABLED']);};
    assert.equal((await executeMcpOperation(tokens[1],suspended.id)).status,'succeeded');assert.equal(providerFetches,beforeSuspended+1);
    await models.ConfigValue.update({value:'true'},{where:{key:'MCP_WRITES_ENABLED'}});await config.refreshConfigCacheKeys(['MCP_WRITES_ENABLED']);
    // A native claim audit failure rolls back the binding before network I/O.
    const unclaimedNative=await preparedNative(),unclaimed=await approved(unclaimedNative),beforeUnclaimed=providerFetches;
    models.AuditLog.addHook('beforeCreate','fixture_meta_claim_refusal',row=>{if(row.action==='meta-api.submitted')throw new Error('Synthetic claim audit refusal');});
    try{assert.equal((await executeMcpOperation(tokens[1],unclaimed.id)).status,'unknown');}finally{models.AuditLog.removeHook('beforeCreate','fixture_meta_claim_refusal');}
    assert.equal(providerFetches,beforeUnclaimed);assert.equal((await models.MetaApiOperation.findByPk(unclaimedNative.id)).status,'prepared');assert.equal((await recoverMcpOperation(tokens[1],unclaimed.id)).recovery.state,'no-attempt-evidence');
    // Failure to seal completion preserves the committed one-shot attempt and
    // leaves the native operation uncertain; no recovery path resubmits it.
    const incompleteNative=await preparedNative(),incomplete=await approved(incompleteNative),beforeIncomplete=providerFetches;
    models.AuditLog.addHook('beforeCreate','fixture_meta_completion_refusal',row=>{if(row.action==='meta-api.completed')throw new Error('Synthetic native completion audit refusal');});
    try{assert.equal((await executeMcpOperation(tokens[1],incomplete.id)).status,'unknown');}finally{models.AuditLog.removeHook('beforeCreate','fixture_meta_completion_refusal');}
    assert.equal(providerFetches,beforeIncomplete+1);assert.equal((await models.MetaApiOperation.findByPk(incompleteNative.id)).status,'running');assert.equal((await recoverMcpOperation(tokens[1],incomplete.id)).recovery.state,'provider-outcome-uncertain');
    await assert.rejects(native.executeMetaOperation(incompleteNative.id,incompleteNative.digest,1),error=>error.status===409);assert.equal(providerFetches,beforeIncomplete+1);
    const foreignPrepared=await preparedNative(2);await assert.rejects(prepare(foreignPrepared),error=>error.status===404);
    assert.equal((await models.MetaApiOperation.findByPk(foreignPrepared.id)).status,'prepared');
    // Permission and source changes after the fresh preview but before the
    // actual native claim cannot send anything or create an attempt binding.
    const changedNative=await preparedNative(),changed=await approved(changedNative),beforeChanged=providerFetches,attemptsBeforeChanged=await count('mcp_provider_attempts');
    race=()=>models.MetaApiOperation.update({expiresAt:new Date(Date.now()-1000)},{where:{id:changedNative.id}});
    assert.equal((await executeMcpOperation(tokens[1],changed.id)).status,'failed');assert.equal(providerFetches,beforeChanged);assert.equal(await count('mcp_provider_attempts'),attemptsBeforeChanged);
    const tokenRow=await models.ConfigValue.findByPk('META_API_PAGE_ACCESS_TOKEN'),originalToken=tokenRow.toJSON();
    const rotatedNative=await preparedNative(),rotated=await approved(rotatedNative);race=async()=>{const e=encryptSecret('SYNTHETIC-ROTATED-PAGE-TOKEN-0123456789');await tokenRow.update({encryptedValue:e.encryptedValue,encryptionIv:e.iv,encryptionTag:e.tag});};
    assert.equal((await executeMcpOperation(tokens[1],rotated.id)).status,'failed');assert.equal(providerFetches,beforeChanged);
    await tokenRow.update({encryptedValue:originalToken.encryptedValue,encryptionIv:originalToken.encryptionIv,encryptionTag:originalToken.encryptionTag});
    const demotedNative=await preparedNative(),demoted=await approved(demotedNative);let demotedOnce=false;
    models.User.addHook('beforeFind','fixture_meta_demotion',async options=>{if(options.transaction&&!demotedOnce){demotedOnce=true;await models.User.update({userTypeId:3},{where:{id:1}});}});
    try{await assert.rejects(executeMcpOperation(tokens[1],demoted.id),error=>error.status===403);}finally{models.User.removeHook('beforeFind','fixture_meta_demotion');await models.User.update({userTypeId:1},{where:{id:1}});}
    assert.equal(providerFetches,beforeChanged);assert.equal((await models.MetaApiOperation.findByPk(demotedNative.id)).status,'prepared');
    // Deactivation during the provider call fences returned data, while the
    // already-claimed native outcome still commits for later authorized review.
    const revoked=await approved(await preparedNative()),beforeRevoked=providerFetches;
    beforeProviderReply=()=>models.User.update({status:false},{where:{id:1}});
    try{await assert.rejects(executeMcpOperation(tokens[1],revoked.id),error=>error instanceof InvalidTokenError);}finally{await models.User.update({status:true},{where:{id:1}});}
    assert.equal(providerFetches,beforeRevoked+1);assert.equal((await getMcpOperation(tokens[1],revoked.id)).status,'succeeded');
    // Outcome hashes, native IDs/digests and the approved request binding all
    // have to match; copying another valid ciphertext cannot forge this result.
    const firstJournal=(await sequelize.query('SELECT * FROM mcp_provider_attempts WHERE operation_id=:id',{replacements:{id:firstOp.id}}))[0][0];
    await sequelize.query("UPDATE mcp_operations SET status='unknown' WHERE id=:id",{replacements:{id:firstOp.id}});
    await sequelize.query('UPDATE mcp_provider_attempts SET outcome_hash=:hash WHERE operation_id=:id',{replacements:{id:firstOp.id,hash:'0'.repeat(64)}});
    await assert.rejects(recoverMcpOperation(tokens[1],firstOp.id),error=>error.status===409);assert.equal(providerFetches,beforeRevoked+1);
    const secondJournal=(await sequelize.query('SELECT * FROM mcp_provider_attempts WHERE operation_id=:id',{replacements:{id:interrupted.id}}))[0][0];
    await sequelize.query('UPDATE mcp_provider_attempts SET outcome_encrypted=CAST(:outcome AS jsonb),outcome_hash=:hash WHERE operation_id=:id',{replacements:{id:firstOp.id,outcome:JSON.stringify(secondJournal.outcome_encrypted),hash:secondJournal.outcome_hash}});
    await assert.rejects(recoverMcpOperation(tokens[1],firstOp.id),error=>error.status===409);
    await sequelize.query('UPDATE mcp_provider_attempts SET outcome_encrypted=CAST(:outcome AS jsonb),outcome_hash=:hash,request_hash=:request WHERE operation_id=:id',{replacements:{id:firstOp.id,outcome:JSON.stringify(firstJournal.outcome_encrypted),hash:firstJournal.outcome_hash,request:'0'.repeat(64)}});
    await assert.rejects(recoverMcpOperation(tokens[1],firstOp.id),error=>error.status===409);
    await sequelize.query('UPDATE mcp_provider_attempts SET request_hash=:request WHERE operation_id=:id',{replacements:{id:firstOp.id,request:firstJournal.request_hash}});
    assert.equal((await recoverMcpOperation(tokens[1],firstOp.id)).status,'succeeded');assert.equal(providerFetches,beforeRevoked+1);
    // Native retention does not destroy the independently sealed MCP outcome.
    await models.MetaApiOperation.update({createdAt:new Date('2000-01-01T00:00:00Z')},{where:{id:first.id},silent:true});await native.retainMetaOperationHistory();
    assert.equal(await models.MetaApiOperation.findByPk(first.id),null);await sequelize.query("UPDATE mcp_operations SET status='unknown' WHERE id=:id",{replacements:{id:firstOp.id}});
    assert.equal((await recoverMcpOperation(tokens[1],firstOp.id)).status,'succeeded');assert.equal(providerFetches,beforeRevoked+1);
    // The existing ordinary UI still uses its native single-submit journal;
    // it does not create an MCP attempt or need an MCP approval/context.
    const nativeOnly=await preparedNative(),attemptsBeforeUi=await count('mcp_provider_attempts'),beforeUi=providerFetches;
    const jwt=(await import('jsonwebtoken')).default,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600});
    const ui=await fetch('http://127.0.0.1:'+process.env.PORT+`/api/meta-api/operations/${nativeOnly.id}/execute`,{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({confirmed:true,digest:nativeOnly.digest})});
    assert.equal(ui.status,200);assert.equal((await ui.json()).status,'completed');assert.equal(providerFetches,beforeUi+1);assert.equal(await count('mcp_provider_attempts'),attemptsBeforeUi);
    const snapshotFetches=providerFetches;await readCapability(tokens[1],'meta.operation',{operationId:nativeOnly.id});assert.equal(providerFetches,snapshotFetches);
    // While the external request is in flight, neither another execute nor
    // recovery can claim/resend the native operation or deadlock completion.
    const concurrentNative=await preparedNative(),concurrent=await approved(concurrentNative),beforeConcurrent=providerFetches;
    let releaseProvider,entered;const enteredPromise=new Promise(resolve=>{entered=resolve;}),gate=new Promise(resolve=>{releaseProvider=resolve;});
    beforeProviderReply=async()=>{entered();await gate;};const inFlight=executeMcpOperation(tokens[1],concurrent.id);
    try{
      await enteredPromise;assert.equal((await executeMcpOperation(tokens[1],concurrent.id)).status,'running');
      await assert.rejects(native.executeMetaOperation(concurrentNative.id,concurrentNative.digest,1),error=>error.status===409);
      assert.equal((await recoverMcpOperation(tokens[1],concurrent.id)).recovery.state,'provider-outcome-uncertain');assert.equal(providerFetches,beforeConcurrent+1);
    }finally{releaseProvider();}
    assert.equal((await inFlight).status,'succeeded');assert.equal(providerFetches,beforeConcurrent+1);
    const rotatingNative=await preparedNative(),rotating=await approved(rotatingNative),beforeRotating=providerFetches;
    beforeProviderReply=async()=>{const e=encryptSecret('SYNTHETIC-ROTATED-DURING-RESPONSE-0123456789');await tokenRow.update({encryptedValue:e.encryptedValue,encryptionIv:e.iv,encryptionTag:e.tag});};
    try{
      const result=await executeMcpOperation(tokens[1],rotating.id);assert.equal(result.status,'succeeded');
      assert.ok(!JSON.stringify(result).includes(secret));assert.ok(!JSON.stringify(result).includes('PRIVATE-STREAM'));assert.equal(providerFetches,beforeRotating+1);
      const retained=await readCapability(tokens[1],'meta.operation',{operationId:rotatingNative.id});assert.ok(!JSON.stringify(retained).includes(secret));assert.ok(!JSON.stringify(retained).includes('PRIVATE-STREAM'));
      const encrypted=(await models.MetaApiOperation.findByPk(rotatingNative.id)).responseCipher;
      const {decryptSecret}=await import('../src/services/configEncryptionService.ts');const stored=JSON.parse(decryptSecret(encrypted));
      assert.equal(stored.data.stream_key,'PRIVATE-STREAM');assert.equal(stored.presentation.data.stream_key,'[REDACTED]');
    }finally{await tokenRow.update({encryptedValue:originalToken.encryptedValue,encryptionIv:originalToken.encryptionIv,encryptionTag:originalToken.encryptionTag});}
    // Legacy Administrator spelling has the same native authority as Admin;
    // comparing the raw database slug with normalized request roles must not
    // accidentally deny an otherwise authorized connected account.
    const legacyInput={draftId:randomUUID(),request:request(),reason};
    const legacyDraft=await prepareMcpOperation(tokens[5],'meta.prepare_operation',legacyInput,randomUUID());await approveOwnMcpOperation(legacyDraft.id,5,true,legacyDraft.previewHash);
    const legacySaved=await executeMcpOperation(tokens[5],legacyDraft.id);assert.equal(legacySaved.status,'succeeded');assert.equal(legacySaved.result.data.actorId,5);
    const legacyExecution=await approved(legacySaved.result.data,tokens[5],5),beforeLegacy=providerFetches;
    assert.equal((await executeMcpOperation(tokens[5],legacyExecution.id)).status,'succeeded');assert.equal(providerFetches,beforeLegacy+1);
    await assert.rejects(readCapability(tokens[1],'meta.operation',{operationId:first.id}),error=>error.status===404);
    const migrationRow=(await sequelize.query('SELECT version,outcome_state FROM mcp_provider_attempts WHERE operation_id=:id',{replacements:{id:firstOp.id}}))[0][0];assert.equal(migrationRow.version,1);assert.equal(migrationRow.outcome_state,'succeeded');
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
    if(sequelize)await sequelize.close();if(!/^codex_mcp_meta_actions_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
