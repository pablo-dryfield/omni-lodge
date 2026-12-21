import type { QueryInterface } from 'sequelize';
type Migration = { context: QueryInterface };
export async function up({ context }: Migration) {
  await context.sequelize.query(`CREATE TABLE storefront_cart_followup_deliveries (
    id uuid PRIMARY KEY,
    cart_id bigint NOT NULL UNIQUE REFERENCES storefront_ongoing_carts(id),
    status varchar(16) NOT NULL CHECK (status IN ('preparing','sending','sent','failed','unknown')),
    due_at timestamptz NOT NULL,
    config_hash varchar(64) NOT NULL,
    preview_version varchar(64),
    promotion_id integer REFERENCES storefront_promotions(id),
    payload_encrypted text,
    provider_message_id varchar(255),
    error text,
    sent_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
  )`);
  await context.addIndex('storefront_cart_followup_deliveries', ['created_at']);
}
export async function down({ context }: Migration) {
  await context.sequelize.transaction(async transaction => {
    await context.sequelize.query('LOCK TABLE storefront_cart_followup_deliveries IN ACCESS EXCLUSIVE MODE', { transaction });
    const [rows] = await context.sequelize.query('SELECT 1 FROM storefront_cart_followup_deliveries LIMIT 1', { transaction });
    if (rows.length) throw new Error('Preserve follow-up delivery history before rolling back.');
    await context.dropTable('storefront_cart_followup_deliveries', { transaction });
  });
}
export async function verify({ context }: Migration) {
  const [rows] = await context.sequelize.query(`SELECT column_name FROM information_schema.columns
    WHERE table_schema=current_schema() AND table_name='storefront_cart_followup_deliveries'`);
  return { ok: rows.length === 13, details: rows };
}
