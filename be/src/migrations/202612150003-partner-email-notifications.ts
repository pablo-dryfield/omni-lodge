import type { QueryInterface } from 'sequelize';

export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
    await qi.sequelize.query(`CREATE TABLE partner_notification_preferences (
      id SERIAL PRIMARY KEY, partner_id INTEGER NOT NULL REFERENCES partner_profiles(id) ON DELETE RESTRICT,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE RESTRICT, version INTEGER NOT NULL DEFAULT 1, secondary_email VARCHAR(254),
      tracking_bookings BOOLEAN NOT NULL DEFAULT false, integration_bookings BOOLEAN NOT NULL DEFAULT false,
      payments_received BOOLEAN NOT NULL DEFAULT false, enabled_since JSONB NOT NULL DEFAULT '{}', scan_state JSONB NOT NULL DEFAULT '{}',
      created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(), UNIQUE(partner_id,user_id)
    ); CREATE TABLE partner_email_notifications (
      id SERIAL PRIMARY KEY, preference_id INTEGER NOT NULL REFERENCES partner_notification_preferences(id) ON DELETE RESTRICT,
      source_key VARCHAR(240) NOT NULL, kind VARCHAR(32) NOT NULL, payload JSONB NOT NULL,
      status VARCHAR(24) NOT NULL DEFAULT 'pending', sent_at TIMESTAMPTZ, attempted_at TIMESTAMPTZ,
      provider_id VARCHAR(255), failure_reason VARCHAR(255), created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
      UNIQUE(preference_id,source_key), CHECK(kind IN ('trackingBookings','integrationBookings','paymentsReceived')),
      CHECK(status IN ('pending','sending','sent','skipped','unknown'))
    ); CREATE INDEX partner_email_notifications_status_id ON partner_email_notifications(status,id);
    CREATE INDEX partner_email_notifications_history ON partner_email_notifications(preference_id,id DESC);`, { transaction });
  });
}
export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
    const [rows] = await qi.sequelize.query('SELECT id FROM partner_notification_preferences LIMIT 1', { transaction });
    if (rows.length) throw new Error('Partner notification preferences or delivery history exist. Preserve them before rollback.');
    await qi.dropTable('partner_email_notifications', { transaction });
    await qi.dropTable('partner_notification_preferences', { transaction });
  });
}
export async function verify({ context: qi }: { context: QueryInterface }) {
  const [rows] = await qi.sequelize.query("SELECT to_regclass('partner_notification_preferences') IS NOT NULL AND to_regclass('partner_email_notifications') IS NOT NULL AS ok");
  return { ok: (rows[0] as { ok: boolean }).ok };
}
