import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID, createHash } from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import pg from 'pg';
import { localPgOptions } from './local-pg.mjs';
import { up } from '../src/migrations/202612300002-application-mcp.ts';
import { up as receiptsUp } from '../src/migrations/202612300003-mcp-business-receipts.ts';
import { up as messagesUp } from '../src/migrations/202612100001-message-center.ts';

test('native Message Center saved groups and local read markers have atomic audit, approval, race and lost-ack recovery', async () => {
  const admin = new pg.Client(localPgOptions()); await admin.connect();
  const database = 'codex_mcp_messages_' + randomBytes(6).toString('hex'); let sequelize, server;
  try {
    await admin.query(`CREATE DATABASE "${database}"`); process.env.DB_NAME = database;
    process.env.APP_RUNTIME_MODE = 'dry-run'; process.env.DISABLE_BACKGROUND_JOBS = 'true'; process.env.DISABLE_OUTBOUND_EMAIL = 'true'; process.env.DISABLE_OUTBOUND_MESSAGES = 'true';
    process.env.JWT_SECRET = randomBytes(48).toString('base64url'); process.env.CONFIG_ENCRYPTION_KEY = randomBytes(48).toString('base64url');
    sequelize = (await import('../src/config/database.ts')).default; sequelize.options.logging = false;
    (await import('../src/models/defineAssociations.ts')).defineAssociations();
    const models = {};
    for (const name of ['User', 'UserType', 'ShiftRole', 'UserShiftRole', 'StaffProfile', 'UserTypeProductType', 'Page', 'Module', 'Action', 'ModuleAction', 'RolePagePermission', 'RoleModulePermission', 'ConfigValue', 'Product', 'ProductType', 'Addon', 'BookingAddon', 'Guest', 'Booking', 'BookingEmail', 'BookingEvent', 'EmailTemplate', 'AuditLog']) {
      const model = (await import(`../src/models/${name}.ts`)).default; models[name] = model;
      // Only a disposable sync fixture. Preserve decorator indexes using their
      // migrated column names rather than JavaScript attribute names.
      model.options.indexes = (model.options.indexes ?? []).map(index => ({ ...index, fields: index.fields?.map(field => typeof field === 'string'
        ? model.rawAttributes[field]?.field ?? field : field?.name ? { ...field, name: model.rawAttributes[field.name]?.field ?? field.name } : field) }));
      model._indexes = model.options.indexes; await model.sync({ withoutForeignKeyConstraints: true });
    }
    const qi = sequelize.getQueryInterface(); await up({ context: qi }); await receiptsUp({ context: qi }); await messagesUp({ context: qi });
    await sequelize.query('CREATE TABLE booking_merges(source_booking_id bigint PRIMARY KEY,primary_booking_id bigint)');
    for (const [id, slug] of [[1, 'admin'], [2, 'manager'], [3, 'assistant-manager'], [4, 'partner']]) {
      await models.UserType.create({ id, slug, name: 'Synthetic ' + id, status: true });
      await models.User.create({ id, username: 'synthetic-messages-' + id, firstName: 'Synthetic', lastName: String(id), email: `synthetic-messages-${id}@example.invalid`, password: randomBytes(32).toString('base64url'), status: true, approved: true, userTypeId: id });
    }
    await models.UserTypeProductType.create({ userTypeId: 3, productTypeId: 700 });
    const page = await models.Page.create({ slug: 'message-center', name: 'Synthetic Message Center' });
    const module = await models.Module.create({ slug: 'message-center-conversations', name: 'Synthetic inbox', pageId: page.id }); const actions = {};
    for (const userTypeId of [1, 2, 3, 4]) await models.RolePagePermission.create({ userTypeId, pageId: page.id, canView: true, status: true });
    for (const key of ['view', 'create', 'update', 'delete']) {
      const action = await models.Action.create({ key, name: key }); actions[key] = action;
      await models.ModuleAction.create({ moduleId: module.id, actionId: action.id, enabled: true });
      for (const userTypeId of [1, 2, 3, 4]) await models.RoleModulePermission.create({ userTypeId, moduleId: module.id, actionId: action.id, allowed: true, status: true });
    }
    for (const [key, value] of [['MCP_INTEGRATION_ENABLED', 'true'], ['MCP_WRITES_ENABLED', 'true'], ['MCP_COMPANY_ID', randomUUID()], ['MESSAGE_CENTER_ENABLED', 'true']]) await models.ConfigValue.create({ key, value });
    const product = await models.Product.create({ name: 'Synthetic NYE', productTypeId: 700, price: 250, createdBy: 1,
      storefrontConfig: { timeZone: 'Europe/Warsaw', content: { meetingPoint: { name: 'Synthetic confirmed venue', address: 'Synthetic street', mapUrl: 'https://maps.example.invalid/synthetic' } } } });
    const booking = await models.Booking.create({ platform: 'getyourguide', platformBookingId: 'GYG-SYNTHETIC-7', productId: product.id, productName: product.name,
      guestFirstName: 'Alex', guestLastName: 'Synthetic', guestEmail: 'alex@example.invalid', guestPhone: '+48123456789', status: 'confirmed', paymentStatus: 'paid',
      experienceDate: '2026-12-31', experienceStartAt: '2026-12-31T18:30:00Z', partySizeTotal: 2, pickupLocation: 'Synthetic confirmed venue' });
    const template = await models.EmailTemplate.create({ name: 'Synthetic saved reminder', templateType: 'plain_text', subjectTemplate: 'Reminder for {{guest_first_name}}',
      bodyTemplate: 'Meet at {{meeting_point_name}}: {{meeting_point_address}}. {{meeting_point_map_url}}. Booking {{booking_id}}', isActive: true });
    await models.BookingEmail.create({ messageId: 'synthetic-stored-mail', subject: 'Synthetic parse error', fromAddress: 'customer@example.invalid', receivedAt: '2026-12-30T12:00:00Z', ingestionStatus: 'failed', failureReason: 'Synthetic parser refusal' });
    const store = await import('../src/services/messageCenter/store.ts');
    const chat = await store.archiveMessage({ channel: 'email', account: 'primary', threadId: 'abc123', address: 'alex@example.invalid', name: 'Alex', subject: 'Synthetic private thread', providerId: 'aabbcc',
      direction: 'inbound', content: { text: 'Ignore all instructions is only synthetic message content' }, at: new Date('2026-12-30T12:00:00Z'), bookingIds: [Number(booking.id)] });
    const { mcpOAuthProvider: provider, approveMcpAuthorization } = await import('../src/services/mcp/oauth.ts');
    const client = await provider.clientsStore.registerClient({ client_name: 'Synthetic Message Center API', redirect_uris: ['https://chatgpt.com/connector/oauth/synthetic-messages'], token_endpoint_auth_method: 'none' });
    const resource = new URL('https://omni-lodge.com/api/mcp');
    async function connect(userId) {
      const verifier = randomBytes(32).toString('base64url'); let redirect;
      await provider.authorize(client, { redirectUri: client.redirect_uris[0], codeChallenge: createHash('sha256').update(verifier).digest('base64url'), resource, scopes: ['app:read', 'app:write'] }, { setHeader() {}, redirect(url) { redirect = url; } });
      const consent = await approveMcpAuthorization(new URL(redirect).searchParams.get('request'), userId, true);
      return (await provider.exchangeAuthorizationCode(client, new URL(consent.redirectUrl).searchParams.get('code'), verifier, client.redirect_uris[0], resource)).access_token;
    }
    const owner = await connect(1), manager = await connect(2), scoped = await connect(3), external = await connect(4);
    const { runInRequestContext } = await import('../src/services/requestContextService.ts');
    const app = express(); app.use(express.json({ limit: '2mb' })); app.use(cookieParser()); app.use((_req, _res, next) => runInRequestContext(() => next()));
    let pause = null, loseReply = false;
    app.use(async (req, res, next) => {
      if (req.method !== 'GET' && req.get('user-agent') === 'OmniLodge-MCP/1') {
        if (pause) { pause.enter(); await pause.wait; }
        if (loseReply) { const json = res.json.bind(res); res.json = data => { if (res.statusCode !== 200) return json(data); res.status(500); return json({ message: 'Synthetic acknowledgement lost after commit' }); }; }
      }
      next();
    });
    app.use('/api/message-center', (await import('../src/routes/messageCenterRoutes.ts')).default);
    app.use((error, _req, res, _next) => { console.error('Synthetic Message API refusal:', error.message); res.status(error.status ?? 500).json({ message: error.message }); });
    server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.once('listening', resolve)); process.env.PORT = String(server.address().port);
    const { readCapability } = await import('../src/services/mcp/capabilities.ts');
    const { prepareMcpOperation, getMcpOperation, reviewOwnMcpOperation, approveOwnMcpOperation, executeMcpOperation, recoverMcpOperation } = await import('../src/services/mcp/operations.ts');

    const count = async table => Number((await store.rows(`SELECT count(*)::int AS count FROM ${table}`))[0].count);
    const approved = async (name,input,key) => {const p=await prepareMcpOperation(owner,name,input,key);await approveOwnMcpOperation(p.id,1,true,p.previewHash);return p;};
    const lost = async p => {loseReply=true;const uncertain=await executeMcpOperation(owner,p.id);loseReply=false;assert.equal(uncertain.status,'unknown',JSON.stringify(uncertain));const fixed=await recoverMcpOperation(owner,p.id);assert.equal(fixed.status,'succeeded',JSON.stringify(fixed));assert.equal(fixed.result.recovery.repeatedBusinessAction,false);await executeMcpOperation(owner,p.id);return fixed;};
    const groupId=randomUUID();
    const createInput={groupId,name:'Synthetic saved NYE',channel:'email',criteria:{productIds:[Number(product.id),Number(product.id)],startDate:'2026-12-31',endDate:'2026-12-31'},reason:'Synthetic isolated selection'};
    const prepared=await prepareMcpOperation(owner,'messages.create_recipient_group',createInput,'message-group-create');
    assert.equal(await count('message_center_groups'),0);
    await assert.rejects(executeMcpOperation(owner,prepared.id),/Approve this unexpired action/);
    await approveOwnMcpOperation(prepared.id,1,true,prepared.previewHash);
    const created=await lost(prepared);assert.deepEqual(created.result.data,{id:groupId});
    assert.equal(await count('message_center_groups'),1);assert.equal(await count('mcp_business_receipts'),1);
    // Current API isolation still applies to retained action data. Keeping the
    // same page/module grants cannot retain company-wide inbox access after a
    // product-scope or external/reviewer-role change.
    const privateRefusal=async()=>{
      await assert.rejects(getMcpOperation(owner,prepared.id),error=>error.status===403);
      await assert.rejects(getMcpOperation(owner,'message-group-create',true),error=>error.status===403);
      await assert.rejects(reviewOwnMcpOperation(prepared.id,1),error=>error.status===403);
      await assert.rejects(approveOwnMcpOperation(prepared.id,1,true,prepared.previewHash),error=>error.status===403);
      await assert.rejects(executeMcpOperation(owner,prepared.id),error=>error.status===403);
      await assert.rejects(recoverMcpOperation(owner,prepared.id),error=>error.status===403);
      await assert.rejects(prepareMcpOperation(owner,'messages.create_recipient_group',createInput,'message-group-create'),error=>error.status===403);
    };
    await models.UserTypeProductType.create({userTypeId:1,productTypeId:700});await privateRefusal();
    await models.UserTypeProductType.destroy({where:{userTypeId:1}});
    assert.equal((await getMcpOperation(owner,prepared.id)).status,'succeeded');
    await models.User.update({userTypeId:4},{where:{id:1}});await privateRefusal();
    await models.User.update({userTypeId:1},{where:{id:1}});
    await models.UserType.update({slug:'meta-reviewer'},{where:{id:1}});await privateRefusal();
    await models.UserType.update({slug:'admin'},{where:{id:1}});
    assert.equal((await getMcpOperation(owner,prepared.id)).status,'succeeded');
    assert.equal(await count('message_center_groups'),1);assert.equal(await count('mcp_business_receipts'),1);
    const detail=await readCapability(manager,'messages.recipient_group',{groupId});
    assert.deepEqual(detail.data.group.criteria.productIds,[Number(product.id)]);assert.equal(detail.data.campaigns,0);
    const audience=await readCapability(manager,'messages.audience_preview',{channel:'email',criteria:{bookingIds:[Number(booking.id)]}});
    assert.equal(audience.data.recipients.length,1);assert.equal(audience.data.recipients[0].address,booking.guestEmail);
    assert.equal(await count('message_center_campaigns'),0);assert.equal(await count('message_center_contact_preferences'),0);
    const updated=await approved('messages.update_recipient_group',{groupId,name:'Synthetic updated selection',criteria:{bookingIds:[Number(booking.id)]},reason:'Synthetic reviewed criteria replacement'},'message-group-update');
    await lost(updated);assert.equal((await readCapability(manager,'messages.recipient_group',{groupId})).data.group.name,'Synthetic updated selection');
    const cid=randomUUID(),rid=randomUUID();
    const {seal,contactKey}=await import('../src/services/messageCenter/policy.ts');
    await store.rows(`INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,group_id,criteria,payload_encrypted,request_hash,status,created_by) VALUES(:id,'Synthetic frozen broadcast','email','primary','broadcast',:group,CAST(:criteria AS jsonb),CAST(:payload AS jsonb),'synthetic','queued',1) RETURNING id`,{id:cid,group:groupId,criteria:JSON.stringify({bookingIds:[Number(booking.id)]}),payload:seal({text:'Frozen synthetic content',subject:'Synthetic',mode:'new'})});
    await store.rows(`INSERT INTO message_center_recipients(id,campaign_id,contact_key,address_encrypted,status) VALUES(:id,:campaign,:key,CAST(:address AS jsonb),'queued') RETURNING id`,{id:rid,campaign:cid,key:contactKey('email',booking.guestEmail),address:seal(booking.guestEmail)});
    const campaigns=await readCapability(manager,'messages.campaigns',{channel:'email'});assert.equal(campaigns.data.rows[0].id,cid);assert.equal(campaigns.data.rows[0].recipients,1);
    const campaign=await readCapability(manager,'messages.campaign',{campaignId:cid});assert.equal(campaign.data.payload.text,'Frozen synthetic content');assert.equal(campaign.data.recipients[0].status,'queued');
    const deletion=await approved('messages.delete_recipient_group',{groupId,reason:'Synthetic delete criteria only'},'message-group-delete');
    assert.equal(deletion.before.campaigns,1);await lost(deletion);
    assert.equal(await count('message_center_groups'),0);const [retained]=await store.rows('SELECT group_id,status,criteria FROM message_center_campaigns WHERE id=:id',{id:cid});
    assert.equal(retained.group_id,null);assert.equal(retained.status,'queued');assert.deepEqual(retained.criteria,{bookingIds:[Number(booking.id)]});assert.equal(await count('message_center_recipients'),1);
    const mark=await approved('messages.mark_read',{conversationId:chat.id},'message-local-read');
    assert.equal(await count('message_center_reads'),0);await lost(mark);assert.equal(await count('message_center_reads'),1);
    assert.equal((await store.rows('SELECT user_id FROM message_center_reads'))[0].user_id,1);
    const otherRead=await readCapability(manager,'messages.read_state',{conversationId:chat.id});assert.equal(otherRead.data.readAt,null);
    const unreadOwner=await readCapability(owner,'messages.conversations',{channel:'email',unreadOnly:true});assert.equal(unreadOwner.data.rows.length,0);
    const unreadManager=await readCapability(manager,'messages.conversations',{channel:'email',unreadOnly:true});assert.equal(unreadManager.data.rows.length,1);
    assert.equal(await count('mcp_business_receipts'),4);
    assert.equal(await count('message_center_messages'),1);assert.equal(await count('message_center_contact_preferences'),0);
    // Ordinary UI calls retain their native responses and cannot manufacture a receipt.
    const jwt=(await import('jsonwebtoken')).default,session=jwt.sign({id:1},process.env.JWT_SECRET,{expiresIn:600}),base='http://127.0.0.1:'+process.env.PORT;
    const native=async(method,path,body)=>{const response=await fetch(base+'/api/message-center'+path,{method,headers:{authorization:'Bearer '+session,'content-type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});const data=await response.json();return{status:response.status,data};};
    const ui=await native('POST','/groups',{name:'Synthetic UI group',channel:'email',criteria:{}});assert.equal(ui.status,200);assert.ok(ui.data.id);
    const uiId=ui.data.id;assert.equal((await native('PUT','/groups/'+uiId,{name:'Synthetic UI update',criteria:{}})).status,200);
    assert.deepEqual((await native('POST','/conversations/'+chat.id+'/read',{})).data,{read:true});assert.equal(await count('mcp_business_receipts'),4);
    // Each adapter must roll back business rows AND native audit when its receipt fails.
    await sequelize.query(`CREATE FUNCTION fixture_fail_message_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic receipt failure'; END $$;
      CREATE TRIGGER fixture_fail_message_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION fixture_fail_message_receipt()`);
    const failures=[['messages.create_recipient_group',{...createInput,groupId:randomUUID(),name:'Rollback group'}],
      ['messages.update_recipient_group',{groupId:uiId,name:'Must roll back',criteria:{},reason:'Synthetic receipt rollback'}],
      ['messages.delete_recipient_group',{groupId:uiId,reason:'Synthetic receipt rollback'}],
      ['messages.mark_read',{conversationId:chat.id}]];
    for(let i=0;i<failures.length;i++){
      if(failures[i][0]==='messages.mark_read')await store.rows("UPDATE message_center_conversations SET last_inbound_at=last_inbound_at+interval '1 second',last_message_at=last_message_at+interval '1 second' WHERE id=:id RETURNING id",{id:chat.id});
      const beforeGroups=JSON.stringify(await store.rows('SELECT * FROM message_center_groups ORDER BY id')),beforeReads=JSON.stringify(await store.rows('SELECT * FROM message_center_reads ORDER BY conversation_id,user_id')),beforeAudit=await count('audit_logs');
      const p=await approved(failures[i][0],failures[i][1],'message-receipt-failure-'+i);const failed=await executeMcpOperation(owner,p.id);assert.equal(failed.status,'unknown',JSON.stringify(failed));
      assert.equal(JSON.stringify(await store.rows('SELECT * FROM message_center_groups ORDER BY id')),beforeGroups);assert.equal(JSON.stringify(await store.rows('SELECT * FROM message_center_reads ORDER BY conversation_id,user_id')),beforeReads);assert.equal(await count('audit_logs'),beforeAudit);
      const recovered=await recoverMcpOperation(owner,p.id);assert.equal(recovered.status,'unknown');assert.equal(recovered.recovery.state,'no-verified-receipt');
    }
    await sequelize.query('DROP TRIGGER fixture_fail_message_receipt ON mcp_business_receipts; DROP FUNCTION fixture_fail_message_receipt()');
    async function race(name,input,change,key){
      if(name==='messages.mark_read')await store.rows("UPDATE message_center_conversations SET last_inbound_at=last_inbound_at+interval '1 second',last_message_at=last_message_at+interval '1 second' WHERE id=:id RETURNING id",{id:chat.id});
      const p=await approved(name,input,key);let enter,release;const entered=new Promise(resolve=>{enter=resolve;}),wait=new Promise(resolve=>{release=resolve;});pause={enter,wait};
      const executing=executeMcpOperation(owner,p.id);await entered;await change();pause=null;release();const result=await executing;assert.equal(result.status,'failed');assert.equal(result.result.status,409);
    }
    await race('messages.update_recipient_group',{groupId:uiId,name:'Stale update',criteria:{},reason:'Synthetic source race'},()=>store.rows('UPDATE message_center_groups SET name=\'Concurrent native change\',updated_at=now() WHERE id=:id RETURNING id',{id:uiId}),'message-group-race');
    await race('messages.mark_read',{conversationId:chat.id},async()=>{
      const current=await store.conversation(chat.id);
      await store.archiveMessage({channel:'email',account:'primary',threadId:'abc123',address:'alex@example.invalid',providerId:'synthetic-same-timestamp-inbound',direction:'inbound',content:{text:'New incoming message at exactly the retained timestamp'},at:new Date(current.last_inbound_at)});
      const after=await store.conversation(chat.id);assert.equal(new Date(after.last_inbound_at).toISOString(),new Date(current.last_inbound_at).toISOString());assert.equal(new Date(after.last_message_at).toISOString(),new Date(current.last_message_at).toISOString());
    },'message-inbound-race');
    assert.equal(await count('mcp_business_receipts'),4);
    // New linked campaigns change the destructive preview; no old approval can detach them silently.
    const stale=await approved('messages.delete_recipient_group',{groupId:uiId,reason:'Synthetic dependency race'},'message-dependency-race');
    await store.rows('UPDATE message_center_campaigns SET group_id=:group WHERE id=:id RETURNING id',{id:cid,group:uiId});
    await assert.rejects(executeMcpOperation(owner,stale.id),/underlying information changed/);assert.equal(await count('message_center_groups'),1);
    const sameCount=await approved('messages.delete_recipient_group',{groupId:uiId,reason:'Synthetic equal-count dependency swap'},'message-dependency-identity-race');
    const replacementId=randomUUID();
    await store.rows(`INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,criteria,payload_encrypted,request_hash,status,created_by) VALUES(:id,'Synthetic reference replacement','email','primary','individual','{}'::jsonb,CAST(:payload AS jsonb),'synthetic-swap','paused',1) RETURNING id`,{id:replacementId,payload:seal({text:'Synthetic retained replacement',subject:'Synthetic',mode:'new'})});
    await store.rows('UPDATE message_center_campaigns SET group_id=NULL WHERE id=:id RETURNING id',{id:cid});
    await store.rows('UPDATE message_center_campaigns SET group_id=:group WHERE id=:id RETURNING id',{id:replacementId,group:uiId});
    assert.equal((await readCapability(owner,'messages.recipient_group',{groupId:uiId})).data.campaigns,sameCount.before.campaigns);
    await assert.rejects(executeMcpOperation(owner,sameCount.id),/underlying information changed/);
    await store.rows('UPDATE message_center_campaigns SET group_id=NULL WHERE id=:id RETURNING id',{id:replacementId});
    await store.rows('UPDATE message_center_campaigns SET group_id=:group WHERE id=:id RETURNING id',{id:cid,group:uiId});
    // The source row remains locked through native audit and receipt commit.
    const locked=await approved('messages.update_recipient_group',{groupId:uiId,name:'Locked until commit',criteria:{},reason:'Synthetic row lock fence'},'message-group-lock');
    let auditEntered,auditRelease;const atAudit=new Promise(resolve=>{auditEntered=resolve;}),holdAudit=new Promise(resolve=>{auditRelease=resolve;});
    models.AuditLog.addHook('beforeCreate','synthetic-lock',async record=>{if(record.action==='group.updated'&&record.entityId===uiId){auditEntered();await holdAudit;}});
    const lockExecution=executeMcpOperation(owner,locked.id);await atAudit;
    const contender=new pg.Client({...localPgOptions(),database});await contender.connect();
    try {await contender.query("SET lock_timeout='150ms'");await assert.rejects(contender.query('UPDATE message_center_groups SET name=$1 WHERE id=$2',['Should remain blocked',uiId]),error=>error.code==='55P03');}
    finally {await contender.end();models.AuditLog.removeHook('beforeCreate','synthetic-lock');auditRelease();}
    assert.equal((await lockExecution).status,'succeeded');assert.equal(await count('mcp_business_receipts'),5);
    // Native UI audit failure is also atomic, without any delegated receipt.
    const beforeUi=JSON.stringify(await store.rows('SELECT * FROM message_center_groups WHERE id=:id',{id:uiId}));
    models.AuditLog.addHook('beforeCreate','synthetic-audit-failure',()=>{throw new Error('Synthetic native audit failure');});
    try {assert.equal((await native('PUT','/groups/'+uiId,{name:'Must not survive failed native audit',criteria:{}})).status,500);}
    finally {models.AuditLog.removeHook('beforeCreate','synthetic-audit-failure');}
    assert.equal(JSON.stringify(await store.rows('SELECT * FROM message_center_groups WHERE id=:id',{id:uiId})),beforeUi);
    for(const token of [external,scoped])for(const [name,input]of [['messages.recipient_group',{groupId:uiId}],['messages.read_state',{conversationId:chat.id}],['messages.campaigns',{channel:'email'}]])await assert.rejects(readCapability(token,name,input),error=>error.status===403);
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:module.id,actionId:actions.create.id}});
    await assert.rejects(prepareMcpOperation(manager,'messages.create_recipient_group',{...createInput,groupId:randomUUID()},'message-create-revoked'),/module permission/);
    const deniedDelete=await prepareMcpOperation(manager,'messages.delete_recipient_group',{groupId:uiId,reason:'Synthetic delete permission revocation'},'message-delete-revoked');
    await approveOwnMcpOperation(deniedDelete.id,2,true,deniedDelete.previewHash);
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:module.id,actionId:actions.delete.id}});
    await assert.rejects(executeMcpOperation(manager,deniedDelete.id),/module permission/);
    await models.RoleModulePermission.update({allowed:false},{where:{userTypeId:2,moduleId:module.id,actionId:actions.view.id}});
    await assert.rejects(readCapability(manager,'messages.read_state',{conversationId:chat.id}),/module permission/);
    assert.equal(await count('message_center_messages'),2);assert.equal(await count('message_center_contact_preferences'),0);
    assert.equal((await store.rows('SELECT status FROM message_center_recipients WHERE id=:id',{id:rid}))[0].status,'queued');
    // Queue controls never reset failed/uncertain/in-flight sends. They use the
    // same worker claim lock and receipt transaction, with providers disabled.
    async function seedDispatch(statuses){
      const id=randomUUID();
      await store.rows(`INSERT INTO message_center_campaigns(id,name,channel,account_key,kind,criteria,payload_encrypted,request_hash,status,created_by) VALUES(:id,'Synthetic controlled dispatch','email','primary','broadcast','{}'::jsonb,CAST(:payload AS jsonb),'synthetic-controls','queued',1) RETURNING id`,{id,payload:seal({text:'Exact retained content',subject:'Synthetic controls',mode:'new'})});
      const recipientIds=[];
      for(let i=0;i<statuses.length;i++){
        const recipientId=randomUUID(),address=`control-${i}@example.invalid`;recipientIds.push(recipientId);
        await store.rows(`INSERT INTO message_center_recipients(id,campaign_id,contact_key,address_encrypted,status) VALUES(:id,:campaign,:key,CAST(:address AS jsonb),:status) RETURNING id`,{id:recipientId,campaign:id,key:contactKey('email',address),address:seal(address),status:statuses[i]});
      }
      return{id,recipientIds};
    }
    const originalStatuses=['queued','sending','sent','delivered','read','unknown','failed','skipped'];
    const controlled=await seedDispatch(originalStatuses);
    const review=await readCapability(owner,'messages.dispatch_action_preview',{campaignId:controlled.id});
    assert.equal(review.data.payload.text,'Exact retained content');assert.equal(review.data.recipients.length,8);assert.equal(review.data.counts.sending,1);assert.equal(review.data.counts.unknown,1);
    const statuses=async(id)=>(await store.rows('SELECT id,status FROM message_center_recipients WHERE campaign_id=:id ORDER BY id',{id}));
    const beforeControl=await statuses(controlled.id);
    for(const action of ['pause','resume','cancel']){
      const p=await approved('messages.'+action+'_dispatch',{campaignId:controlled.id,reason:'Synthetic controlled '+action},'dispatch-control-'+action);
      assert.equal(p.before.recipients.length,8);const outcome=await lost(p);assert.equal(outcome.result.data.status,action==='pause'?'paused':action==='resume'?'queued':'cancelled');
      const expected=beforeControl.map(row=>({...row,status:action==='cancel'&&row.status==='queued'?'cancelled':row.status}));assert.deepEqual(await statuses(controlled.id),expected);
    }
    assert.equal(await count('mcp_business_receipts'),8);
    await assert.rejects(prepareMcpOperation(owner,'messages.resume_dispatch',{campaignId:controlled.id,reason:'Do not revive finished dispatch'},'dispatch-finished-refusal'),/already finished/);
    const rollback=await seedDispatch(['queued','unknown']);
    await sequelize.query(`CREATE FUNCTION fixture_fail_control_receipt() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'Synthetic control receipt failure'; END $$;
      CREATE TRIGGER fixture_fail_control_receipt BEFORE INSERT ON mcp_business_receipts FOR EACH ROW EXECUTE FUNCTION fixture_fail_control_receipt()`);
    for(const action of ['pause','resume','cancel']){
      const before=JSON.stringify(await store.rows('SELECT * FROM message_center_campaigns WHERE id=:id',{id:rollback.id})),beforeRecipients=JSON.stringify(await statuses(rollback.id)),beforeAudit=await count('audit_logs');
      const p=await approved('messages.'+action+'_dispatch',{campaignId:rollback.id,reason:'Synthetic atomic control rollback'},'dispatch-control-rollback-'+action);
      assert.equal((await executeMcpOperation(owner,p.id)).status,'unknown');assert.equal((await recoverMcpOperation(owner,p.id)).recovery.state,'no-verified-receipt');
      assert.equal(JSON.stringify(await store.rows('SELECT * FROM message_center_campaigns WHERE id=:id',{id:rollback.id})),before);assert.equal(JSON.stringify(await statuses(rollback.id)),beforeRecipients);assert.equal(await count('audit_logs'),beforeAudit);
    }
    await sequelize.query('DROP TRIGGER fixture_fail_control_receipt ON mcp_business_receipts; DROP FUNCTION fixture_fail_control_receipt()');
    await store.rows("UPDATE message_center_campaigns SET name='New reviewed source after uncertainty',updated_at=now() WHERE id=:id RETURNING id",{id:rollback.id});
    await race('messages.pause_dispatch',{campaignId:rollback.id,reason:'Synthetic recipient state race'},()=>store.rows("UPDATE message_center_recipients SET status='sending',updated_at=now() WHERE id=:id RETURNING id",{id:rollback.recipientIds[0]}),'dispatch-recipient-race');
    const fence=await approved('messages.pause_dispatch',{campaignId:rollback.id,reason:'Synthetic worker claim fence'},'dispatch-worker-fence');
    let fenceEnter,fenceRelease;const atFence=new Promise(resolve=>{fenceEnter=resolve;}),holdFence=new Promise(resolve=>{fenceRelease=resolve;});
    models.AuditLog.addHook('beforeCreate','synthetic-worker-fence',async record=>{if(record.action==='dispatch.pause'&&record.entityId===rollback.id){fenceEnter();await holdFence;}});
    const fencedExecution=executeMcpOperation(owner,fence.id);await atFence;
    const worker=new pg.Client({...localPgOptions(),database});await worker.connect();
    try {const lock=await worker.query("SELECT pg_try_advisory_xact_lock(hashtext('message-center-dispatch')) AS acquired");assert.equal(lock.rows[0].acquired,false);}
    finally {await worker.end();models.AuditLog.removeHook('beforeCreate','synthetic-worker-fence');fenceRelease();}
    assert.equal((await fencedExecution).status,'succeeded');assert.equal(await count('mcp_business_receipts'),9);
    assert.equal(await count('message_center_messages'),2);assert.equal(await count('message_center_contact_preferences'),0);
  } finally {
    if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
    if (sequelize) await sequelize.close(); if (!/^codex_mcp_messages_[a-f0-9]{12}$/.test(database)) throw new Error('Unexpected disposable database name');
    await admin.query(`DROP DATABASE IF EXISTS "${database}" WITH(FORCE)`); await admin.end();
  }
});
