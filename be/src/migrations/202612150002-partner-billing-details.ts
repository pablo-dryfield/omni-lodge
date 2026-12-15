import { DataTypes, type QueryInterface } from 'sequelize';

export async function up({ context: qi }: { context: QueryInterface }): Promise<void> {
  await qi.addColumn('partner_profiles', 'billing_details', { type: DataTypes.JSONB, allowNull: true });
}

export async function down({ context: qi }: { context: QueryInterface }): Promise<void> {
  const [rows] = await qi.sequelize.query('SELECT id FROM partner_profiles WHERE billing_details IS NOT NULL LIMIT 1');
  if (rows.length) throw new Error('Partner billing details exist. Preserve company and payment history before rolling back.');
  await qi.removeColumn('partner_profiles', 'billing_details');
}

export async function verify({ context: qi }: { context: QueryInterface }) {
  const columns = await qi.describeTable('partner_profiles');
  return { ok: !!columns.billing_details };
}
