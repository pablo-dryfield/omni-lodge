import type { QueryInterface } from 'sequelize';
import { ensurePartnerAccessControl } from '../services/partners/partnerAccessSeed.js';

export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
    await qi.sequelize.query(`CREATE TABLE partner_affiliates (
      id SERIAL PRIMARY KEY,
      partner_id INTEGER NOT NULL REFERENCES partner_profiles(id) ON DELETE RESTRICT,
      user_id INTEGER NOT NULL UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
      effective_at TIMESTAMPTZ NOT NULL,
      created_by INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
    ); CREATE INDEX partner_affiliates_partner_id ON partner_affiliates(partner_id);
    ALTER TABLE affiliate_payout_logs ADD COLUMN booking_amounts JSONB;`, { transaction });
    await ensurePartnerAccessControl(transaction);
  });
}

export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
    const [rows] = await qi.sequelize.query('SELECT id FROM partner_affiliates LIMIT 1', { transaction });
    if (rows.length) throw new Error('Partner affiliate relationships exist. Preserve their commission history before rolling back.');
    const [payouts] = await qi.sequelize.query('SELECT id FROM affiliate_payout_logs WHERE booking_amounts IS NOT NULL LIMIT 1', { transaction });
    if (payouts.length) throw new Error('Exact booking payout allocations exist. Preserve them before rolling back.');
    await qi.removeColumn('affiliate_payout_logs', 'booking_amounts', { transaction });
    await qi.dropTable('partner_affiliates', { transaction });
  });
}

export async function verify({ context: qi }: { context: QueryInterface }) {
  const [rows] = await qi.sequelize.query("SELECT to_regclass(quote_ident(current_schema()) || '.partner_affiliates') IS NOT NULL AND EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='affiliate_payout_logs' AND column_name='booking_amounts') AS ok");
  return { ok: (rows[0] as { ok: boolean }).ok };
}
