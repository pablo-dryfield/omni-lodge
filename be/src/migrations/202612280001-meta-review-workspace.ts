import type {QueryInterface} from 'sequelize';
export async function up({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    await q.sequelize.query(`INSERT INTO "userTypes"(slug,name,description,"isDefault",status,"createdAt","updatedAt")
      VALUES('meta-reviewer','Meta Reviewer','Restricted technical review workspace; no staff or customer APIs',false,true,NOW(),NOW()) ON CONFLICT(slug) DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO pages(slug,name,description,"sortOrder",status,"createdAt","updatedAt")
      VALUES('meta-review','Meta Review','Designated technical review workflows',99,true,NOW(),NOW()) ON CONFLICT(slug) DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO modules("pageId",slug,name,description,"componentRef","sortOrder",status,"createdAt","updatedAt")
      SELECT id,'meta-review','Meta Review','Restricted owner-designated test workflows','MetaReviewPage',1,true,NOW(),NOW() FROM pages WHERE slug='meta-review' ON CONFLICT(slug) DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO "moduleActions"("moduleId","actionId",enabled,"createdAt","updatedAt")
      SELECT m.id,a.id,true,NOW(),NOW() FROM modules m CROSS JOIN actions a WHERE m.slug='meta-review' AND a.key IN('view','create','update','delete') ON CONFLICT("moduleId","actionId") DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO "rolePagePermissions"("userTypeId","pageId","canView",status,"createdAt","updatedAt")
      SELECT u.id,p.id,true,true,NOW(),NOW() FROM "userTypes" u CROSS JOIN pages p WHERE u.slug IN('meta-reviewer','admin','administrator','owner') AND p.slug='meta-review' ON CONFLICT("userTypeId","pageId") DO NOTHING`,{transaction});
    await q.sequelize.query(`INSERT INTO "roleModulePermissions"("userTypeId","moduleId","actionId",allowed,status,"createdAt","updatedAt")
      SELECT u.id,m.id,a.id,true,true,NOW(),NOW() FROM "userTypes" u CROSS JOIN modules m CROSS JOIN actions a WHERE u.slug IN('meta-reviewer','admin','administrator','owner') AND m.slug='meta-review' AND a.key IN('view','create','update','delete') ON CONFLICT("userTypeId","moduleId","actionId") DO NOTHING`,{transaction});
  });
}
export async function down({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const [rows]=await q.sequelize.query(`SELECT EXISTS(SELECT 1 FROM users WHERE "userTypeId" IN(SELECT id FROM "userTypes" WHERE slug='meta-reviewer') UNION ALL SELECT 1 FROM meta_api_state WHERE id LIKE 'review-operations:%') AS populated`,{transaction});
    if((rows as Array<{populated:boolean}>)[0]?.populated)throw new Error('Reviewer accounts or audited review operations exist; destructive rollback is blocked.');
    await q.sequelize.query(`DELETE FROM "roleModulePermissions" WHERE "moduleId" IN(SELECT id FROM modules WHERE slug='meta-review'); DELETE FROM "moduleActions" WHERE "moduleId" IN(SELECT id FROM modules WHERE slug='meta-review'); DELETE FROM modules WHERE slug='meta-review'; DELETE FROM "rolePagePermissions" WHERE "pageId" IN(SELECT id FROM pages WHERE slug='meta-review'); DELETE FROM pages WHERE slug='meta-review'; DELETE FROM "userTypes" WHERE slug='meta-reviewer'`,{transaction});
  });
}
