import type { QueryInterface } from 'sequelize';

type Migration = { context: QueryInterface };

export async function up({ context }: Migration): Promise<void> {
  // Snapshots keep historic assignments even when a promotion is deleted.
  // New assignments lock existing rows. Actual discounts are evaluated at use.
  await context.sequelize.query(`
    ALTER TABLE storefront_product_group_revisions
      ADD COLUMN success_promotion_id integer CHECK (success_promotion_id > 0),
      ADD COLUMN email_promotion_id integer CHECK (email_promotion_id > 0)
  `);
}

export async function down({ context }: Migration): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    await context.sequelize.query('LOCK TABLE storefront_product_group_revisions IN ACCESS EXCLUSIVE MODE', { transaction });
    const [existing] = await context.sequelize.query(`
      SELECT 1 FROM storefront_product_group_revisions
      WHERE success_promotion_id IS NOT NULL OR email_promotion_id IS NOT NULL LIMIT 1
    `, { transaction });
    if (existing.length) throw new Error('Preserve recorded promotion assignments before rollback.');
    await context.sequelize.query(`
      ALTER TABLE storefront_product_group_revisions DROP COLUMN success_promotion_id, DROP COLUMN email_promotion_id
    `, { transaction });
  });
}

export async function verify({ context }: Migration) {
  const [rows] = await context.sequelize.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'storefront_product_group_revisions'
      AND column_name IN ('success_promotion_id', 'email_promotion_id')
      AND data_type = 'integer' AND is_nullable = 'YES'
  `);
  return { ok: rows.length === 2, details: rows };
}
