import type { QueryInterface } from 'sequelize';
type Params = { context: QueryInterface };

export async function up({ context }: Params): Promise<void> {
  await context.sequelize.transaction(async transaction => {
    await context.sequelize.query(`CREATE TABLE IF NOT EXISTS ads_attribution_runs (
      id bigserial PRIMARY KEY, scheduled_day date UNIQUE, trigger varchar(16) NOT NULL,
      actor_id integer, started_at timestamptz NOT NULL DEFAULT now(), finished_at timestamptz,
      status varchar(24) NOT NULL DEFAULT 'running', scanned integer NOT NULL DEFAULT 0,
      recovered integer NOT NULL DEFAULT 0, unresolved integer NOT NULL DEFAULT 0, error text
    );
    CREATE UNIQUE INDEX IF NOT EXISTS ads_attribution_one_active_run ON ads_attribution_runs ((true)) WHERE finished_at IS NULL;
    CREATE TABLE IF NOT EXISTS booking_attribution_checks (
      booking_id integer PRIMARY KEY REFERENCES bookings(id) ON DELETE CASCADE,
      status varchar(24) NOT NULL DEFAULT 'pending', attempts integer NOT NULL DEFAULT 0,
      checked_at timestamptz, next_attempt_at timestamptz, missing_fields jsonb NOT NULL DEFAULT '[]',
      message text, last_run_id bigint REFERENCES ads_attribution_runs(id)
    );
    CREATE TABLE IF NOT EXISTS booking_attribution_recoveries (
      id bigserial PRIMARY KEY, booking_id integer NOT NULL REFERENCES bookings(id) ON DELETE CASCADE,
      run_id bigint NOT NULL REFERENCES ads_attribution_runs(id), field varchar(40) NOT NULL,
      previous_value text, recovered_value text NOT NULL, evidence jsonb NOT NULL,
      recovered_at timestamptz NOT NULL DEFAULT now()
    );
    CREATE INDEX IF NOT EXISTS booking_attribution_recoveries_booking ON booking_attribution_recoveries (booking_id, recovered_at DESC)`, { transaction });
  });
}
export async function down({ context }: Params): Promise<void> {
  await context.sequelize.query('DROP TABLE IF EXISTS booking_attribution_recoveries, booking_attribution_checks, ads_attribution_runs');
}
export async function verify({ context }: Params) {
  const [rows] = await context.sequelize.query("SELECT count(*)::int AS tables FROM information_schema.tables WHERE table_schema=current_schema() AND table_name IN ('ads_attribution_runs','booking_attribution_checks','booking_attribution_recoveries')");
  return { ok: (rows as Array<{ tables: number }>)[0]?.tables === 3, details: rows };
}
