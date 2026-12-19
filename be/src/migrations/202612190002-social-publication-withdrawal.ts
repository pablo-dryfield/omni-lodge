import { DataTypes, type QueryInterface } from 'sequelize';

export async function up({ context }: { context: QueryInterface }): Promise<void> {
  await context.addColumn('social_media_contents', 'publication_withdrawal', {
    type: DataTypes.JSONB,
    allowNull: true,
  });
}

// Withdrawal history must survive application rollback.
export async function down(): Promise<void> {}
