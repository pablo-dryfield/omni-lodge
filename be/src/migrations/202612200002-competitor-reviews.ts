import type { QueryInterface } from 'sequelize';
type P = { context: QueryInterface };
export async function up({context:q}:P):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    await q.sequelize.query(`
      CREATE TABLE competitor_review_snapshots (
        source_key varchar(64) NOT NULL, snapshot_date date NOT NULL,
        competitor_id varchar(64) NOT NULL, platform_id integer NOT NULL REFERENCES review_platforms(id),
        listing_url text NOT NULL, review_count integer NOT NULL CHECK (review_count >= 0),
        rating numeric(7,4), rating_max numeric(7,4) NOT NULL CHECK (rating_max >= 1 AND rating_max <= 100),
        method varchar(24) NOT NULL CHECK (method IN ('public-page','manual')),
        observed_at timestamptz NOT NULL,
        PRIMARY KEY(source_key,snapshot_date),
        CHECK (rating IS NULL OR (rating >= 0 AND rating <= rating_max)),
        CHECK (review_count = 0 OR rating IS NOT NULL)
      );
      CREATE TABLE competitor_review_checks (
        source_key varchar(64) PRIMARY KEY, checked_at timestamptz NOT NULL,
        status varchar(16) NOT NULL CHECK (status IN ('success','failed')), slot_key varchar(64) NOT NULL, error varchar(400)
      );
      INSERT INTO pages (slug,name,description,"sortOrder",status,"createdAt","updatedAt")
      VALUES ('competitors','Competitors','Daily review totals and ratings for competing operators',8,true,NOW(),NOW()) ON CONFLICT(slug) DO NOTHING;
      INSERT INTO modules (slug,name,description,"pageId","sortOrder",status,"createdAt","updatedAt")
      SELECT 'competitor-reviews','Competitor reviews','Compare and configure listing snapshots',id,1,true,NOW(),NOW() FROM pages WHERE slug='competitors' ON CONFLICT(slug) DO NOTHING;
      INSERT INTO "moduleActions" ("moduleId","actionId",enabled,"createdAt","updatedAt")
      SELECT m.id,a.id,true,NOW(),NOW() FROM modules m CROSS JOIN actions a WHERE m.slug='competitor-reviews' AND a.key IN ('view','create','update') ON CONFLICT DO NOTHING;
      INSERT INTO "rolePagePermissions" ("userTypeId","pageId","canView",status,"createdAt","updatedAt")
      SELECT u.id,p.id,true,true,NOW(),NOW() FROM "userTypes" u CROSS JOIN pages p WHERE p.slug='competitors' AND u.slug IN ('admin','administrator','owner','manager') ON CONFLICT ("userTypeId","pageId") DO NOTHING;
      INSERT INTO "roleModulePermissions" ("userTypeId","moduleId","actionId",allowed,status,"createdAt","updatedAt")
      SELECT u.id,m.id,a.id,true,true,NOW(),NOW() FROM "userTypes" u CROSS JOIN modules m CROSS JOIN actions a WHERE m.slug='competitor-reviews' AND a.key IN ('view','create','update') AND (u.slug IN ('admin','administrator','owner') OR (u.slug='manager' AND a.key='view')) ON CONFLICT ("userTypeId","moduleId","actionId") DO NOTHING;
    `,{transaction});
  });
}
export async function down({context:q}:P):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const [existing]=await q.sequelize.query('SELECT 1 FROM competitor_review_snapshots UNION ALL SELECT 1 FROM competitor_review_checks LIMIT 1',{transaction});
    if((existing as unknown[]).length)throw new Error('Competitor observations or check receipts exist; preserve them before removing tracking.');
    // Keep access metadata and audited configuration; only the feature's two data tables are removed.
    await q.sequelize.query('DROP TABLE competitor_review_checks; DROP TABLE competitor_review_snapshots;',{transaction});
  });
}
export async function verify({context:q}:P):Promise<{ok:boolean;details:unknown}>{
  const [rows]=await q.sequelize.query(`SELECT to_regclass('competitor_review_snapshots') IS NOT NULL AS snapshots,
    to_regclass('competitor_review_checks') IS NOT NULL AS checks,
    EXISTS(SELECT 1 FROM modules WHERE slug='competitor-reviews') AS module`);
  const result=(rows as Array<{snapshots:boolean;checks:boolean;module:boolean}>)[0];
  return {ok:Boolean(result?.snapshots&&result?.checks&&result?.module),details:result};
}
