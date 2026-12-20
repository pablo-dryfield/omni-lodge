import type {QueryInterface} from 'sequelize';
type P={context:QueryInterface};
export async function up({context:q}:P):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    await q.sequelize.query(`ALTER TABLE competitor_review_snapshots DROP CONSTRAINT competitor_review_snapshots_method_check;
      ALTER TABLE competitor_review_snapshots ADD CONSTRAINT competitor_review_snapshots_method_check CHECK(method IN ('public-page','manual','google-maps'));`,{transaction});
  });
}
export async function down({context:q}:P):Promise<void>{
  const [rows]=await q.sequelize.query("SELECT 1 FROM competitor_review_snapshots WHERE method='google-maps' LIMIT 1");
  if((rows as unknown[]).length)throw new Error('Google Maps observations exist. Preserve or export them before removing provider support.');
  await q.sequelize.transaction(async transaction=>{
    await q.sequelize.query(`ALTER TABLE competitor_review_snapshots DROP CONSTRAINT competitor_review_snapshots_method_check;
      ALTER TABLE competitor_review_snapshots ADD CONSTRAINT competitor_review_snapshots_method_check CHECK(method IN ('public-page','manual'));`,{transaction});
  });
}
export async function verify({context:q}:P):Promise<{ok:boolean;details:unknown}>{
  const [rows]=await q.sequelize.query("SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conrelid='competitor_review_snapshots'::regclass AND conname='competitor_review_snapshots_method_check'");
  const definition=(rows as Array<{definition:string}>)[0]?.definition??'';
  return {ok:definition.includes('google-maps'),details:{definition}};
}
