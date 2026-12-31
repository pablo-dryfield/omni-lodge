import type { QueryInterface } from 'sequelize';

export async function up({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query(`CREATE TABLE mcp_provider_attempts (
      operation_id uuid PRIMARY KEY REFERENCES mcp_operations(id),
      grant_id uuid NOT NULL REFERENCES mcp_grants(id), user_id integer NOT NULL REFERENCES users(id),
      company_id uuid NOT NULL, capability varchar(160) NOT NULL, request_hash varchar(64) NOT NULL,
      family varchar(32) NOT NULL CHECK(family IN('meta')), native_id varchar(160) NOT NULL,
      native_digest varchar(64) NOT NULL, version integer NOT NULL CHECK(version=1),
      outcome_state varchar(16) NULL CHECK(outcome_state IN('succeeded','failed','unknown')),
      outcome_encrypted jsonb NULL, outcome_hash varchar(64) NULL,
      created_at timestamptz NOT NULL DEFAULT now(), completed_at timestamptz NULL,
      UNIQUE(family,native_id),
      CHECK((outcome_state IS NULL AND outcome_encrypted IS NULL AND outcome_hash IS NULL AND completed_at IS NULL)
        OR (outcome_state IS NOT NULL AND outcome_encrypted IS NOT NULL AND outcome_hash IS NOT NULL AND completed_at IS NOT NULL))
    )`, { transaction });
  });
}

export async function down({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query('LOCK TABLE mcp_provider_attempts IN ACCESS EXCLUSIVE MODE', { transaction });
    const [rows] = await q.sequelize.query('SELECT 1 FROM mcp_provider_attempts LIMIT 1', { transaction });
    if ((rows as unknown[]).length) throw new Error('MCP provider attempts exist. Preserve this history before rollback.');
    await q.sequelize.query('DROP TABLE mcp_provider_attempts', { transaction });
  });
}
