import {DataTypes,type QueryInterface} from 'sequelize';
export async function up({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const ts={created_at:{type:DataTypes.DATE,allowNull:false,defaultValue:DataTypes.NOW},updated_at:{type:DataTypes.DATE,allowNull:false,defaultValue:DataTypes.NOW}};
    await q.createTable('meta_api_operations',{
      id:{type:DataTypes.STRING(36),primaryKey:true},actor_id:{type:DataTypes.INTEGER,allowNull:false},feature:{type:DataTypes.STRING(32),allowNull:false},credential:{type:DataTypes.STRING(16),allowNull:false},
      method:{type:DataTypes.STRING(8),allowNull:false},path:{type:DataTypes.STRING(500),allowNull:false},asset_id:{type:DataTypes.STRING(64),allowNull:false},digest:{type:DataTypes.STRING(64),allowNull:false},
      status:{type:DataTypes.STRING(16),allowNull:false},request_cipher:{type:DataTypes.JSONB,allowNull:false},response_cipher:{type:DataTypes.JSONB,allowNull:true},http_status:{type:DataTypes.INTEGER,allowNull:true},
      error_code:{type:DataTypes.STRING(64),allowNull:true},expires_at:{type:DataTypes.DATE,allowNull:false},executed_at:{type:DataTypes.DATE,allowNull:true},completed_at:{type:DataTypes.DATE,allowNull:true},
      reviewed_at:{type:DataTypes.DATE,allowNull:true},reviewed_by:{type:DataTypes.INTEGER,allowNull:true},review_reason:{type:DataTypes.STRING(500),allowNull:true},...ts,
    },{transaction});
    await q.addIndex('meta_api_operations',['created_at','id'],{name:'meta_api_operations_history',transaction});
    await q.addIndex('meta_api_operations',['digest','status'],{name:'meta_api_operations_uncertain',transaction});
    await q.sequelize.query(`CREATE UNIQUE INDEX meta_api_unresolved_effect ON meta_api_operations(digest)
      WHERE status IN ('running','uncertain') AND reviewed_at IS NULL AND method<>'GET'`,{transaction});
    await q.createTable('meta_api_resources',{host:{type:DataTypes.STRING(16),primaryKey:true},asset_id:{type:DataTypes.STRING(64),primaryKey:true},resource_id:{type:DataTypes.STRING(120),primaryKey:true},seen_at:{type:DataTypes.DATE,allowNull:false},...ts},{transaction});
    await q.createTable('meta_api_state',{id:{type:DataTypes.STRING(120),primaryKey:true},data:{type:DataTypes.JSONB,allowNull:false,defaultValue:{}},...ts},{transaction});
    await q.createTable('meta_api_oauth_states',{id:{type:DataTypes.STRING(64),primaryKey:true},actor_id:{type:DataTypes.INTEGER,allowNull:false},provider:{type:DataTypes.STRING(16),allowNull:false},context:{type:DataTypes.JSONB,allowNull:false,defaultValue:{}},expires_at:{type:DataTypes.DATE,allowNull:false},consumed_at:{type:DataTypes.DATE,allowNull:true},...ts},{transaction});
    await q.createTable('meta_api_webhook_events',{id:{type:DataTypes.STRING(64),primaryKey:true},asset_id:{type:DataTypes.STRING(64),allowNull:false},object_type:{type:DataTypes.STRING(32),allowNull:false},payload_cipher:{type:DataTypes.JSONB,allowNull:false},status:{type:DataTypes.STRING(16),allowNull:false,defaultValue:'received'},...ts},{transaction});
    await q.addIndex('meta_api_webhook_events',['created_at','id'],{name:'meta_api_webhooks_recent',transaction});
    await q.sequelize.query(`INSERT INTO modules ("pageId",slug,name,description,"componentRef","sortOrder",status,"createdAt","updatedAt")
      SELECT id,'meta-api-control','Meta API Controls','Operate authorized Meta APIs with protected credentials and audited actions','MetaApiControlPage',3,true,NOW(),NOW()
      FROM pages WHERE slug='social-media' ON CONFLICT(slug) DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO "moduleActions" ("moduleId","actionId",enabled,"createdAt","updatedAt")
      SELECT m.id,a.id,true,NOW(),NOW() FROM modules m CROSS JOIN actions a WHERE m.slug='meta-api-control' AND a.key IN ('view','create','update','delete')
      ON CONFLICT("moduleId","actionId") DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO "roleModulePermissions" ("userTypeId","moduleId","actionId",allowed,status,"createdAt","updatedAt")
      SELECT u.id,m.id,a.id,true,true,NOW(),NOW() FROM "userTypes" u CROSS JOIN modules m CROSS JOIN actions a
      WHERE u.slug IN ('admin','administrator','owner') AND m.slug='meta-api-control' AND a.key IN ('view','create','update','delete')
      ON CONFLICT("userTypeId","moduleId","actionId") DO NOTHING`,{transaction});
  });
}
export async function down({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const [rows]=await q.sequelize.query(`SELECT EXISTS(SELECT 1 FROM meta_api_operations UNION ALL SELECT 1 FROM meta_api_resources UNION ALL SELECT 1 FROM meta_api_state UNION ALL SELECT 1 FROM meta_api_oauth_states UNION ALL SELECT 1 FROM meta_api_webhook_events UNION ALL SELECT 1 FROM audit_logs WHERE entity='meta-api') AS populated`,{transaction});
    if((rows as Array<{populated:boolean}>)[0]?.populated)throw new Error('Meta API actions, credentials metadata or audit data exists; destructive rollback is blocked.');
    for(const table of ['meta_api_webhook_events','meta_api_oauth_states','meta_api_state','meta_api_resources','meta_api_operations'])await q.dropTable(table,{transaction});
  });
}
