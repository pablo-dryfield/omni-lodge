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
import {up as recurringUp} from '../src/migrations/202612310005-mcp-finance-recurring-drafts.ts';

test('Social Media Planner reads preserve complete pagination, native authority and zero business mutations',async()=>{
  const options=localPgOptions(),admin=new pg.Client(options);await admin.connect();
  const database='codex_mcp_social_reads_'+randomBytes(6).toString('hex');let sequelize,server,originalFetch;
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
    await up({context:sequelize.getQueryInterface()});await receiptUp({context:sequelize.getQueryInterface()});await draftUp({context:sequelize.getQueryInterface()});await ledgerUp({context:sequelize.getQueryInterface()});await budgetUp({context:sequelize.getQueryInterface()});await recurringUp({context:sequelize.getQueryInterface()});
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
    for(const[key,value]of [['MCP_INTEGRATION_ENABLED','true'],['MCP_WRITES_ENABLED','false'],['MCP_COMPANY_ID',randomUUID()]])await m.ConfigValue.create({key,value});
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
    const tokens={};for(const id of [1,2,3,4,5])tokens[id]=await connect(id,false);
    let pause=null,loseResponse=null;
    const app=express();app.use(express.json());app.use(cookieParser());const {runInRequestContext}=await import('../src/services/requestContextService.ts');app.use((_req,_res,next)=>runInRequestContext(()=>next()));
    app.use((req,res,next)=>{if(loseResponse&&req.method===loseResponse.method&&req.path===loseResponse.path&&req.get('user-agent')==='OmniLodge-MCP/1'){const send=res.send.bind(res);res.send=body=>{if(res.statusCode>=200&&res.statusCode<300){loseResponse=null;res.status(500);return send('Synthetic lost acknowledgement after business commit');}return send(body);};}next();});
    app.use(async(req,_res,next)=>{if(pause&&req.method===pause.method&&req.path===pause.path&&req.get('user-agent')==='OmniLodge-MCP/1'){pause.enter();await pause.wait;}next();});
    app.use('/api/social-media',(await import('../src/routes/socialMediaRoutes.ts')).default);app.use((error,_req,res,_next)=>res.status(error.status??500).json({message:error.message}));
    server=app.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));process.env.PORT=String(server.address().port);
    const base='http://127.0.0.1:'+process.env.PORT,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600});
    const {readCapability,getCapability}=await import('../src/services/mcp/capabilities.ts');
    for(const name of ['SocialMediaContent','SocialMediaContentAsset','AuditLog','AssistantManagerTaskLog'])m[name]=(await import(`../src/models/${name}.ts`)).default;
    for(const[key,value]of [['SOCIAL_MEDIA_API_PAGE_SIZE','2'],['SOCIAL_MEDIA_API_MAX_PAGE_SIZE','3']])await m.ConfigValue.create({key,value});
    await m.User.update({profilePhotoPath:'/private/synthetic/photo.png'},{where:{id:1}});
    const statuses=['idea','planned','in_production','ready','published','archived'],records=[];
    for(const[order,status]of statuses.entries())records.push(await m.SocialMediaContent.create({title:'Synthetic '+status,idea:'Original brief '+status,onVideoCaptions:'Caption '+status,platformCaption:'Public caption '+status,hashtags:['krakow','synthetic'],targetPlatforms:status==='archived'?['tiktok']:['instagram','tiktok'],status,scheduledAt:'2026-12-20',createdBy:1,producedBy:status==='ready'?2:null,publishedBy:status==='published'?2:null,publishedAt:status==='published'?new Date('2026-12-20T20:00:00Z'):null,publishedTaskLogId:status==='published'?777:null,archivedAt:status==='archived'?new Date('2026-12-21T12:00:00Z'):null,createdAt:new Date('2026-12-01T12:00:00Z'),updatedAt:new Date('2026-12-20T12:00:00Z')}));
    records.push(await m.SocialMediaContent.create({title:'Synthetic early idea',idea:'Early idea brief',status:'idea',scheduledAt:'2026-12-01',createdBy:null,createdAt:new Date('2026-12-01T12:00:00Z'),updatedAt:new Date('2026-12-20T12:00:00Z')}));
    records.push(await m.SocialMediaContent.create({title:'Synthetic unscheduled idea',idea:'Unscheduled idea brief',status:'idea',scheduledAt:null,createdBy:1,createdAt:new Date('2026-12-01T12:00:00Z'),updatedAt:new Date('2026-12-20T12:00:00Z')}));
    const kind=(await import('../src/models/SocialMediaContentAsset.ts')).SOCIAL_MEDIA_CONTENT_ASSET_KINDS[0];
    await m.SocialMediaContentAsset.create({contentId:records[4].id,kind,driveFileId:'synthetic-provider-file-id',originalName:'Synthetic media metadata.mp4',mimeType:'video/mp4',sizeBytes:12345,webViewUrl:'https://example.invalid/media?access_token=synthetic-secret',uploadedBy:1});
    const snapshot=async()=>{const out={};for(const name of ['SocialMediaContent','SocialMediaContentAsset','AuditLog','AssistantManagerTaskLog'])out[name]=(await m[name].findAll({order:[[m[name].primaryKeyAttribute,'ASC']]})).map(row=>row.toJSON());out.users=(await m.User.findAll({attributes:['id','firstName','lastName','status','approved','userTypeId','profilePhotoPath'],order:[['id','ASC']]})).map(row=>row.toJSON());out.config=(await m.ConfigValue.findAll({order:[['key','ASC']]})).map(row=>row.toJSON());out.receipts=(await sequelize.query('SELECT count(*)::int AS count FROM mcp_business_receipts'))[0][0].count;return JSON.stringify(out);};
    const call=async(name,input={},actor=1)=>{const before=await snapshot(),result=await readCapability(tokens[actor],name,input);assert.equal(result.status,200);assert.equal(await snapshot(),before,'A planner read changed business data');return result.data;};
    const beforeLegacy=await snapshot(),legacy=await fetch(base+'/api/social-media/content',{headers:{cookie:'token='+session}});assert.equal(legacy.status,200);const board=await legacy.json();assert.equal(board.total,7);assert.equal(board.items.length,7);assert.equal(board.hasMore,undefined);assert.equal(await snapshot(),beforeLegacy);
    const ids=[],pages=[];let offset=0;for(let n=0;n<10;n++){const data=await call('social_planner.content',{offset});assert.equal(data.total,7);assert.equal(data.limit,2);assert.equal(data.counts.idea,3);assert.equal(data.counts.archived,0);assert.ok(data.items.length<=2);ids.push(...data.items.map(row=>row.id));pages.push(data);if(!data.hasMore)break;assert.equal(data.nextOffset,offset+data.items.length);offset=data.nextOffset;}assert.equal(ids.length,7);assert.equal(new Set(ids).size,7);assert.deepEqual(ids,board.items.map(row=>row.id));assert.equal(pages[0].items[0].title,'Synthetic early idea');
    const summary=await call('social_planner.content_summary',{});assert.equal(summary.total,7);assert.equal(summary.items.length,0);assert.equal(summary.summaryOnly,true);assert.equal(summary.counts.idea,3);assert.equal((await call('social_planner.content_summary',{includeArchived:true})).total,8);assert.equal((await call('social_planner.content_summary',{status:'published'})).total,1);assert.equal((await call('social_planner.content_summary',{platform:'instagram',status:'archived'})).total,0);
    const empty=await call('social_planner.content',{search:'Missing synthetic idea',offset:0});assert.equal(empty.total,0);assert.equal(empty.items.length,0);assert.ok(Object.values(empty.counts).every(count=>count===0));
    const details=await call('social_planner.content_details',{id:records[4].id});assert.equal(details.item.publishedTaskLogId,777);assert.equal(details.item.assets.length,1);assert.equal(details.item.assets[0].originalName,'Synthetic media metadata.mp4');assert.equal(details.item.assets[0].sizeBytes,12345);assert.equal(details.item.assets[0].webViewUrl,'[credential-bearing link removed]');assert.equal(details.item.createdByUser.hasStoredProfilePhoto,true);assert.equal(JSON.stringify(details).includes('/private/synthetic/photo.png'),false);assert.equal(JSON.stringify(details).includes('password'),false);assert.equal((await call('social_planner.content_details',{id:records[5].id})).item.status,'archived');
    const selected=[];offset=0;for(let n=0;n<10;n++){const data=await call('social_planner.selectable_content',{offset});assert.equal(data.total,7);selected.push(...data.items);if(!data.hasMore)break;offset=data.nextOffset;}assert.equal(new Set(selected.map(row=>row.id)).size,7);assert.ok(selected.some(row=>row.status==='idea'&&row.isTaskReady===false));assert.ok(selected.some(row=>row.status==='ready'&&row.isTaskReady===true));assert.ok(selected.every(row=>row.status!=='archived'));
    const contributors=await call('social_planner.contributors',{offset:0},2);assert.equal(contributors.items.length,2);assert.equal(contributors.total,5);assert.equal(contributors.hasMore,true);assert.equal(JSON.stringify(contributors).includes('profilePhotoPath'),false);assert.equal(JSON.stringify(contributors).includes('email'),false);
    for(const name of ['social_planner.content','social_planner.content_summary','social_planner.content_details','social_planner.selectable_content'])assert.equal(getCapability(name).risk,'read');
    assert.equal((await call('social_planner.content',{offset:0},3)).total,7);await assert.rejects(readCapability(tokens[3],'social_planner.contributors',{offset:0}),error=>error.status===403);await assert.rejects(readCapability(tokens[4],'social_planner.content',{offset:0}),error=>error.status===403);
    await m.UserTypeProductType.create({userTypeId:3,productTypeId:700});await assert.rejects(readCapability(tokens[3],'social_planner.content_summary',{}),error=>error.status===403);await m.UserTypeProductType.destroy({where:{userTypeId:3,productTypeId:700}});
    await m.RolePagePermission.update({canView:false},{where:{userTypeId:3,pageId:page.id}});await assert.rejects(readCapability(tokens[3],'social_planner.content',{offset:0}),error=>error.status===403);await m.RolePagePermission.update({canView:true},{where:{userTypeId:3,pageId:page.id}});
    await m.RoleModulePermission.update({allowed:false},{where:{userTypeId:3,moduleId:modules['social-media-content'].id,actionId:actions.view.id}});await assert.rejects(readCapability(tokens[3],'social_planner.content_summary',{}),error=>error.status===403);await m.RoleModulePermission.update({allowed:true},{where:{userTypeId:3,moduleId:modules['social-media-content'].id,actionId:actions.view.id}});
    await m.ConfigValue.update({value:'1'},{where:{key:'SOCIAL_MEDIA_API_PAGE_SIZE'}});assert.equal((await call('social_planner.content',{offset:0})).items.length,1);await m.ConfigValue.update({value:'1'},{where:{key:'SOCIAL_MEDIA_API_MAX_PAGE_SIZE'}});const beforeLimit=await snapshot();await assert.rejects(readCapability(tokens[1],'social_planner.content',{limit:2,offset:0}),error=>error.status===400);assert.equal(await snapshot(),beforeLimit);await m.ConfigValue.update({value:'3'},{where:{key:'SOCIAL_MEDIA_API_MAX_PAGE_SIZE'}});
    const stale=await provider.verifyAccessToken(tokens[3]);await sequelize.query('UPDATE mcp_grants SET revoked_at=now() WHERE id=:id',{replacements:{id:stale.extra.grantId}});await assert.rejects(readCapability(tokens[3],'social_planner.content_summary',{}),error=>error instanceof InvalidTokenError);assert.equal(remoteFetches,0);assert.equal(await m.AssistantManagerTaskLog.count(),0);assert.equal(await m.AuditLog.count(),0);assert.equal((await sequelize.query('SELECT count(*)::int AS count FROM mcp_business_receipts'))[0][0].count,0);
  }finally{
    if(originalFetch)globalThis.fetch=originalFetch;if(server){server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}if(sequelize)await sequelize.close();
    if(!/^codex_mcp_social_reads_[a-f0-9]{12}$/.test(database))throw new Error('Unexpected disposable social database');await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`);await admin.end();
  }
});
