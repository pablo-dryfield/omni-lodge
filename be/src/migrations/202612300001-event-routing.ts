import type { QueryInterface } from 'sequelize';
export async function up({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    await q.sequelize.query(`CREATE TABLE event_route_assignments (
      event_id varchar(64) NOT NULL, booking_id bigint NOT NULL REFERENCES bookings(id),
      route_key varchar(64) NOT NULL, guests integer NOT NULL CHECK(guests>0), departure varchar(5) NOT NULL,
      colour_name varchar(40) NOT NULL, colour_hex varchar(7) NOT NULL CHECK(colour_hex ~ '^#[0-9A-Fa-f]{6}$'), scope_hash varchar(64) NOT NULL,
      revision integer NOT NULL DEFAULT 1, released_at timestamptz, assigned_by integer NOT NULL REFERENCES users(id),
      created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY(event_id,booking_id));
      CREATE TABLE event_route_assignment_history (
      id bigserial PRIMARY KEY, event_id varchar(64) NOT NULL, booking_id bigint NOT NULL REFERENCES bookings(id),
      before_value jsonb, after_value jsonb NOT NULL, actor_id integer NOT NULL REFERENCES users(id),
      reason varchar(500) NOT NULL, created_at timestamptz NOT NULL DEFAULT now());`,{transaction});
  });
}
export async function down({context:q}:{context:QueryInterface}):Promise<void>{
  await q.sequelize.transaction(async transaction=>{
    const [rows]=await q.sequelize.query('SELECT 1 FROM event_route_assignments UNION ALL SELECT 1 FROM event_route_assignment_history LIMIT 1',{transaction});
    if((rows as unknown[]).length)throw new Error('Preserve event wristband assignments and history before rollback.');
    await q.sequelize.query('DROP TABLE event_route_assignment_history; DROP TABLE event_route_assignments',{transaction});
  });
}
