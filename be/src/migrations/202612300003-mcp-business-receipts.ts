import type { QueryInterface } from 'sequelize';

export async function up({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query(`CREATE TABLE mcp_business_receipts (
      operation_id uuid PRIMARY KEY REFERENCES mcp_operations(id),
      grant_id uuid NOT NULL REFERENCES mcp_grants(id), user_id integer NOT NULL REFERENCES users(id),
      company_id uuid NOT NULL, capability varchar(160) NOT NULL, request_hash varchar(64) NOT NULL,
      version integer NOT NULL CHECK(version=1), outcome_encrypted jsonb NOT NULL,
      outcome_hash varchar(64) NOT NULL, created_at timestamptz NOT NULL DEFAULT now()
    )`, { transaction });
  });
}

export async function down({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    const [rows] = await q.sequelize.query('SELECT 1 FROM mcp_business_receipts LIMIT 1', { transaction });
    if ((rows as unknown[]).length) throw new Error('Verified MCP business outcomes exist. Preserve this history before rollback.');
    await q.sequelize.query('DROP TABLE mcp_business_receipts', { transaction });
  });
}
