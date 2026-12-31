import type { QueryInterface } from 'sequelize';
export async function up({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query(`CREATE TABLE mcp_social_content_drafts (
      company_id uuid NOT NULL, user_id integer NOT NULL REFERENCES users(id),
      draft_id uuid NOT NULL, operation_id uuid NOT NULL UNIQUE REFERENCES mcp_operations(id),
      record_id integer NOT NULL CHECK(record_id>0), created_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(company_id,user_id,draft_id)
    )`, { transaction });
  });
}
export async function down({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query('LOCK TABLE mcp_social_content_drafts IN ACCESS EXCLUSIVE MODE', { transaction });
    const [rows] = await q.sequelize.query('SELECT 1 FROM mcp_social_content_drafts LIMIT 1', { transaction });
    if ((rows as unknown[]).length) throw new Error('Social Media content creation history exists. Preserve it before rollback.');
    await q.sequelize.query('DROP TABLE mcp_social_content_drafts', { transaction });
  });
}
