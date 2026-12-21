import type { QueryInterface } from 'sequelize';

type Migration = { context: QueryInterface };

export async function up({ context }: Migration): Promise<void> {
  await context.sequelize.query(`
    CREATE TABLE storefront_success_referrals (
      parent_order_id bigint PRIMARY KEY REFERENCES storefront_orders(id) ON DELETE CASCADE,
      root_order_id bigint NOT NULL REFERENCES storefront_orders(id) ON DELETE CASCADE,
      child_order_id bigint UNIQUE REFERENCES storefront_orders(id) ON DELETE SET NULL,
      group_key varchar(64) NOT NULL,
      first_viewed_at timestamptz NOT NULL DEFAULT now(),
      first_clicked_at timestamptz,
      last_clicked_at timestamptz,
      clicked_content varchar(255),
      click_token_hash char(64) UNIQUE,
      converted_at timestamptz,
      CHECK (child_order_id IS NULL OR (child_order_id <> parent_order_id
        AND child_order_id <> root_order_id AND first_clicked_at IS NOT NULL AND converted_at IS NOT NULL))
    );
    CREATE INDEX storefront_success_root ON storefront_success_referrals(root_order_id);
  `);
}

export async function down({ context }: Migration): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    await context.sequelize.query('LOCK TABLE storefront_success_referrals IN ACCESS EXCLUSIVE MODE', { transaction });
    const [existing] = await context.sequelize.query('SELECT 1 FROM storefront_success_referrals LIMIT 1', { transaction });
    if (existing.length) throw new Error('Archive linked success referrals before removing the table.');
    await context.sequelize.query('DROP TABLE storefront_success_referrals', { transaction });
  });
}

export async function verify({ context }: Migration) {
  const [rows] = await context.sequelize.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='storefront_success_referrals'
  `);
  return { ok: rows.length === 10, details: rows };
}
