import type { QueryInterface } from 'sequelize';

type Migration = { context: QueryInterface };

export async function up({ context: q }: Migration): Promise<void> {
  // Existing versions keep their success-page rules. Email recommendations start disabled.
  await q.sequelize.query(`
    ALTER TABLE storefront_product_group_revisions
      ADD COLUMN email_default_group_key varchar(64),
      ADD COLUMN email_rules jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(email_rules) = 'array')
  `);
}

export async function down({ context: q }: Migration): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query('LOCK TABLE storefront_product_group_revisions IN ACCESS EXCLUSIVE MODE', { transaction });
    const [edits] = await q.sequelize.query(`
      SELECT 1 FROM storefront_product_group_revisions
      WHERE email_default_group_key IS NOT NULL OR email_rules <> '[]'::jsonb LIMIT 1
    `, { transaction });
    if (edits.length) throw new Error('Preserve confirmation email group assignments before rollback.');
    await q.sequelize.query(`
      ALTER TABLE storefront_product_group_revisions DROP COLUMN email_default_group_key, DROP COLUMN email_rules
    `, { transaction });
  });
}

export async function verify({ context: q }: Migration) {
  const [rows] = await q.sequelize.query(`
    SELECT version FROM storefront_product_group_revisions
    WHERE jsonb_typeof(email_rules) = 'array' AND (email_default_group_key IS NULL OR length(email_default_group_key) > 0)
    ORDER BY version DESC LIMIT 1
  `);
  return { ok: rows.length === 1, details: rows };
}
