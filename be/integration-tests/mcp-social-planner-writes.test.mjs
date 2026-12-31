import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,randomUUID,createHash} from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken';
import pg from 'pg';
import {InvalidTokenError} from '@modelcontextprotocol/sdk/server/auth/errors.js';
import {localPgOptions} from './local-pg.mjs';
import {up} from '../src/migrations/202612300002-application-mcp.ts';
import {up as receiptUp} from '../src/migrations/202612300003-mcp-business-receipts.ts';
import {up as draftUp} from '../src/migrations/202612310002-mcp-finance-directory-drafts.ts';
import {up as ledgerUp} from '../src/migrations/202612310003-mcp-finance-ledger-drafts.ts';
import {up as budgetUp} from '../src/migrations/202612310004-mcp-finance-budget-drafts.ts';
import {up as socialDraftUp,down as socialDraftDown} from '../src/migrations/202612310007-mcp-social-content-drafts.ts';
import {up as recurringUp} from '../src/migrations/202612310005-mcp-finance-recurring-drafts.ts';

test('Social Media content mutations preserve native validation, locked revisions and atomic recovery',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_social_writes_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
  try{
    await admin.query(`CREATE DATABASE "${database}"`);process.env.DB_NAME=database;
    process.env.APP_RUNTIME_MODE='dry-run';process.env.DISABLE_BACKGROUND_JOBS='true';process.env.DISABLE_OUTBOUND_EMAIL='true';process.env.DISABLE_OUTBOUND_MESSAGES='true';
    process.env.JWT_SECRET=randomBytes(48).toString('base64url');process.env.CONFIG_ENCRYPTION_KEY=randomBytes(48).toString('base64url');
    let remoteFetches=0;originalFetch=globalThis.fetch;globalThis.fetch=async(input,...args)=>{
      const url=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url);
      if(['127.0.0.1','localhost','[::1]'].includes(url.hostname)){const response=await originalFetch(input,...args);if(!response.ok)console.log('Synthetic Social Media read refusal',response.status,await response.clone().text());return response;}
      remoteFetches++;throw new Error('No external provider is permitted in a Social Media read fixture');
    };
    sequelize=(await import('../src/config/database.ts')).default;sequelize.options.logging=false;(await import('../src/models/defineAssociations.ts')).defineAssociations();
    for(const model of [...new Set(Object.values(sequelize.models))]){
      model.options.indexes=(model.options.indexes??[]).map(index=>({...index,fields:index.fields?.map(field=>typeof field==='string'?model.rawAttributes[field]?.field??field:field?.name?{...field,name:model.rawAttributes[field.name]?.field??field.name}:field)}));
      model._indexes=model.options.indexes;await model.sync({withoutForeignKeyConstraints:true});
    }
    await up({context:sequelize.getQueryInterface()});await receiptUp({context:sequelize.getQueryInterface()});await draftUp({context:sequelize.getQueryInterface()});await ledgerUp({context:sequelize.getQueryInterface()});await budgetUp({context:sequelize.getQueryInterface()});await recurringUp({context:sequelize.getQueryInterface()});await socialDraftUp({context:sequelize.getQueryInterface()});
    const m={};for(const name of ['User','UserType','UserTypeProductType','Page','RolePagePermission','ConfigValue','Currency','Module','Action','RoleModulePermission'])m[name]=(await import(`../src/models/${name}.ts`)).default;
    for(const name of ['FinanceAccount','FinanceCategory','FinanceVendor','FinanceClient','FinanceTransaction','FinanceAuditLog','FinanceBudget','FinanceRecurringRule'])m[name]=(await import(`../src/finance/models/${name}.ts`)).default;
    // Keep representative native database references enabled in this disposable
    // schema; deletion must not bypass dependency failures.
    await sequelize.query('ALTER TABLE finance_accounts ADD CONSTRAINT fixture_account_currency FOREIGN KEY(currency) REFERENCES currencies(code)');
    await sequelize.query('ALTER TABLE finance_vendors ADD CONSTRAINT fixture_vendor_category FOREIGN KEY(default_category_id) REFERENCES finance_categories(id) ON DELETE RESTRICT');
    await sequelize.query('ALTER TABLE finance_transactions ADD CONSTRAINT fixture_transaction_account FOREIGN KEY(account_id) REFERENCES finance_accounts(id) ON DELETE RESTRICT');
    for(const[id,slug]of [[1,'admin'],[2,'manager'],[3,'social-media'],[4,'partner']]){
      await m.UserType.create({id,slug,name:'Synthetic '+id,status:true});await m.User.create({id,username:'synthetic-fin-dir-'+id,firstName:'Synthetic',lastName:String(id),email:`synthetic-fin-dir-${id}@example.invalid`,password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:id});
    }
    await m.User.create({id:5,username:'synthetic-fin-dir-readonly',firstName:'Synthetic',lastName:'Readonly',email:'synthetic-fin-dir-readonly@example.invalid',password:randomBytes(32).toString('base64url'),status:true,approved:true,userTypeId:1});
    const page=await m.Page.create({name:'Social Media',slug:'social-media'});for(const userTypeId of [1,2,3,4])await m.RolePagePermission.create({userTypeId,pageId:page.id,canView:true,status:true});
    for(const[key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','true'],['MCP_COMPANY_ID',randomUUID()]])await m.ConfigValue.create({key,value});
    await m.Currency.create({code:'PLN',name:'Synthetic PLN'});
    const expense=await m.FinanceCategory.create({kind:'expense',name:'Synthetic reference expense'}),income=await m.FinanceCategory.create({kind:'income',name:'Synthetic reference income'});
    const defs=[['accounts','FinanceAccount',{name:'Synthetic cash',type:'cash',currency:'PLN',openingBalanceMinor:12345,bankTransferInstructions:'Retain these instructions'}],
      ['categories','FinanceCategory',{name:'Synthetic expense',kind:'expense',parentId:expense.id}],
      ['vendors','FinanceVendor',{name:'Synthetic supplier',defaultCategoryId:expense.id,notes:'Retain these vendor notes'}],
      ['clients','FinanceClient',{name:'Synthetic client',defaultCategoryId:income.id,notes:'Retain these client notes'}]];
    await sequelize.query('ALTER TABLE finance_budgets ADD CONSTRAINT fixture_budget_category FOREIGN KEY(category_id) REFERENCES finance_categories(id) ON DELETE RESTRICT');
    const modules={};for(const slug of ['social-media-content'])modules[slug]=await m.Module.create({pageId:page.id,slug,name:slug});
    const actions={};for(const key of ['view','create','update','delete']){actions[key]=await m.Action.create({key,name:key});for(const userTypeId of [1,2,3,4])for(const slug of Object.keys(modules)){await m.RoleModulePermission.create({userTypeId,moduleId:modules[slug].id,actionId:actions[key].id,allowed:true,status:true});}}
    const {mcpOAuthProvider:provider,approveMcpAuthorization}=await import('../src/services/mcp/oauth.ts');
    const client=await provider.clientsStore.registerClient({client_name:'Synthetic finance directory',redirect_uris:['https://chatgpt.com/connector/oauth/synthetic-finance-directory'],token_endpoint_auth_method:'none'}),resource=new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId,write=true){const verifier=randomBytes(32).toString('base64url');let redirect;await provider.authorize(client,{redirectUri:client.redirect_uris[0],codeChallenge:createHash('sha256').update(verifier).digest('base64url'),resource,scopes:write?['app:read','app:write']:['app:read']},{setHeader(){},redirect(url){redirect=url;}});const consent=await approveMcpAuthorization(new URL(redirect).searchParams.get('request'),userId,true);return(await provider.exchangeAuthorizationCode(client,new URL(consent.redirectUrl).searchParams.get('code'),verifier,client.redirect_uris[0],resource)).access_token;}
    const tokens={};for(const id of [1,2,3,4,5])tokens[id]=await connect(id,id!==5);
    let pause=null,loseResponse=null;
    const app=express();app.use(express.json());app.use(cookieParser());const {runInRequestContext}=await import('../src/services/requestContextService.ts');app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use((req,res,next)=>{if(loseResponse&&req.method===loseResponse.method&&req.path===loseResponse.path&&req.get('user-agent')==='OmniLodge-MCP/1'){const send=res.send.bind(res);res.send=body=>{if(res.statusCode>=200&&res.statusCode<300){loseResponse=null;res.status(500);return send('Synthetic lost acknowledgement after business commit');}return send(body);};}next();});
    app.use(async(req,_res,next)=>{if(pause&&req.method===pause.method&&req.path===pause.path&&req.get('user-agent')==='OmniLodge-MCP/1'){pause.enter();await pause.wait;}next();});
    app.use('/api/social-media',(await import('../src/routes/socialMediaRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const base='http://127.0.0.1:'+process.env.PORT,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600});

    const {prepareMcpOperation,approveOwnMcpOperation,executeMcpOperation,recoverMcpOperation}=await import('../src/services/mcp/operations.ts');
    const {readCapability}=await import('../src/services/mcp/capabilities.ts');
    for(const name of ['SocialMediaContent','SocialMediaContentAsset','AuditLog','AssistantManagerTaskLog'])m[name]=(await import(`../src/models/${name}.ts`)).default;
    const approved=async(name,input,key,actor=1)=>{const operation=await prepareMcpOperation(tokens[actor],name,input,key);await approveOwnMcpOperation(operation.id,actor,true,operation.previewHash);return operation;};
    const receiptCount=async()=>Number((await sequelize.query('SELECT count(*)::int AS count FROM mcp_business_receipts'))[0][0].count);
    const snapshot=async()=>{const out={};for(const name of ['SocialMediaContent','SocialMediaContentAsset','AuditLog','AssistantManagerTaskLog'])out[name]=(await m[name].findAll({order:[[m[name].primaryKeyAttribute,'ASC']]})).map(row=>row.toJSON());out.drafts=(await sequelize.query('SELECT * FROM mcp_social_content_drafts ORDER BY operation_id'))[0];return JSON.stringify(out);};
    let receipts=0;
    async function lost(operation,method,path,status){loseResponse={method,path};const uncertain=await executeMcpOperation(tokens[1],operation.id);assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));assert.equal(await receiptCount(),++receipts);const business=await snapshot(),recovered=await recoverMcpOperation(tokens[1],operation.id);assert.equal(recovered.status,'succeeded',JSON.stringify(recovered));assert.equal(recovered.result.status,status);assert.equal(recovered.result.recovery.repeatedBusinessAction,false);assert.equal((await executeMcpOperation(tokens[1],operation.id)).status,'succeeded');assert.equal(await snapshot(),business);assert.equal(await receiptCount(),receipts);return recovered;}
    const data={title:'Synthetic reviewed planner idea',idea:'Synthetic native brief',hashtags:['#Krakow'],onVideoCaptions:'Synthetic on-video caption'};
    const beforePreview=await snapshot(),preview=await readCapability(tokens[1],'social_planner.preview',{mode:'create',data});assert.equal(preview.data.previewOnly,true);assert.equal(preview.data.persistedContent,false);assert.equal(preview.data.proposed.status,'idea');assert.deepEqual(preview.data.proposed.hashtags,['krakow']);assert.equal(await snapshot(),beforePreview);
    const createInput={draftId:randomUUID(),data,reason:'Synthetic reviewed idea creation'},createOp=await approved('social_planner.create',createInput,'social-create');
    await assert.rejects(prepareMcpOperation(tokens[1],'social_planner.create',{...createInput,draftId:randomUUID(),reason:'Equivalent creation should not repeat'},'social-duplicate'),/identical action/);
    const created=(await lost(createOp,'POST','/api/social-media/content',201)).result.data.item;assert.equal(created.createdBy,1);assert.equal(created.status,'idea');assert.deepEqual(created.targetPlatforms,['instagram','tiktok']);assert.equal(created.publishedBy,null);
    await m.SocialMediaContent.update({thumbnailDriveFileId:'synthetic-private-file',thumbnailUrl:'/api/social-media/content/'+created.id+'/thumbnail'},{where:{id:created.id}});
    const editOp=await approved('social_planner.update_brief',{id:created.id,changes:{title:'Synthetic revised brief',platformCaption:'Revised caption'},reason:'Synthetic reviewed brief edit'},'social-update');
    const edited=(await lost(editOp,'PUT','/api/social-media/content/'+created.id,200)).result.data.item;assert.equal(edited.title,'Synthetic revised brief');assert.equal(edited.thumbnailUrl,'/api/social-media/content/'+created.id+'/thumbnail');assert.equal((await m.SocialMediaContent.findByPk(created.id)).thumbnailDriveFileId,'synthetic-private-file');
    const archiveOp=await approved('social_planner.archive',{id:created.id,reason:'Synthetic planner archive'},'social-archive');assert.equal((await lost(archiveOp,'DELETE','/api/social-media/content/'+created.id,200)).result.data.item.status,'archived');
    await assert.rejects(readCapability(tokens[1],'social_planner.preview',{mode:'archive',id:created.id}),error=>error.status===409);
    const make=title=>m.SocialMediaContent.create({...data,title,status:'idea',createdBy:1,updatedBy:1});
    const stageRow=await make('Synthetic reviewed stage content');await stageRow.update({platformCaption:'Synthetic complete native caption'});
    const stageBefore=await snapshot(),stageQuote=await readCapability(tokens[1],'social_planner.preview',{mode:'plan',id:stageRow.id,scheduledDate:'2026-12-31'});
    assert.deepEqual(stageQuote.data.proposed,{status:'planned',scheduledAt:'2026-12-31'});assert.equal(await snapshot(),stageBefore);
    const planOp=await approved('social_planner.plan',{id:stageRow.id,scheduledDate:'2026-12-31',reason:'Synthetic reviewed planning'},'social-plan');
    const planned=(await lost(planOp,'POST','/api/social-media/content/'+stageRow.id+'/plan',200)).result.data.item;
    assert.equal(planned.status,'planned');assert.equal(planned.scheduledAt,'2026-12-31');assert.equal(planned.producedBy,null);
    const productionQuote=await readCapability(tokens[3],'social_planner.preview',{mode:'start_production',id:stageRow.id});
    assert.deepEqual(productionQuote.data.proposed,{status:'in_production',producedBy:3,productionStartedAtGeneratedAtSave:true});
    const productionOp=await approved('social_planner.start_production',{id:stageRow.id,reason:'Synthetic reviewed production'},'social-start-production');
    const produced=(await lost(productionOp,'POST','/api/social-media/content/'+stageRow.id+'/start-production',200)).result.data.item;
    assert.equal(produced.status,'in_production');assert.equal(produced.producedBy,1);assert.ok(produced.productionStartedAt);
    await assert.rejects(readCapability(tokens[1],'social_planner.preview',{mode:'start_production',id:stageRow.id}),error=>error.status===409);
    const socialActorRow=await make('Synthetic Social Media producer');await socialActorRow.update({status:'planned',platformCaption:'Synthetic native caption'});
    const socialActorOp=await approved('social_planner.start_production',{id:socialActorRow.id,reason:'Synthetic current producer'},'social-actor-production',3);
    assert.equal((await executeMcpOperation(tokens[3],socialActorOp.id)).status,'succeeded');assert.equal(await receiptCount(),++receipts);
    assert.equal((await m.SocialMediaContent.findByPk(socialActorRow.id)).producedBy,3);assert.equal((await m.SocialMediaContent.findByPk(socialActorRow.id)).createdBy,1);
    const incomplete=await make('Synthetic incomplete idea');await assert.rejects(readCapability(tokens[1],'social_planner.preview',{mode:'plan',id:incomplete.id,scheduledDate:'2026-12-31'}),error=>error.status===400);
    for(const mode of ['plan','start_production'])for(const extra of [{producedBy:4},{productionStartedAt:'2026-01-01'},{status:'published'}])await assert.rejects(prepareMcpOperation(tokens[1],'social_planner.'+mode,{id:stageRow.id,...(mode==='plan'?{scheduledDate:'2027-01-01'}:{}),...extra,reason:'Synthetic stage input rejection'},'social-stage-forged-'+randomUUID()),error=>error.status===400);
    const published=await make('Synthetic retained published brief');await published.update({status:'published',publishedTaskLogId:777,publishedAt:new Date()});
    await assert.rejects(readCapability(tokens[1],'social_planner.preview',{mode:'update_brief',id:published.id,changes:{title:'Must not overwrite published history'}}),error=>error.status===400);
    for(const mode of ['plan','start_production'])await assert.rejects(readCapability(tokens[1],'social_planner.preview',{mode,id:published.id,...(mode==='plan'?{scheduledDate:'2026-12-31'}:{})}),error=>error.status===409);
    for(const extra of [{status:'published'},{createdBy:4},{thumbnailDriveFileId:'forged'}])await assert.rejects(prepareMcpOperation(tokens[1],'social_planner.create',{draftId:randomUUID(),data:{...data,...extra},reason:'Synthetic forged workflow rejection'},'social-forged-'+randomUUID()),error=>error.status===400);
    await assert.rejects(readCapability(tokens[1],'social_planner.preview',{mode:'create',data:{...data,thumbnailUrl:'https://example.invalid/photo?access_token=synthetic-secret'}}),error=>error.status===409);
    await assert.rejects(prepareMcpOperation(tokens[5],'social_planner.create',{...createInput,draftId:randomUUID()},'social-readonly'),error=>error.status===403);
    await assert.rejects(prepareMcpOperation(tokens[4],'social_planner.create',{...createInput,draftId:randomUUID()},'social-partner'),error=>error.status===403);
    await m.UserTypeProductType.create({userTypeId:3,productTypeId:700});await assert.rejects(readCapability(tokens[3],'social_planner.preview',{mode:'create',data}),error=>error.status===403);await m.UserTypeProductType.destroy({where:{userTypeId:3}});
    await sequelize.query(`CREATE FUNCTION refuse_social_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.capability LIKE 'social_planner.%' THEN RAISE EXCEPTION 'synthetic social receipt failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_social_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION refuse_social_receipt()`);
    for(const mode of ['create','update_brief','archive','plan','start_production']){const row=mode==='create'?null:await make('Synthetic rollback '+mode);if(row&&['plan','start_production'].includes(mode))await row.update({platformCaption:'Synthetic rollback caption',...(mode==='start_production'?{status:'planned'}:{})});const input=mode==='create'?{draftId:randomUUID(),data:{...data,title:'Synthetic rollback create'},reason:'Synthetic receipt rollback'}:mode==='update_brief'?{id:row.id,changes:{title:'Must roll back'},reason:'Synthetic receipt rollback'}:{id:row.id,...(mode==='plan'?{scheduledDate:'2026-12-31'}:{}),reason:'Synthetic receipt rollback'};const op=await approved('social_planner.'+mode,input,'social-rollback-'+mode),before=await snapshot();assert.equal((await executeMcpOperation(tokens[1],op.id)).status,'unknown');assert.equal(await snapshot(),before);assert.equal(await receiptCount(),receipts);assert.equal((await recoverMcpOperation(tokens[1],op.id)).status,'unknown');assert.equal(await snapshot(),before);}
    await sequelize.query('DROP TRIGGER refuse_social_receipt ON mcp_business_receipts');
    const auditRow=await make('Synthetic audit rollback'),auditOp=await approved('social_planner.update_brief',{id:auditRow.id,changes:{title:'Must roll back audit'},reason:'Synthetic audit rollback'},'social-audit-rollback');
    await sequelize.query(`CREATE FUNCTION refuse_social_audit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity='social-media-content' THEN RAISE EXCEPTION 'synthetic social audit failure'; END IF; RETURN NEW; END $$; CREATE TRIGGER refuse_social_audit BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION refuse_social_audit()`);const beforeAudit=await snapshot();assert.equal((await executeMcpOperation(tokens[1],auditOp.id)).status,'unknown');assert.equal(await snapshot(),beforeAudit);await sequelize.query('DROP TRIGGER refuse_social_audit ON audit_logs');
    const stale=await make('Synthetic stale source'),staleOp=await approved('social_planner.update_brief',{id:stale.id,changes:{title:'Must not overwrite native edit'},reason:'Synthetic stale source'},'social-source-stale');await stale.update({idea:'Changed outside this preview'});const beforeStale=await snapshot();await assert.rejects(executeMcpOperation(tokens[1],staleOp.id),error=>error.status===409);assert.equal(await snapshot(),beforeStale);
    const staleStage=await make('Synthetic stage source race');await staleStage.update({platformCaption:'Synthetic race caption'});
    const staleStageOp=await approved('social_planner.plan',{id:staleStage.id,scheduledDate:'2026-12-31',reason:'Synthetic stage source revision'},'social-stage-stale');
    await staleStage.update({scheduledAt:'2027-01-01'});const stageRaceBefore=await snapshot();await assert.rejects(executeMcpOperation(tokens[1],staleStageOp.id),error=>error.status===409);assert.equal(await snapshot(),stageRaceBefore);
    const permissionRow=await make('Synthetic permission source'),permissionOp=await approved('social_planner.update_brief',{id:permissionRow.id,changes:{title:'Must not bypass permission'},reason:'Synthetic permission reduction'},'social-permission',3);await m.RoleModulePermission.update({allowed:false},{where:{userTypeId:3,moduleId:modules['social-media-content'].id,actionId:actions.update.id}});await assert.rejects(executeMcpOperation(tokens[3],permissionOp.id),error=>error.status===403);await m.RoleModulePermission.update({allowed:true},{where:{userTypeId:3,moduleId:modules['social-media-content'].id,actionId:actions.update.id}});

    const lockedRow=await make('Synthetic locked content'),lockedOp=await approved('social_planner.update_brief',{id:lockedRow.id,changes:{title:'Synthetic locked outcome'},reason:'Synthetic content receipt fence'},'social-content-lock');
    const blocker=new pg.Client({...options,database}),probe=new pg.Client({...options,database});await blocker.connect();await probe.connect();let inFlight;
    try{
      await blocker.query('BEGIN');await blocker.query('LOCK TABLE mcp_business_receipts IN SHARE MODE');inFlight=executeMcpOperation(tokens[1],lockedOp.id);let waiting=false;const deadline=Date.now()+10000;
      while(Date.now()<deadline){const result=await probe.query("SELECT EXISTS(SELECT 1 FROM pg_locks WHERE relation='mcp_business_receipts'::regclass AND mode='RowExclusiveLock' AND NOT granted) AS waiting");if(result.rows[0].waiting){waiting=true;break;}await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(waiting,true);
      await probe.query("SET lock_timeout='200ms'");await assert.rejects(probe.query("UPDATE social_media_contents SET title='Must not race the receipt' WHERE id=$1",[lockedRow.id]),error=>error.code==='55P03');assert.equal((await recoverMcpOperation(tokens[1],lockedOp.id)).recovery.state,'business-transaction-in-flight');await blocker.query('COMMIT');assert.equal((await inFlight).status,'succeeded');assert.equal(await receiptCount(),++receipts);
    }finally{await blocker.query('ROLLBACK').catch(()=>{});if(inFlight)await inFlight.catch(()=>{});await blocker.end();await probe.end();}
    const raceRow=await make('Synthetic native edit race'),raceOp=await approved('social_planner.update_brief',{id:raceRow.id,changes:{title:'Must not overwrite racing native edit'},reason:'Synthetic exact source race'},'social-native-race');let enter,release;const entered=new Promise(resolve=>enter=resolve),gate=new Promise(resolve=>release=resolve);pause={method:'PUT',path:'/api/social-media/content/'+raceRow.id,enter,wait:gate};
    const race=executeMcpOperation(tokens[1],raceOp.id);try{await entered;const native=await fetch(base+'/api/social-media/content/'+raceRow.id,{method:'PUT',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({title:'Synthetic preserved native edit'})});assert.equal(native.status,200);pause=null;release();const result=await race;assert.equal(result.status,'failed');assert.equal((await m.SocialMediaContent.findByPk(raceRow.id)).title,'Synthetic preserved native edit');assert.equal(await receiptCount(),receipts);}finally{pause=null;release();await race.catch(()=>{});}
    const concurrentDraft=randomUUID(),concurrent=[];for(const label of ['A','B'])concurrent.push(await approved('social_planner.create',{draftId:concurrentDraft,data:{...data,title:'Synthetic concurrent draft '+label},reason:'Synthetic same draft race'},'social-draft-race-'+label));
    const results=await Promise.all(concurrent.map(op=>executeMcpOperation(tokens[1],op.id)));assert.equal(results.filter(result=>result.status==='succeeded').length,1);assert.equal(await m.SocialMediaContent.count({where:{title:['Synthetic concurrent draft A','Synthetic concurrent draft B']}}),1);assert.equal(await receiptCount(),++receipts);
    await sequelize.query("UPDATE mcp_operations SET created_at=now()-interval '10 days',finished_at=now()-interval '10 days' WHERE id=:id",{replacements:{id:createOp.id}});const repeat=await approved('social_planner.create',{draftId:createInput.draftId,data:{...data,title:'Synthetic retained draft must not reinsert'},reason:'Synthetic retained creation identity'},'social-retained-draft'),beforeRepeat=await snapshot();assert.equal((await executeMcpOperation(tokens[1],repeat.id)).status,'failed');assert.equal(await snapshot(),beforeRepeat);assert.equal(await receiptCount(),receipts);
    await m.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:modules['social-media-content'].id,actionId:actions.create.id}});await assert.rejects(readCapability(tokens[2],'social_planner.preview',{mode:'create',data}),error=>error.status===403);assert.equal((await readCapability(tokens[2],'social_planner.preview',{mode:'update_brief',id:lockedRow.id,changes:{idea:'Synthetic permitted preview'}})).status,200);assert.equal((await readCapability(tokens[5],'social_planner.preview',{mode:'create',data})).status,200);
    await assert.rejects(socialDraftDown({context:sequelize.getQueryInterface()}),/creation history exists/);

    const ui=await fetch(base+'/api/social-media/content',{method:'POST',headers:{cookie:'token='+session,'content-type':'application/json'},body:JSON.stringify({...data,title:'Synthetic original UI idea',createdBy:4,status:'published'})});assert.equal(ui.status,201);const uiItem=(await ui.json()).item;assert.equal(uiItem.createdBy,1);assert.equal(uiItem.status,'idea');assert.equal(await receiptCount(),receipts);assert.equal(remoteFetches,0);assert.equal(await m.AssistantManagerTaskLog.count(),0);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(sequelize)await sequelize.close();
    if(!/^codex_mcp_social_writes_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable social database');await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
