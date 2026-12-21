import type { QueryInterface } from 'sequelize';

type Migration = { context: QueryInterface };

export async function up({ context }: Migration): Promise<void> {
  await context.sequelize.query(`
    CREATE TABLE storefront_confirmation_choices (
      choice_hash char(64) PRIMARY KEY,
      order_id bigint UNIQUE REFERENCES storefront_orders(id) ON DELETE SET NULL,
      attempt_hash char(64) NOT NULL,
      recipient_key char(64) NOT NULL,
      version varchar(64),
      source varchar(32),
      decided_at timestamptz,
      recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
      withdrawn_at timestamptz,
      CHECK (
        (version IS NOT NULL AND version = 'ktk-confirmation-picks-v1'
         AND source IS NOT NULL AND source IN ('all-with-email','custom-email') AND decided_at IS NOT NULL)
        OR (version IS NULL AND source IS NULL AND decided_at IS NULL AND withdrawn_at IS NOT NULL)
      )
    )
  `);
}

export async function down({ context }: Migration): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    await context.sequelize.query('LOCK TABLE storefront_confirmation_choices IN ACCESS EXCLUSIVE MODE', { transaction });
    const [existing] = await context.sequelize.query('SELECT 1 FROM storefront_confirmation_choices LIMIT 1', { transaction });
    if (existing.length) throw new Error('Archive confirmation choices and withdrawals before removing the table.');
    await context.sequelize.query('DROP TABLE storefront_confirmation_choices', { transaction });
  });
}

export async function verify({ context }: Migration) {
  const [rows] = await context.sequelize.query(`
    SELECT column_name FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='storefront_confirmation_choices'
  `);
  return { ok: rows.length === 9, details: rows };
}
