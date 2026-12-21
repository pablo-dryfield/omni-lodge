import type { QueryInterface } from 'sequelize';

type Migration = { context: QueryInterface };

export async function up({ context: q }: Migration): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query(`
      CREATE TABLE storefront_product_group_revisions (
        version integer PRIMARY KEY CHECK (version >= 1),
        groups jsonb NOT NULL CHECK (jsonb_typeof(groups) = 'array'),
        success_rules jsonb NOT NULL CHECK (jsonb_typeof(success_rules) = 'array'),
        default_group_key varchar(64),
        created_by integer REFERENCES users(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now()
      );
      INSERT INTO storefront_product_group_revisions (version, groups, success_rules, default_group_key)
      SELECT 1, jsonb_build_array(jsonb_build_object(
        'key', 'recommended', 'name', 'Recommended', 'enabled', true,
        'productIds', COALESCE(jsonb_agg(p.id ORDER BY picks.position), '[]'::jsonb)
      )), '[]'::jsonb, 'recommended'
      FROM unnest(ARRAY[48, 34, 29, 30]) WITH ORDINALITY AS picks(id, position)
      JOIN products p ON p.id = picks.id;
    `, { transaction });
  });
}

export async function down({ context: q }: Migration): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query('LOCK TABLE storefront_product_group_revisions IN ACCESS EXCLUSIVE MODE', { transaction });
    const [edits] = await q.sequelize.query('SELECT 1 FROM storefront_product_group_revisions WHERE version > 1 LIMIT 1', { transaction });
    if (edits.length) throw new Error('Preserve product group revisions before removing this table.');
    await q.dropTable('storefront_product_group_revisions', { transaction });
  });
}

export async function verify({ context: q }: Migration) {
  const [rows] = await q.sequelize.query(`
    SELECT version FROM storefront_product_group_revisions
    WHERE version >= 1 AND jsonb_typeof(groups) = 'array' AND jsonb_typeof(success_rules) = 'array'
    ORDER BY version DESC LIMIT 1
  `);
  return { ok: rows.length === 1, details: rows };
}
