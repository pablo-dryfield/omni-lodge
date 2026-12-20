import { type QueryInterface } from 'sequelize';

export async function up({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.query(`CREATE TABLE getyourguide_notifications (
    id bigserial PRIMARY KEY, mode varchar(8) NOT NULL CHECK(mode IN ('test','prod')),
    external_product_id varchar(192) NOT NULL, notification_type varchar(64) NOT NULL,
    occurred_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(),
    payload jsonb NOT NULL, fingerprint varchar(64) NOT NULL UNIQUE
  ); CREATE INDEX gyg_notification_history ON getyourguide_notifications(mode,occurred_at DESC);`);
}
export async function down({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.dropTable('getyourguide_notifications');
}
