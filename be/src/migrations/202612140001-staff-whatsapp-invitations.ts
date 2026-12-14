import type { QueryInterface } from 'sequelize';
export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.sequelize.transaction(async transaction => {
  await qi.sequelize.query(`CREATE TABLE staff_whatsapp_invitations (
    id UUID PRIMARY KEY, subject_key VARCHAR(160) NOT NULL UNIQUE,
    user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
    arrival_date DATE NOT NULL, due_at TIMESTAMPTZ NOT NULL,
    status VARCHAR(16) NOT NULL CHECK(status IN ('scheduled','blocked','queued','sending','sent','delivered','read','failed','unknown','skipped','cancelled')),
    last_error VARCHAR(500), config_hash VARCHAR(64) NOT NULL,
    campaign_id UUID REFERENCES message_center_campaigns(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(), updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
  ); CREATE INDEX staff_whatsapp_invitations_due ON staff_whatsapp_invitations(status,due_at);
  ALTER TABLE message_automation_deliveries ADD COLUMN task_planner_rule_id VARCHAR(64);
  INSERT INTO task_automation_queue(kind,entity_id) SELECT DISTINCT 'booking',i.booking_id
  FROM task_automation_items i JOIN bookings b ON b.id=i.booking_id
  WHERE i.kind='booking_phone' AND i.status='pending' AND b.guest_phone LIKE '+%'
  ON CONFLICT(kind,entity_id) DO NOTHING;`, { transaction });
  });
}
export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  const [rows] = await qi.sequelize.query('SELECT id FROM staff_whatsapp_invitations LIMIT 1');
  if (rows.length) throw new Error('Staff invitation delivery history exists. Preserve it before rolling back.');
  const [linked] = await qi.sequelize.query('SELECT id FROM message_automation_deliveries WHERE task_planner_rule_id IS NOT NULL LIMIT 1');
  if (linked.length) throw new Error('Feedback delivery evidence exists. Preserve it before rolling back.');
  await qi.sequelize.query('ALTER TABLE message_automation_deliveries DROP COLUMN task_planner_rule_id; DROP TABLE staff_whatsapp_invitations');
}
export async function verify({ context: qi }: { context: QueryInterface }) {
  const [rows] = await qi.sequelize.query("SELECT to_regclass(quote_ident(current_schema()) || '.staff_whatsapp_invitations') IS NOT NULL AND EXISTS(SELECT 1 FROM information_schema.columns WHERE table_schema=current_schema() AND table_name='message_automation_deliveries' AND column_name='task_planner_rule_id') AS ok");
  return { ok: (rows[0] as { ok: boolean }).ok };
}
