import type { QueryInterface } from 'sequelize';
type Context = { context: QueryInterface };
export async function up({ context: q }: Context): Promise<void> {
  await q.sequelize.query(`CREATE TABLE storefront_cache_refresh_targets (
    environment text PRIMARY KEY CHECK (environment IN ('production','staging')),
    generation bigint NOT NULL DEFAULT 0 CHECK (generation >= 0),
    observed_revision varchar(64), snapshot jsonb,
    ack_generation bigint NOT NULL DEFAULT 0, ack_revision varchar(64),
    work_generation bigint NOT NULL DEFAULT 0, native_done boolean NOT NULL DEFAULT false,
    work_paths jsonb, edge_cursor integer NOT NULL DEFAULT 0 CHECK (edge_cursor >= 0),
    lease_token uuid, lease_until timestamptz,
    failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0), next_attempt_at timestamptz NOT NULL DEFAULT NOW(),
    last_http_status integer, last_result varchar(40), last_delivered_at timestamptz,
    updated_at timestamptz NOT NULL DEFAULT NOW()
  )`);
}
export async function down({ context: q }: Context): Promise<void> {
  // WordPress retains a generation high-watermark. Dropping populated queue
  // state would reset generations and break future replay protection.
  await q.sequelize.transaction(async transaction => {
    await q.sequelize.query('LOCK TABLE storefront_cache_refresh_targets IN ACCESS EXCLUSIVE MODE', { transaction });
    const [rows] = await q.sequelize.query('SELECT COUNT(*)::int AS count FROM storefront_cache_refresh_targets', { transaction });
    if ((rows[0] as {count:number}).count > 0) throw new Error('Disable cache refresh and retain its populated delivery queue; destructive rollback refused');
    await q.sequelize.query('DROP TABLE storefront_cache_refresh_targets', { transaction });
  });
}
