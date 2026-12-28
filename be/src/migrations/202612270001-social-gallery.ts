import {DataTypes,type QueryInterface} from 'sequelize';

export async function up({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const timestamps={created_at:{type:DataTypes.DATE,allowNull:false,defaultValue:DataTypes.NOW},updated_at:{type:DataTypes.DATE,allowNull:false,defaultValue:DataTypes.NOW}};
    await q.createTable('social_gallery_sources',{
      id:{type:DataTypes.STRING(40),primaryKey:true},state:{type:DataTypes.JSONB,allowNull:false,defaultValue:{}},
      lease_owner:{type:DataTypes.STRING(36),allowNull:true},lease_until:{type:DataTypes.DATE,allowNull:true},...timestamps,
    },{transaction});
    await q.createTable('social_gallery_media',{
      id:{type:DataTypes.STRING(40),primaryKey:true},account_id:{type:DataTypes.STRING(40),allowNull:false},kind:{type:DataTypes.STRING(16),allowNull:false},
      caption:{type:DataTypes.TEXT,allowNull:false,defaultValue:''},permalink:{type:DataTypes.TEXT,allowNull:false},published_at:{type:DataTypes.DATE,allowNull:false},
      media_url:{type:DataTypes.TEXT,allowNull:true},thumbnail_url:{type:DataTypes.TEXT,allowNull:true},meta_alt_text:{type:DataTypes.TEXT,allowNull:true},
      children:{type:DataTypes.JSONB,allowNull:false,defaultValue:[]},available:{type:DataTypes.BOOLEAN,allowNull:false,defaultValue:true},hidden:{type:DataTypes.BOOLEAN,allowNull:false,defaultValue:false},
      product_ids:{type:DataTypes.JSONB,allowNull:false,defaultValue:[]},tags:{type:DataTypes.JSONB,allowNull:false,defaultValue:[]},
      curation_version:{type:DataTypes.INTEGER,allowNull:false,defaultValue:0},last_seen_run_id:{type:DataTypes.STRING(36),allowNull:true},last_checked_at:{type:DataTypes.DATE,allowNull:false},...timestamps,
      embed_html:{type:DataTypes.TEXT,allowNull:true},embed_expires_at:{type:DataTypes.DATE,allowNull:true},
    },{transaction});
    await q.addIndex('social_gallery_media',['account_id','available','hidden','published_at','id'],{name:'social_gallery_media_public',transaction});
    await q.createTable('social_gallery_feeds',{
      id:{type:DataTypes.INTEGER,primaryKey:true,autoIncrement:true},slug:{type:DataTypes.STRING(64),allowNull:false,unique:true},name:{type:DataTypes.STRING(180),allowNull:false},
      account_id:{type:DataTypes.STRING(40),allowNull:false},enabled:{type:DataTypes.BOOLEAN,allowNull:false,defaultValue:false},archived:{type:DataTypes.BOOLEAN,allowNull:false,defaultValue:false},
      settings:{type:DataTypes.JSONB,allowNull:false},...timestamps,
    },{transaction});
    await q.createTable('social_gallery_feed_items',{
      feed_id:{type:DataTypes.INTEGER,primaryKey:true,references:{model:'social_gallery_feeds',key:'id'},onDelete:'RESTRICT'},
      media_id:{type:DataTypes.STRING(40),primaryKey:true,references:{model:'social_gallery_media',key:'id'},onDelete:'RESTRICT'},
      state:{type:DataTypes.STRING(16),allowNull:false},pinned:{type:DataTypes.BOOLEAN,allowNull:false,defaultValue:false},position:{type:DataTypes.INTEGER,allowNull:false,defaultValue:0},
      caption_override:{type:DataTypes.TEXT,allowNull:true},alt_text:{type:DataTypes.TEXT,allowNull:true},...timestamps,
    },{transaction});
    await q.sequelize.query(`INSERT INTO modules ("pageId",slug,name,description,"componentRef","sortOrder",status,"createdAt","updatedAt")
      SELECT id,'social-gallery','Website Gallery','Synchronize and curate Instagram media for public website galleries','SocialGalleryPage',2,true,NOW(),NOW()
      FROM pages WHERE slug='social-media' ON CONFLICT(slug) DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO "moduleActions" ("moduleId","actionId",enabled,"createdAt","updatedAt")
      SELECT m.id,a.id,true,NOW(),NOW() FROM modules m CROSS JOIN actions a WHERE m.slug='social-gallery' AND a.key IN ('view','create','update','delete')
      ON CONFLICT("moduleId","actionId") DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO "roleModulePermissions" ("userTypeId","moduleId","actionId",allowed,status,"createdAt","updatedAt")
      SELECT u.id,m.id,a.id,true,true,NOW(),NOW() FROM "userTypes" u CROSS JOIN modules m CROSS JOIN actions a
      WHERE u.slug IN ('admin','administrator','owner','manager','assistant-manager') AND m.slug='social-gallery' AND a.key IN ('view','create','update','delete')
      ON CONFLICT("userTypeId","moduleId","actionId") DO NOTHING`,{transaction});
  });
}
export async function down({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const [rows]=await q.sequelize.query(`SELECT EXISTS(SELECT 1 FROM social_gallery_sources UNION ALL SELECT 1 FROM social_gallery_media UNION ALL SELECT 1 FROM social_gallery_feeds UNION ALL SELECT 1 FROM social_gallery_feed_items UNION ALL SELECT 1 FROM audit_logs WHERE entity='social-gallery') AS populated`,{transaction});
    if((rows as Array<{populated:boolean}>)[0]?.populated)throw new Error('Social Gallery contains synchronized or curated data; destructive rollback is blocked.');
    for(const table of ['social_gallery_feed_items','social_gallery_feeds','social_gallery_media','social_gallery_sources'])await q.dropTable(table,{transaction});
    // Permission and audit history intentionally survives rollback.
  });
}
