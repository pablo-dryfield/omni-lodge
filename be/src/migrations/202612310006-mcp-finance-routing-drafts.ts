import type { QueryInterface } from 'sequelize';
export async function up({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query('ALTER TABLE mcp_finance_directory_drafts DROP CONSTRAINT mcp_finance_directory_drafts_resource_check', { transaction });
    await q.sequelize.query("ALTER TABLE mcp_finance_directory_drafts ADD CONSTRAINT mcp_finance_directory_drafts_resource_check CHECK(resource IN('accounts','categories','vendors','clients','transactions','transfers','budgets','recurring_rules','settlement_rules'))", { transaction });
  });
}
export async function down({ context: q }: { context: QueryInterface }): Promise<void> {
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query('LOCK TABLE mcp_finance_directory_drafts IN ACCESS EXCLUSIVE MODE', { transaction });
    const [rows] = await q.sequelize.query("SELECT 1 FROM mcp_finance_directory_drafts WHERE resource='settlement_rules' LIMIT 1", { transaction });
    if ((rows as unknown[]).length) throw new Error('Routing creation history exists. Preserve it before rollback.');
    await q.sequelize.query('ALTER TABLE mcp_finance_directory_drafts DROP CONSTRAINT mcp_finance_directory_drafts_resource_check', { transaction });
    await q.sequelize.query("ALTER TABLE mcp_finance_directory_drafts ADD CONSTRAINT mcp_finance_directory_drafts_resource_check CHECK(resource IN('accounts','categories','vendors','clients','transactions','transfers','budgets','recurring_rules'))", { transaction });
  });
}
