import type { QueryInterface } from "sequelize";
export async function up({ context: q }: { context: QueryInterface }) {
  await q.sequelize.transaction(async (transaction) => {
    await q.sequelize.query(
      `
      CREATE TABLE message_automation_rules (
        id uuid PRIMARY KEY, name varchar(160) NOT NULL, enabled boolean NOT NULL DEFAULT false,
        version integer NOT NULL DEFAULT 1, definition jsonb NOT NULL,
        eligible_from timestamptz NOT NULL DEFAULT now(), scan_after_id bigint NOT NULL DEFAULT 0,
        last_scanned_at timestamptz, last_error varchar(500),
        created_by integer NOT NULL REFERENCES users(id), updated_by integer NOT NULL REFERENCES users(id),
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
      );
      CREATE TABLE message_automation_deliveries (
        id uuid PRIMARY KEY, rule_id uuid NOT NULL REFERENCES message_automation_rules(id),
        booking_id bigint NOT NULL REFERENCES bookings(id), rule_version integer NOT NULL,
        anchor_value timestamptz, due_at timestamptz, discovered_at timestamptz NOT NULL DEFAULT now(),
        status varchar(24) NOT NULL CHECK(status IN('scheduled','blocked','queued','sending','sent','delivered','read','failed','unknown','skipped','cancelled')),
        reason varchar(500), campaign_id uuid REFERENCES message_center_campaigns(id) ON DELETE SET NULL,
        created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
        UNIQUE(rule_id,booking_id)
      );
      CREATE INDEX message_automation_due ON message_automation_deliveries(due_at,id) WHERE status IN('scheduled','blocked');
      CREATE INDEX message_automation_history ON message_automation_deliveries(rule_id,updated_at DESC,id);
    `,
      { transaction },
    );
  });
}
export async function down({ context: q }: { context: QueryInterface }) {
  await q.sequelize.transaction(async (transaction) => {
    const [existing] = await q.sequelize.query(
      "SELECT id FROM message_automation_rules UNION ALL SELECT id FROM message_automation_deliveries LIMIT 1",
      { transaction },
    );
    if (existing.length)
      throw new Error(
        "Message automation configuration/history must be preserved before rollback.",
      );
    await q.sequelize.query(
      "DROP TABLE message_automation_deliveries; DROP TABLE message_automation_rules;",
      { transaction },
    );
  });
}
